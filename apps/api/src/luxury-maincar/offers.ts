import {checkoutReadiness,orderDocuments} from '../maincar-orders/settings';
import {hasMainCarBundle} from './document-edition';
import {dailyRentMainCarTemplateType,luxuryCommercialRevision,mainCarScenePricingRule} from './segmented-policy';
import {randomUUID} from 'node:crypto';
import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {publicAlbums} from './album-service';
import {retainFrozenSpelling} from './catalog-name';
import {archiveCommand} from '../offline-documents/command';
import {productVersionInclude} from '../products/types';
import {isCurrentPublishedLuxuryPricingVersion,requireCurrentLuxuryPricingVersion} from '../products/model-pricing';
import {requireMainCarProductSnapshot} from './product-source';
import {shanghaiDay} from '../usage/rules';
import {requirePublicationReady,type PublicationReview} from '../vehicles/publish-readiness';
import {draftInput,publishInput,firstUseQuery,offerQuery,sceneScopeInput,policyDraft} from './types';
import {releaseBase} from './release-base';
import {buildMainCarSnapshot,assertMainCarSnapshot,isSegmentedMainCar,sceneModelsFromIds} from './policy';
import {stockSummary,type StockReview,type SupplyIssue} from './stock-diagnosis';
import {initialDeliveryAvailable,reviewRejectedVehicles,supplyWindow,type CoverageProof} from './model-supply';
import {eligibleMainCarStock} from './holds';
import {availableModelChoices} from './matched-allocation';
import {mainCarCatalogState,visibleMainCarVersions} from './catalog-settings';
import {publishedTermMap} from './published-terms';
import {catalogSnapshot,offerDto,MainCarOfferDto} from './views';
import {readApplicationContext} from './application-check';
import {readOfferCoverImages} from './cover-image';
import {readMainCarBundle} from './r4-documents';
import {requireDailyRentMainCarTemplate} from './contracts';
import {readSceneTemplate} from '../luxury-scenarios/scene-template';

export function readMainCarSourceProduct(tx:any,productVersionId:string){
 return tx.productVersion.findUnique({where:{id:productVersionId},include:productVersionInclude});
}

export {requireMainCarProductSnapshot} from './product-source';

export function readMainCarOfferDocuments(tx:any,row:any){
 const ids=[row.policyDraft?.quarterPolicyDocumentId,row.policyDraft?.monthlyPolicyDocumentId,row.policyDraft?.scenePolicyDocumentId].filter(Boolean);
 const policies={id:{in:ids}};
 return tx.legalDocument.findMany({where:row.status==='DRAFT'?
  {OR:[policies,{type:dailyRentMainCarTemplateType,status:'PUBLISHED'}]}:policies});
}

export function readMainCarOfferModels(tx:any,modelDefinitionIds:string[]){
 return tx.modelDefinition.findMany({where:{id:{in:modelDefinitionIds}},select:{id:true,brand:true,name:true,modelYear:true}});
}

export function requireExplicitSceneModelScope(configurationVersion:number|undefined,commercialRevision:unknown,sceneModelDefinitionIds:string[]|undefined){
 ensure(configurationVersion!==3||commercialRevision!==luxuryCommercialRevision||sceneModelDefinitionIds!==undefined,409,'MAINCAR_SCENE_SCOPE_REQUIRED','请选择允许换用的车型或明确选择仅主驾');
}

