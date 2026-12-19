import {supplyWindow} from '../luxury-maincar/model-supply';
import {stockMessages,type SupplyIssue} from '../luxury-maincar/stock-diagnosis';
import {checkoutCoverage} from './coverage';
import {HttpException} from '@nestjs/common';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {consentInput} from '../auth/consents';
import {commandInput,firstUseQuery} from '../luxury-maincar/types';
import {visibleMainCarVersions} from '../luxury-maincar/catalog-settings';
import {assessMainCarOffer} from '../luxury-maincar/offers';
import {assertMainCarSnapshot,freezeMonthlyApplication,type MainCarSnapshot} from '../luxury-maincar/policy';
import {mainCarSigningKind} from '../luxury-maincar/segmented-policy';
import {plannedMonthlyPeriod,dateSpan} from '../partners/luxury-authority';
import {buildElectronicLessorSnapshot} from '../electronic-documents/initial-terms';
import {leaseRange} from '../orders/business-gates';
import {checkoutLessorHash} from '../owner-signing/lessor';
import {readPublicVehicleMedia} from '../files/files';
import {shanghaiDay} from '../usage/rules';
import {checkoutReadiness,orderDocuments,noticeRef} from './settings';

const id=z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const checksum=z.string().regex(/^[a-f0-9]{64}$/);
const months=z.union([z.literal(3),z.literal(6),z.literal(12)]);
export const vehicleInput=firstUseQuery.extend({offerVersionId:id,subscriptionMonths:months}).strict();
export const vehicleQuery=vehicleInput.extend({subscriptionMonths:z.enum(['3','6','12']).transform(Number).pipe(months)});
export const placeInput=commandInput.extend({...vehicleInput.shape,revision:z.literal(0),vehicleId:id,selectionHash:checksum,
 consents:consentInput.length(1),
 ownerSharing:z.object({accepted:z.literal(true),lessorHash:checksum,noticeHash:checksum}).strict(),
 credit:z.object({documentId:id,version:z.number().int().positive(),decision:z.enum(['ACCEPT','DECLINE'])}).strict()
}).strict();
type Pick=z.infer<typeof vehicleInput>;
export function fees(s:MainCarSnapshot){
 const totalFen=s.monthlyFeeAmount+s.depositAmount;
 ensure(Number.isSafeInteger(totalFen)&&s.monthlyFeeAmount>0&&s.depositAmount>=0,409,'MAINCAR_PRICE_CHANGED','请重新核对订阅费与履约保证金');
 return {monthlyFen:s.monthlyFeeAmount,depositFen:s.depositAmount,totalFen};
}
export async function gallery(tx:any,ids:string[]){
 const photos:string[]=[];
 for(const id of [...new Set(ids.filter(Boolean))].slice(0,12)){
  if(!/^[A-Za-z0-9_-]{1,200}$/.test(id))continue;
  try{
   const file=await readPublicVehicleMedia(tx,id);
   if(file.adminId&&!file.fieldTaskId)photos.push('/api/public/media/'+file.id);
  }catch(e){if(!(e instanceof HttpException&&[403,404].includes(e.getStatus())))throw e;}
 }
 return photos;
}
export async function sharingFacts(tx:any,vehicleId:string,snapshot:MainCarSnapshot,day:string){
 const period=plannedMonthlyPeriod(day,snapshot.months);
 const lessor=await buildElectronicLessorSnapshot(tx,vehicleId,leaseRange(day,snapshot.months),mainCarSigningKind(snapshot),dateSpan(period));
 return {name:lessor.name,lessorHash:checkoutLessorHash(lessor),noticeHash:lessor.sharingNotice.contentHash,
  title:lessor.sharingNotice.title,content:lessor.sharingNotice.content,version:lessor.sharingNotice.version};
}
// Both views must use the same day, period, owner and insurance checks.
async function eligibleChoices(tx:any,input:Pick,onlyId?:string,now=new Date(),staffReview=false){
 const day=input.requestedStartDate;
 ensure(day>=shanghaiDay(now),400,'INVALID_START_DATE','起租日须为今天或以后的日期');
 const source=await tx.mainCarOfferVersion.findUnique({where:{id:input.offerVersionId}});
 ensure(source&&(await visibleMainCarVersions(tx)).includes(source.id),409,'MAINCAR_OFFER_UNAVAILABLE','商品已下架或版本已更新');
 const base=assertMainCarSnapshot(source.snapshot);
 const snapshot=freezeMonthlyApplication(base,input.subscriptionMonths,input.offerSnapshotHash);
 const docs=await orderDocuments(tx);
 const ids:string[]=[],proof=new Map<string,string[]>();
 const eligible=await assessMainCarOffer(tx,source,day,1,false,ids,proof,now,staffReview);
 const gate=checkoutReadiness(snapshot,docs.ready,eligible.sourceReady);
 const blockers=gate.blockers.map(b=>b.message);
 const stockReview=eligible.stockReview;
 const missing:SupplyIssue[]=[];
 const {startsAt,endsAt}=supplyWindow(day,now);
 const coverageWindow={startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString()};
 const available=eligible.available?[...new Set(ids)].filter(v=>!onlyId||onlyId===v):[];
 const cars=available.length?await tx.vehicle.findMany({where:{id:{in:available},virtualAcceptanceScopeId:null},
  include:{assetProfile:true,modelDefinition:{select:{brand:true,name:true}}},orderBy:[{year:'desc'},{mileageKm:'asc'},{id:'asc'}]}):[];
 const insuranceFor=await checkoutCoverage(tx,cars.map((c:any)=>c.id),day,proof,now);
 const choices=[];
 for(const car of cars){
  try{
   const insurance=insuranceFor(car.id);
   if(!insurance){
    missing.push({code:'INSURANCE_UNVERIFIED',message:'保险披露信息未核实',target:'insurance'});continue;
   }
   const sharing=await sharingFacts(tx,car.id,snapshot,day);
   choices.push({car,insurance,sharing});
  }catch(e){
   if(!(e instanceof HttpException&&[400,404,409].includes(e.getStatus())))throw e;
   missing.push({code:'LESSOR',message:'出租方授权或合同材料尚未齐备',target:'documents'});
  }
 }
 if(!choices.length&&eligible.sourceReady){
  const reasons=stockMessages([...stockReview.issues,...missing]);
  blockers.push(...(reasons.length?reasons:['暂无已核实的交付车辆，请联系运营核对。']));
 }
 const gateIssues=[
  ...(!docs.compatible?[{code:'NOTICE',message:'正式下单须知未匹配',target:'rules'}]:[]),
  ...(!docs.bound?[{code:'BINDING',message:'下单须知与预留时限尚未绑定',target:'settings'}]:[]),
  ...(!docs.credit?[{code:'CREDIT',message:'信用核验说明尚未启用',target:'rules'}]:[]),
  ...gate.blockers.filter(b=>b.code!=='MAINCAR_ORDER_NOTICE').map(b=>({...b,target:b.code==='MAINCAR_ORDER_PRODUCT'?'rules':'product'})),
 ];
 if(missing.length)stockReview.issues.push(...missing);
 const transactionsEnabled=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true';
 return {day,docs,snapshot,proof,choices,blockers,stockReview,gateIssues,coverageWindow,transactionsEnabled,sourceReady:eligible.sourceReady,
  contractReady:!gate.blockers.some(b=>b.code==='MAINCAR_ORDER_PRODUCT')};
}

