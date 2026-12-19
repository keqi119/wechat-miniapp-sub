import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {allowed} from '../auth/role-policy';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {shanghaiDay} from '../usage/rules';
import {matchModelStock,checkSelectedStock,supplyWindow} from './model-supply';
import {releaseStockAction} from './stock-link';
import {GoodsService} from '../goods/service';
import {PublicationReview} from '../vehicles/publish-readiness';
import {ProductService} from '../products/service';
import {productVersionInclude} from '../products/types';
import {versionSnapshot} from '../products/snapshot';
import {releaseBase} from './release-base';
import {readMainCarBundle} from './r4-documents';
import {assertMainCarSnapshot} from './policy';
import {checkMainCarPublication} from './publish-checks';
import {createMainCarDraft,publishMainCarOffer} from './offers';
import {commandInput,policyDraft} from './types';
import {luxuryCommercialRevision} from './segmented-policy';

type Tx=Prisma.TransactionClient;
const previewInput=z.object({stockMode:z.enum(['MODEL','SELECTED']).optional(),
 r8FromOfferVersionId:z.string().trim().min(1).max(200).optional()}).strict();
const submit=commandInput.extend({...previewInput.shape,planHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const permissions=['luxury','products','goods'];
async function authorize(tx:Tx,actor:StaffActor,write:boolean){
 for(const permission of permissions)await requireCurrentStaff(tx,actor,permission,write);
}

async function prepare(tx:Tx,actor:StaffActor,id:string,{stockMode:mode,r8FromOfferVersionId}:z.infer<typeof previewInput>){
 const now=new Date();
 const price=await tx.productVersion.findUnique({where:{id},include:productVersionInclude});
 ensure(price?.businessKind==='LUXURY_MAINCAR',404,'NOT_FOUND','主驾定价不存在');
 ensure(price.configurationVersion===3&&price.termMonthlyFees&&price.termDepositAmounts&&typeof price.scarceVehicle==='boolean'&&
  ['PUBLISHED','DRAFT'].includes(price.status),409,'MAINCAR_RELEASE_PRICE','请核对启用状态、三档月费与保证金');
 const {productId}=price;
 const [newer,{base,current},setting]=await Promise.all([
  tx.productVersion.count({where:{productId,version:{gt:price.version}}}),
  releaseBase(tx,productId),
  tx.luxuryCatalogSetting.findUnique({where:{line_subjectId:{line:'MAINCAR',subjectId:productId}}}),
 ]);
 ensure(!newer,409,'REVISION_CONFLICT','已有更新的定价，请刷新后重新预览');
 const previous=base.status==='DRAFT'&&base.productVersionId===id;
 ensure(r8FromOfferVersionId||previous||base.productVersionId!==id,409,'REVISION_CONFLICT','该版定价和商品已发布，请刷新后核对');
 const {title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard}=base;
 const {stockMode:sourceMode,...terms}=policyDraft.parse(base.policyDraft);
 const stockMode=mode??sourceMode??'SELECTED';
 const matched=stockMode==='MODEL';
 // A document change is a separate, explicit release of the same commercial
 // offer. Never consume an intervening draft or change the supply method.
 if(r8FromOfferVersionId){
  ensure(current?.id===r8FromOfferVersionId&&base.id===current.id&&base.status==='PUBLISHED'&&
   base.productVersionId===id&&price.status==='PUBLISHED'&&stockMode===(sourceMode??'SELECTED'),
   409,'REVISION_CONFLICT','当前商品、定价或履约方式已变化，请先核对最新商品和草稿');
  const frozen=assertMainCarSnapshot(base.snapshot);
  ensure(frozen.offerVersionId===base.id&&frozen.productVersionId===id&&frozen.documentRelease!=='R8'&&
   frozen.productHash===canonicalHash(versionSnapshot(price))&&frozen.stockMode===sourceMode,
   409,'REVISION_CONFLICT','该商品已匹配 R8 或原定价已变化，请刷新后核对');
  const docs=await readMainCarBundle(tx,'R8');
  delete terms.quarterPolicyDocumentId;
  terms.monthlyPolicyDocumentId=docs.M03.id;
  terms.scenePolicyDocumentId=docs.M04.id;
 }
 if(matched)await requireCurrentStaff(tx,actor,'vehicles',false);
 const scope={modelDefinitionIds,yearMin,yearMax,conditionLimits:terms.conditionLimits,vehicleIds:base.vehicleIds};
 const review=new PublicationReview(tx);
 const refreshPool=matched&&!r8FromOfferVersionId;
 const {vehicleIds,skipped,selected}=refreshPool?await matchModelStock(tx,price,scope,now,review):
  {vehicleIds:base.vehicleIds,skipped:[],selected:await checkSelectedStock(tx,price,scope,now,previous,review)};
 const rules={...terms,...(matched?{stockMode:'MODEL' as const}:{})};
 // Never overwrite a reviewed draft or a signed source with an expanded VIN list.
 const sameMatched=matched&&sourceMode==='MODEL'&&vehicleIds.length===base.vehicleIds.length&&
  vehicleIds.every(id=>base.vehicleIds.includes(id));
 const append=!previous||!sameMatched&&(matched||!!sourceMode);
 const projected={title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard,vehicleIds,productVersionId:id,
  policyDraft:previous?rules:{...rules,scarce:price.scarceVehicle,commercialRevision:luxuryCommercialRevision}};
 const ids=[...vehicleIds].sort();
 const [vehicles,listings]=await Promise.all([
  tx.vehicle.findMany({where:{id:{in:ids}},select:{id:true,title:true,plateNumber:true,revision:true,catalogPublished:true,status:true,modelDefinitionId:true},orderBy:{id:'asc'}}),
  tx.vehicleListing.findMany({where:{vehicleId:{in:ids},productVersion:{productId}},orderBy:{id:'asc'},
   select:{id:true,vehicleId:true,status:true,productVersionId:true,revision:true,visible:true,
    subscriptionPlan:{select:{active:true,id:true}},productVersion:{select:{version:true,status:true}}}}),
 ]);
 const pending=new Set<string>();
 const links=ids.map(vehicleId=>{
  const vehicle=vehicles.find(v=>v.id===vehicleId);
  const matches=listings.filter(row=>row.vehicleId===vehicleId);
  const target=matches.find(row=>row.productVersionId===id);
  const proposed=vehicle?.catalogPublished?releaseStockAction(price,matches,previous||matched):'BLOCKED';
  const action=r8FromOfferVersionId&&proposed!=='KEEP'?'BLOCKED':proposed;
  if(action!=='KEEP')pending.add(vehicleId);
  return {id:vehicleId,title:vehicle?.title,plateNumber:vehicle?.plateNumber,action,slot:target};
 });
 const candidate={...base,...projected,status:'DRAFT',version:append?base.version+1:base.version};
 const checks=await checkMainCarPublication(tx,actor,candidate,now,{price,pending,review});
 const blockers=checks.sourceBlockers;
 if(r8FromOfferVersionId&&checks.documentRelease!=='R8'&&!blockers.length)
  blockers.push({code:'MAINCAR_R4_CHANGED',message:'尚未匹配完整 R8 文书，请在合同中心核对'});
 if(!checks.latest)blockers.push({code:'REVISION_CONFLICT',message:'请先核对最新商品版本'});
 if(!modelDefinitionIds.every(model=>price.modelDefinitionIds.includes(model)))
  blockers.push({code:'MAINCAR_MODEL_REQUIRED',message:'商品约定车型年款与本次定价不一致'});
 const items=links.map(({slot,...link})=>{
  const reasons=checks.vehicles.find(v=>v.id===link.id)?.blockers??[];
  const reviewed=selected.find(car=>car.vehicleId===link.id);
  if(!reviewed)reasons.push({code:'MAINCAR_STOCK_MISSING',message:'请重新核对所选实车档案'});
  for(const issue of reviewed?.blockers??[]){
   if(!reasons.some(item=>item.code===issue.code&&item.message===issue.message))reasons.push(issue);
  }
  if(link.action==='BLOCKED'&&!reasons.some(item=>item.code==='MAINCAR_STOCK_DISABLED'))
   reasons.push({code:'MAINCAR_STOCK_EXCLUDED',message:'该车未参与履约或方案已停用，请在履约与换用核对'});
  return {...link,...(reviewed?{occupancy:reviewed.occupancy,currentValid:reviewed.currentValid,currentTypes:reviewed.currentTypes}:{}),blockers:reasons};
 });
 const sceneIds=projected.policyDraft.sceneModelDefinitionIds??[];
 const documentIds=[projected.policyDraft.monthlyPolicyDocumentId,projected.policyDraft.scenePolicyDocumentId].filter((value):value is string=>!!value);
 const [scenes,policies]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:sceneIds}},select:{id:true,brand:true,name:true,modelYear:true},orderBy:{id:'asc'}}),
  tx.legalDocument.findMany({where:{id:{in:documentIds}},select:{id:true,title:true,version:true,content:true},orderBy:{id:'asc'}}),
 ]);
 const view={...(r8FromOfferVersionId?{r8FromOfferVersionId}:{}),...(checks.documentRelease?{documentRelease:checks.documentRelease}:{}),
  productId,productVersionId:id,priceVersion:price.version,priceStatus:price.status,revision:price.revision,
  baseId:base.id,baseVersion:base.version,baseRevision:base.revision,baseStatus:base.status,append,title,stockMode,skipped,visible:setting?.visible??true,
  currentId:current?.id??null,termMonthlyFees:price.termMonthlyFees,termDepositAmounts:price.termDepositAmounts,
  allowedModels:projected.policyDraft.sceneModelDefinitionIds?.length??null,
  sceneModelDefinitionIds:sceneIds,
  sceneModels:scenes.map(row=>[row.brand,row.name,row.modelYear+' 款'].join(' ')),
  documents:policies.map(row=>row.title+' · 第 '+row.version+' 版'),conditionStandard,specialRestrictions:projected.policyDraft.specialRestrictions,
  blockers,vehicles:items,canPublish:permissions.every(name=>allowed(actor.role,name,true))&&
   !blockers.length&&items.length>0&&items.every(row=>!row.blockers.length)};
 // M03 and M04 are shared across editions. Pin every reviewed document,
 // including the main contract and delivery forms, across preview and publish.
 const {startsAt,endsAt}=supplyWindow(shanghaiDay(now),now);
 // The review clock moves on every request. Bind the business decision and
 // any non-clipped boundaries, never the formatted, clock-dependent label.
 const comparison=(car:{blockers:{code:string;message:string;reason?:string;from?:string;until?:string}[]})=>({
  ...car,blockers:car.blockers.map(issue=>!issue.from||!issue.until?issue:{
   ...issue,message:issue.code,from:issue.from===startsAt.toISOString()?'START':issue.from,
   until:issue.until===endsAt.toISOString()?'END':issue.until,
  }),
 });
 const planHash=canonicalHash({view:{...view,vehicles:items.map(comparison),skipped:skipped.map(comparison)},projected,documentSetHash:checks.documentSetHash??null,source:versionSnapshot(price),baseRevision:base.revision,
  settingsRevision:setting?.revision??0,vehicles,listings,selectedChecks:selected.map(car=>car.selectionHash),policies:policies.map(row=>hash(row))});
 return {preview:{...view,startsAt,endsAt,planHash},base,links,projected,review,now};
}