async function snapshotFromSources(tx:any,row:any,purpose:'frozen'|'publish'|'new-request'='frozen'){
 const price=await readMainCarSourceProduct(tx,row.productVersionId);
 const product=requireMainCarProductSnapshot(price);
 if(purpose==='publish'){
  await requireCurrentLuxuryPricingVersion(tx,price);
  requireExplicitSceneModelScope(product.configurationVersion,row.policyDraft?.commercialRevision,row.policyDraft?.sceneModelDefinitionIds);
 }
 if(purpose==='new-request')ensure(await isCurrentPublishedLuxuryPricingVersion(tx,price),409,'LUXURY_PRICING_NOT_CURRENT','该商品引用的定价已停用或与车型不符，请重新选择商品');
 const docs=await readMainCarOfferDocuments(tx,row);
 const models=await readMainCarOfferModels(tx,purpose==='publish'
  ?[...new Set<string>([...row.modelDefinitionIds,...(row.policyDraft?.sceneModelDefinitionIds??[])])]
  :row.modelDefinitionIds);
 // Verify the original hash byte-for-byte. Only retain the original spelling for an exact model/brand/year correction.
 const sourceModels=purpose==='publish'?models:retainFrozenSpelling(models,row.snapshot?.models);
 const snapshot=buildMainCarSnapshot(row,product,docs,sourceModels,purpose==='publish'?models:row.snapshot?.sceneModels??[]);
 if(purpose!=='frozen'&&mainCarScenePricingRule(snapshot)){
  if(purpose==='publish')ensure(hasMainCarBundle(snapshot.documentRelease),409,'MAINCAR_R4_REQUIRED','新版场景换用须搭配同版主驾月度里程政策');
  if(hasMainCarBundle(snapshot.documentRelease)){
   const refs=await readMainCarBundle(tx,snapshot.documentRelease);
   ensure(refs.M03.id===snapshot.mileagePolicy.document.documentId&&refs.M04.id===snapshot.scenePolicy.document.documentId,
    409,'MAINCAR_R4_CHANGED','月度里程或场景政策版本已更换，请追加商品版本');
  }
  await requireDailyRentMainCarTemplate(tx);
  await readSceneTemplate(tx,snapshot);
 }
 return snapshot;
}
export async function checkOfferSources(tx:any,row:any,forNewRequest=false){
 const snapshot=assertMainCarSnapshot(row.snapshot),current=await snapshotFromSources(tx,row,forNewRequest?'new-request':'frozen');
 ensure(current.snapshotHash===snapshot.snapshotHash,409,'MAINCAR_SOURCE_CHANGED','主驾产品或政策来源已变化');
 return snapshot;
}
function businessBlock(error:unknown){
 return error instanceof ZodError||error instanceof HttpException&&[400,403,404,409].includes(error.getStatus());
}
export async function offerSourcesReady(tx:any,row:any){
 try{await checkOfferSources(tx,row);return true;}
 catch(error){if(businessBlock(error))return false;throw error;}
}
export async function offerPriceIsCurrent(tx:any,row:{productVersionId:string}){
 const price=await tx.productVersion.findUnique({where:{id:row.productVersionId},select:{id:true,productId:true,status:true,modelDefinitionIds:true}});
 return !!price&&await isCurrentPublishedLuxuryPricingVersion(tx,price);
}
// Source eligibility and availability on one date are separate. A blocked day
// must not conceal another date, nor may a disabled price open date selection.
function stockFailure(error:unknown):SupplyIssue{
 const value=error instanceof HttpException?(error.getResponse() as any)?.error:null;
 const code=typeof value?.code==='string'?value.code:'UNVERIFIED';
 const message=typeof value?.message==='string'?value.message:'车源条件未核实';
 const target=/AUTHORITY|PARTNER|OWNER|LESSOR|COOPERATION|AGREEMENT/.test(code)?'documents':
  /POLICY|TEMPLATE|R4|DOCUMENT/.test(code)?'rules':/PLAN|LISTING|STOCK/.test(code)?'supply':'product';
 return {code,message,target};
}
export async function assessMainCarOffer(tx:any,row:any,startDay?:string,requestedMonths?:number,reportTemplateBlockers=false,
 availableVehicleIds?:string[],proof?:CoverageProof,now=new Date(),staffReview=false){
 const day=startDay??shanghaiDay(now);
 const findings:StockReview=new Map(),extra:SupplyIssue[]=[];
 const result=(available:boolean,sourceReady:boolean)=>({available,sourceReady,
  stockReview:stockSummary([...findings.values()],extra)});
 if(row.status!=='PUBLISHED')return result(false,false);
 if(await tx.mainCarOfferVersion.count({where:{offerId:row.offerId,version:{gt:row.version},status:'PUBLISHED'}}))return result(false,false);
 let snapshot;
 try{
  snapshot=await checkOfferSources(tx,row,true);
 }catch(error){
  if(reportTemplateBlockers&&mainCarScenePricingRule(row.snapshot)&&error instanceof HttpException){
   const code=(error.getResponse() as any)?.error?.code;
   if(['MAINCAR_TEMPLATE_REQUIRED','MAINCAR_TEMPLATE_INVALID','SCENE_TEMPLATE_REQUIRED'].includes(code))throw error;
  }
  if(!businessBlock(error))throw error;
  extra.push(stockFailure(error));
  // A pricing or document stop does not tell staff whether the actual cars
  // are free or insured. Only diagnose a validated, frozen catalog scope.
  const scope=staffReview?catalogSnapshot(row):null;
  if(scope){
   const ids=scope.stockMode==='MODEL'
    ?(await tx.vehicle.findMany({where:{modelDefinitionId:{in:scope.modelDefinitionIds},virtualAcceptanceScopeId:null},select:{id:true}})).map((v:{id:string})=>v.id)
    :scope.vehicleIds;
   await reviewRejectedVehicles(tx,scope,ids,supplyWindow(day,now),now,findings);
  }
  return result(false,false);
 }
 try{
  if(snapshot.stockMode==='MODEL'){
   const choices=await availableModelChoices(tx,snapshot,day,undefined,proof,now,findings);
   availableVehicleIds?.push(...choices.map(car=>car.vehicleId));
   return result(choices.length>0,true);
  }
  const months=requestedMonths??(snapshot.termMonthlyFees?1:undefined);
  const matches=availableVehicleIds??[],failed=new Map<string,SupplyIssue>();
  for(const id of snapshot.vehicleIds){
   try{
    await eligibleMainCarStock(tx,snapshot,id,day,undefined,months,now,proof,findings);
    matches.push(id);
    if(!availableVehicleIds)break;
   }catch(error){
    if(!businessBlock(error))throw error;
    failed.set(id,stockFailure(error));
   }
  }
  if(snapshot.termMonthlyFees&&failed.size){
   await reviewRejectedVehicles(tx,snapshot,[...failed.keys()],supplyWindow(day,now),now,findings);
   for(const [id,why] of failed){
    // A single generic exception cannot explain insurance, holds or maintenance.
    const facts=findings.get(id);
    if(why.code==='VEHICLE_UNAVAILABLE'&&facts?.blockers.length)continue;
    extra.push(why);
   }
  }
  return result(matches.length>0,true);
 }catch(error){
  if(!businessBlock(error))throw error;
  extra.push(stockFailure(error));return result(false,true);
 }
}
export async function offerAvailable(tx:any,row:any,startDay?:string,requestedMonths?:number,reportTemplateBlockers=false,availableVehicleIds?:string[],now=new Date()){
 return (await assessMainCarOffer(tx,row,startDay,requestedMonths,reportTemplateBlockers,availableVehicleIds,undefined,now)).available;
}