// An operator can check a date and price tier without impersonating a
// customer, generating selection tokens, or receiving insurance / lessor data.
export async function checkOrderEntry(tx:any,input:Pick){
 const {docs,snapshot,choices,blockers,sourceReady,contractReady,stockReview,gateIssues,coverageWindow,transactionsEnabled}=await eligibleChoices(tx,input,undefined,new Date(),true);
 return {...input,fees:fees(snapshot),availableCount:choices.length,canSubmit:!blockers.length,blockers,
  noticeVersion:docs.notice?.version??null,noticeReady:docs.compatible,noticeBound:docs.bound,creditReady:!!docs.credit,
  sourceReady,contractReady,stockReview,gateIssues,coverageWindow,transactionsEnabled};
}

export async function vehicleChoices(tx:any,input:Pick,customerId:string,onlyId?:string,now=new Date()){
 const {day,docs,snapshot,proof,choices,blockers,coverageWindow,transactionsEnabled}=await eligibleChoices(tx,input,onlyId,now);
 const items=[];
 for(const {car,insurance,sharing} of choices){
  const facts={id:car.id,insurance,brand:car.modelDefinition?.brand??car.brand,model:car.modelDefinition?.name??car.model,
   year:car.year,mileageKm:car.mileageKm,city:car.city,bodyColor:car.assetProfile?.bodyColor||null,
   interiorColor:car.assetProfile?.interiorColor||null,conditionDisclosure:car.conditionDisclosure??null,availableDate:day,
   photos:await gallery(tx,[car.coverFileId,...car.mediaFileIds])};
  const selectionHash=canonicalHash({customerId,facts,coverage:proof.get(car.id),vehicleRevision:car.revision,documentRevision:car.documentRevision,
   snapshot:snapshot.snapshotHash,lessor:sharing.lessorHash,settings:docs.settings?.revision??0});
  items.push({...facts,selectionHash,sharing});
 }
 const view={items,coverageWindow,transactionsEnabled,fees:fees(snapshot),minimumFeeFen:snapshot.monthlyFeeAmount*3,
  firstMonthKm:snapshot.mileagePolicy.monthlyAllowanceKm,excessKmFen:snapshot.excessMileagePriceAmount,
  notice:docs.notice?noticeRef(docs.notice):null,credit:docs.credit?noticeRef(docs.credit):null,
  reviewHours:docs.settings?.reviewHours??24,signingHours:docs.settings?.signingHours??24,
  requestedStartDate:day,subscriptionMonths:input.subscriptionMonths,canSubmit:!blockers.length,blockers};
 return {view,snapshot,settings:docs.settings};
}