export async function previewMainCarRelease(tx:Tx,actor:StaffActor,id:string,raw:unknown={}){
 await authorize(tx,actor,false);
 return (await prepare(tx,actor,id,previewInput.parse(raw))).preview;
}

/** The caller supplies one serializable transaction for the entire change, including the receipt. */
export async function releaseMainCar(tx:Tx,actor:StaffActor,id:string,raw:unknown){
 const input=submit.parse(raw);
 await authorize(tx,actor,true);
 await tx.$queryRaw`SELECT id FROM "ProductVersion" WHERE id=${id} FOR UPDATE`;
 return archiveCommand(tx,actor,'maincar-release:'+id,'RELEASE',input,async()=>{
  const {preview,base,links,projected,review,now}=await prepare(tx,actor,id,input);
  ensure(input.revision===preview.revision&&input.planHash===preview.planHash,409,'REVISION_CONFLICT','定价、商品、文书或车源状态已变化，请重新预览');
  ensure(preview.canPublish,409,'MAINCAR_RELEASE_BLOCKED','尚有项目阻止发布，请先核对车源和文书');
  const key=(step:string,item='')=>hash(['maincar-release',actor.id,id,input.idempotencyKey,step,item]);
  if(preview.priceStatus==='DRAFT'){
   await new ProductService().publish(tx,actor,preview.productId,{versionId:id,revision:input.revision,idempotencyKey:key('price')});
  }
  const goods=new GoodsService();
  for(const link of links){
   if(link.action==='KEEP')continue;
   const slot=link.action==='CREATE'?await goods.create(tx,actor,{
    vehicleId:link.id,productVersionId:id,visible:true,recommended:false,sortOrder:0,revision:0,idempotencyKey:key('create',link.id),
   },review):link.slot;
   ensure(slot?.id,409,'REVISION_CONFLICT','请重新核对车辆方案');
   await goods.publish(tx,actor,slot.id,{revision:slot.revision,idempotencyKey:key('activate',link.id)},review);
  }
  const offer=preview.append?await createMainCarDraft(tx,actor,{
   ...projected,previousVersionId:base.id,revision:base.revision,idempotencyKey:key('draft'),
  },preview.stockMode==='MODEL'):base;
  const result=await publishMainCarOffer(tx,actor,{offerVersionId:offer.id,revision:offer.revision,idempotencyKey:key('offer')},review,now);
  const receipt={id:result.id,productId:preview.productId,productVersionId:id,version:result.version,
   visible:preview.visible,stockCount:links.length,stockMode:preview.stockMode,...(input.r8FromOfferVersionId?{r8FromOfferVersionId:input.r8FromOfferVersionId}:{}),...(preview.documentRelease?{documentRelease:preview.documentRelease}:{}),planHash:input.planHash};
  await audit(tx,actor.id,'RELEASE','maincar-release',result.id,receipt);
  return receipt;
 });
}