export async function firstUseAvailability(tx:any,id:string,raw:unknown){
 const {requestedStartDate,offerSnapshotHash}=firstUseQuery.parse(raw);
 const now=new Date();
 ensure(requestedStartDate>=shanghaiDay(now),400,'INVALID_START_DATE','请选择今天或以后的起租日期。');
 const row=await tx.mainCarOfferVersion.findFirst({where:{id,status:'PUBLISHED'}});
 ensure(row&&(await mainCarCatalogState(tx))(row.id)==='VISIBLE',404,'NOT_FOUND','商品已下架或更新，请重新选择。');
 const snapshot=catalogSnapshot(row);
 ensure(snapshot?.termMonthlyFees&&isSegmentedMainCar(snapshot)&&snapshot.snapshotHash===offerSnapshotHash,
  409,'MAINCAR_SOURCE_CHANGED','方案已更新，请重新读取。');
 // All monthly tiers require one first period. Check the same complete window
 // as submission without exposing a VIN, reserving stock or creating a request.
 const result=await assessMainCarOffer(tx,row,requestedStartDate,1,false,undefined,undefined,now);
 ensure(result.sourceReady,409,'MAINCAR_SOURCE_CHANGED','方案已更新，请重新读取。');
 return {offerVersionId:row.id,offerSnapshotHash,requestedStartDate,available:result.available};
}
export async function createMainCarDraft(tx:any,actor:StaffActor,raw:unknown,modelRelease=false){
 const input=draftInput.parse(raw);
 ensure(!input.policyDraft.stockMode||modelRelease,409,'MAINCAR_MODEL_RELEASE_REQUIRED','自动匹配须在确认发布新版时核对');
 await requireCurrentStaff(tx,actor,'luxury',true);
 await tx.$executeRaw`UPDATE "AdminUser" SET id=id WHERE id=${actor.id}`;
 return archiveCommand(tx,actor,'maincar-offers','DRAFT',input,()=>appendDraft(tx,actor,input));
}
export async function createSceneScopeDraft(tx:any,actor:StaffActor,previousVersionId:string,raw:unknown){
 const input=sceneScopeInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 await requireCurrentStaff(tx,actor,'products',false);
 await requireCurrentStaff(tx,actor,'model-definitions',false);
 await tx.$executeRaw`UPDATE "AdminUser" SET id=id WHERE id=${actor.id}`;
 return archiveCommand(tx,actor,'maincar-offer:'+previousVersionId,'SCENE_SCOPE',input,async()=>{
  const {productVersionId,revision,idempotencyKey,sceneModelDefinitionIds}=input;
  await tx.$queryRaw`SELECT id FROM "MainCarOfferVersion" WHERE id=${previousVersionId} FOR UPDATE`;
  const price=await readMainCarSourceProduct(tx,productVersionId);
  ensure(price?.businessKind==='LUXURY_MAINCAR'&&price.configurationVersion===3&&price.termMonthlyFees&&price.termDepositAmounts,
   409,'MAINCAR_RELEASE_PRICE','请核对当前商品对应的三档定价及保证金');
  const {base}=await releaseBase(tx,price.productId);
  ensure(base.id===previousVersionId&&base.productVersionId===productVersionId&&base.revision===revision,
   409,'REVISION_CONFLICT','商品或草稿已变化，请刷新并核对最新换用范围');
  const rules=policyDraft.parse(base.policyDraft);
  const saved=rules.sceneModelDefinitionIds;
  ensure(!saved||saved.length!==sceneModelDefinitionIds.length||!saved.every(id=>sceneModelDefinitionIds.includes(id)),
   409,'MAINCAR_SCENE_SCOPE_UNCHANGED','换用范围与当前版本相同，无需追加草稿');
  // Copy exclusively from the locked version. The caller cannot supply
  // vehicle bindings, pricing, documents, stock mode or other offer terms.
  const {title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard,vehicleIds}=base;
  return appendDraft(tx,actor,draftInput.parse({previousVersionId,revision,idempotencyKey,productVersionId,
   title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard,vehicleIds,
   policyDraft:{...rules,sceneModelDefinitionIds}}),true);
 });
}

async function appendDraft(tx:any,actor:StaffActor,input:ReturnType<typeof draftInput.parse>,scopeOnly=false){
  const {previousVersionId,revision,idempotencyKey,...data}=input;
  let offerId:string=randomUUID(),version=1;
  if(previousVersionId){
   await tx.$queryRaw`SELECT id FROM "MainCarOfferVersion" WHERE id=${previousVersionId} FOR UPDATE`;
   const prior=await tx.mainCarOfferVersion.findUnique({where:{id:previousVersionId}});
   ensure(prior&&prior.status!=='VOIDED'&&prior.revision===revision&&!await tx.mainCarOfferVersion.count({where:{offerId:prior.offerId,version:{gt:prior.version},status:{not:'VOIDED'}}}),409,'REVISION_CONFLICT','请基于最新有效版本创建草稿');
   const highest=await tx.mainCarOfferVersion.aggregate({where:{offerId:prior.offerId},_max:{version:true}});
   offerId=prior.offerId;version=(highest._max.version??prior.version)+1;
  }else ensure(revision===0,409,'REVISION_CONFLICT','新商品版本须为0');
  const found=await tx.productVersion.findFirst({where:{id:data.productVersionId,businessKind:'LUXURY_MAINCAR'}});
  ensure(found,409,'MAINCAR_PRODUCT_UNAPPROVED','请选择主驾来源产品');
  await requireCurrentLuxuryPricingVersion(tx,found);
  if(typeof found.scarceVehicle==='boolean')ensure(
   data.modelDefinitionIds.every(id=>found.modelDefinitionIds.includes(id)),
   409,'MAINCAR_MODEL_REQUIRED','商品车型须与定价所绑定的车型一致'
  );
  ensure(await tx.modelDefinition.count({where:{id:{in:data.modelDefinitionIds}}})===data.modelDefinitionIds.length,409,'MAINCAR_MODEL_REQUIRED','车型定义缺失');
  if(data.policyDraft.sceneModelDefinitionIds?.length){
   const sceneModels=await readMainCarOfferModels(tx,data.policyDraft.sceneModelDefinitionIds);
   sceneModelsFromIds(data.policyDraft.sceneModelDefinitionIds,sceneModels);
  }
  ensure(await tx.vehicle.count({where:{id:{in:data.vehicleIds},virtualAcceptanceScopeId:null}})===data.vehicleIds.length,409,'MAINCAR_VEHICLE_MISMATCH','车源须引用真实库存');
  const policyDraft=!scopeOnly&&found.configurationVersion===3?{
   ...data.policyDraft,commercialRevision:luxuryCommercialRevision,
   ...(typeof found.scarceVehicle==='boolean'?{scarce:found.scarceVehicle}:{})
  }:data.policyDraft;
  const row=await tx.mainCarOfferVersion.create({data:{...data,policyDraft,offerId,version,createdBy:actor.id}});
  await audit(tx,actor.id,'CREATE','maincar-offers',row.id,{offerId,version});
  return offerDto(row,false,true);
}
export async function publishMainCarOffer(tx:any,actor:StaffActor,raw:unknown,review?:PublicationReview,checkedAt?:Date):Promise<MainCarOfferDto>{
 const input=publishInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 await requireCurrentStaff(tx,actor,'goods',true);
 await tx.$queryRaw`SELECT id FROM "MainCarOfferVersion" WHERE id=${input.offerVersionId} FOR UPDATE`;
 return archiveCommand(tx,actor,'maincar-offer:'+input.offerVersionId,'PUBLISH',input,async()=>{
  const row=await tx.mainCarOfferVersion.findUnique({where:{id:input.offerVersionId}});
  ensure(row,404,'NOT_FOUND','主驾商品不存在');
  ensure(row.revision===input.revision&&row.status==='DRAFT'&&!await tx.mainCarOfferVersion.count({where:{offerId:row.offerId,version:{gt:row.version},status:{not:'VOIDED'}}}),409,'REVISION_CONFLICT','仅可发布最新有效草稿');
  const snapshot=await snapshotFromSources(tx,row,'publish'),models=new Set<string>(),now=checkedAt??new Date(),today=shanghaiDay(now);
  for(const id of [...snapshot.vehicleIds].sort()){
   await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${id} FOR UPDATE`;
   const {vehicle,listingId}=await eligibleMainCarStock(tx,snapshot,id,today,undefined,undefined,now);
   // The combined release has just rechecked this set in the same transaction.
   // A standalone publication must apply those same first-month gates itself.
   if(!review&&snapshot.termMonthlyFees){
    const facts:StockReview=new Map();
    const ready=await initialDeliveryAvailable(tx,snapshot,supplyWindow(today,now),id,undefined,now,undefined,facts);
    const issues=facts.get(id)?.blockers??[];
    ensure(ready,409,issues.some(b=>b.target==='insurance')?'MAINCAR_COVERAGE_REQUIRED':'MAINCAR_STOCK_REQUIRED',
     issues.map(b=>b.message).join('；')||'未核实首月可用车源，请重新核对');
   }
   await requirePublicationReady(tx,id,listingId,now,review);
   models.add(vehicle.modelDefinitionId);
  }
  ensure(row.modelDefinitionIds.every((id:string)=>models.has(id)),409,'MAINCAR_MODEL_REQUIRED','每项可订车型均须有符合承诺的真实实车');
  const updated=await tx.mainCarOfferVersion.update({where:{id:row.id},data:{snapshot,status:'PUBLISHED',revision:{increment:1},publishedBy:actor.id,publishedAt:now}});
  await audit(tx,actor.id,'PUBLISH','maincar-offers',row.id,{snapshotHash:snapshot.snapshotHash});
  return offerDto(updated,true,true);
 });
}
export async function voidMainCarDraft(tx:any,actor:StaffActor,raw:unknown):Promise<MainCarOfferDto>{
 const input=publishInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 await tx.$queryRaw`SELECT id FROM "MainCarOfferVersion" WHERE id=${input.offerVersionId} FOR UPDATE`;
 return archiveCommand(tx,actor,'maincar-offer:'+input.offerVersionId,'VOID',input,async()=>{
  const row=await tx.mainCarOfferVersion.findUnique({where:{id:input.offerVersionId}});
  ensure(row,404,'NOT_FOUND','主驾商品不存在');
  ensure(row.revision===input.revision&&row.status==='DRAFT',409,'REVISION_CONFLICT','仅可作废当前草稿，请刷新后核对');
  const updated=await tx.mainCarOfferVersion.update({where:{id:row.id},data:{status:'VOIDED',revision:{increment:1}}});
  await audit(tx,actor.id,'VOID','maincar-offers',row.id,{offerId:row.offerId,version:row.version});
  return offerDto(updated,false,true);
 });
}
export async function listCatalogRows(tx:any,raw:unknown,staff:boolean,includeSnapshot?:((snapshot:ReturnType<typeof assertMainCarSnapshot>)=>boolean),surface:'MAINCAR'|'SCENE'='MAINCAR'):Promise<{rows:any[];total:number;page:number;pageSize:number}>{
 const {page,pageSize,status,category,modelDefinitionId}=offerQuery.parse(raw);
 const where={...(category?{category}:{}),...(modelDefinitionId?{modelDefinitionIds:{has:modelDefinitionId}}:{}),status:staff?(status??{in:['DRAFT','PUBLISHED']}):'PUBLISHED'};
 const orderBy=[{createdAt:'desc'},{id:'desc'}],offset=(page-1)*pageSize;
 if(staff){
  const rows=await tx.mainCarOfferVersion.findMany({where,orderBy,skip:offset,take:pageSize});
  return {rows,total:await tx.mainCarOfferVersion.count({where}),page,pageSize};
 }
 // A main-car display decision must not remove a scene entitlement. Scene callers
 // supply their own scope and retain the scene catalogue's existing selection rules.
 if(surface==='MAINCAR'){
  const ids=await visibleMainCarVersions(tx);
  const rows:any[]=[];let total=0;
  for(let i=0;i<ids.length;i+=100){
   const pageIds=ids.slice(i,i+100);
   const batch=await tx.mainCarOfferVersion.findMany({where:{...where,id:{in:pageIds}}});
   const mapped=new Map<string,any>(batch.map((row:any)=>[row.id,row]));
   for(const id of pageIds){
    const row=mapped.get(id);
    const snapshot=row&&catalogSnapshot(row);
    if(!snapshot||includeSnapshot&&!includeSnapshot(snapshot))continue;
    if(total>=offset&&rows.length<pageSize)rows.push(row);
    total++;
   }
  }
  return {rows,total,page,pageSize};
 }
 // Filter latest versions first, then skip corrupt frozen snapshots before counting or paging.
 const latest=await tx.mainCarOfferVersion.groupBy({by:['offerId'],where:{status:'PUBLISHED'},_max:{version:true}});
 Object.assign(where,{OR:latest.map((v:any)=>({offerId:v.offerId,version:v._max.version}))});
 const rows:any[]=[];let total=0;
 for(let skip=0;;skip+=100){
  const batch=await tx.mainCarOfferVersion.findMany({where,orderBy,skip,take:100});
  for(const row of batch){
   const snapshot=catalogSnapshot(row);
   if(!snapshot||includeSnapshot&&!includeSnapshot(snapshot))continue;
   if(total>=offset&&rows.length<pageSize)rows.push(row);
   total++;
  }
  if(batch.length<100)break;
 }
 return {rows,total,page,pageSize};
}
export async function listMainCarOffers(tx:any,raw:unknown,staff:boolean){
 const {rows,...page}=await listCatalogRows(tx,raw,staff);
 const snapshots=staff?[]:rows.map(catalogSnapshot).filter(snapshot=>snapshot!==null);
 const [published,covers,albums]=await Promise.all([publishedTermMap(tx,rows),staff?undefined:readOfferCoverImages(tx,snapshots),publicAlbums(tx,snapshots)]);
 const state=staff?await mainCarCatalogState(tx):undefined;
 const now=new Date(),day=shanghaiDay(now);
 const needsCheck=(row:any)=>row.status==='PUBLISHED'&&row.snapshot?.termMonthlyFees&&state?.(row.id)==='VISIBLE';
 const context=staff&&rows.some(needsCheck)?await readApplicationContext(tx,now):undefined;
 const direct=(staff?rows.some(needsCheck):snapshots.some(s=>s.termMonthlyFees))?await orderDocuments(tx):null;
 const items=await Promise.all(rows.map(async(row:any)=>{
  const availableVehicleIds=staff&&row.status==='PUBLISHED'?[] as string[]:undefined;
  const catalogState=state&&row.status==='PUBLISHED'?state(row.id):undefined;
  const {available,sourceReady,stockReview}=await assessMainCarOffer(tx,row,day,undefined,false,availableVehicleIds,undefined,now,staff&&catalogState==='VISIBLE');
  const offer={...offerDto(row,available&&(!staff||catalogState==='VISIBLE'),staff,sourceReady,needsCheck(row)?context:undefined,stockReview),...(catalogState?{catalogState}:{}),
    ...(direct&&(!staff||needsCheck(row))&&row.snapshot?.termMonthlyFees?{checkoutMode:'MAINCAR_ORDER_V1',checkoutReadiness:checkoutReadiness(row.snapshot,direct.ready,sourceReady)}:{}),
    ...(availableVehicleIds?{availableVehicleIds}:{})};
  const terms=published.get(row.id);
  return covers?{...offer,...(terms?{publishedTerms:terms}:{}),...(albums.has(row.id)?{album:albums.get(row.id)}:{}),coverImageUrl:covers.get(row.id)??null}:terms?{...offer,publishedTerms:terms}:offer;
 }));
 return {...page,items};
}
