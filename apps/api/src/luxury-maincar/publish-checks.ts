import {hasMainCarBundle,type MainCarEdition} from './document-edition';
import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {allowed} from '../auth/role-policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {validatePublishedVersion,versionSnapshot} from '../products/snapshot';
import type {ProductSnapshot} from '../products/types';
import {requireCurrentLuxuryPricingVersion} from '../products/model-pricing';
import {checkSelectedStock} from './model-supply';
import {shanghaiDay} from '../usage/rules';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {publicationReadiness,type PublicationReview} from '../vehicles/publish-readiness';
import {checkMainCarStockPlan,readMainCarStockVehicle,requireMainCarStockAgreement,requireMainCarStockPlan} from './holds';
import {readMainCarOfferDocuments,readMainCarOfferModels,readMainCarSourceProduct,requireMainCarProductSnapshot,requireExplicitSceneModelScope} from './offers';
import {assertMainCarSnapshot,buildMainCarSnapshot,draftSceneDocumentType,mainCarPolicyDocumentRef,mainCarVehicleFacts,monthlyDocumentType,quarterDocumentType,type MainCarVehicleCriteria} from './policy';
import {currentMonthlyMainCarDocumentType,luxuryCommercialRevision,mainCarScenePricingRule} from './segmented-policy';
import {policyDraft} from './types';
import {readMainCarBundle,r4MileageType} from './r4-documents';
import {dailyRentSceneDocumentType} from './segmented-policy';
import {requireDailyRentMainCarTemplate} from './contracts';
import {readSceneTemplate} from '../luxury-scenarios/scene-template';

type Blocker={code:string;message:string};

async function check<T>(blockers:Blocker[],run:()=>T|Promise<T>,fallback?:Blocker):Promise<T|undefined>{
 try{return await run();}
 catch(error){
  let blocker:Blocker;
  if(error instanceof ZodError){
   blocker=fallback??{code:'MAINCAR_SOURCE_INVALID',message:'商品或产品来源格式有误，请重新核对'};
  }else if(error instanceof HttpException&&[400,403,404,409].includes(error.getStatus())){
   const body=error.getResponse();
   if(!body||typeof body!=='object'||!('error' in body))throw error;
   const detail=body.error as Blocker|undefined;
   if(typeof detail?.code!=='string'||typeof detail?.message!=='string')throw error;
   blocker=fallback??detail;
  }else throw error;
  if(!blockers.some(entry=>entry.code===blocker.code))blockers.push(blocker);
  return undefined;
 }
}

async function inspectVehicle(tx:any,id:string,criteria:MainCarVehicleCriteria,productVersionId:string,product:ProductSnapshot|undefined,now:Date,planPending=false,review?:PublicationReview){
 const blockers:Blocker[]=[],vehicle=review?.candidate(tx,id)??await readMainCarStockVehicle(tx,id);
 if(!vehicle)return {id,blockers:[{code:'MAINCAR_VEHICLE_MISMATCH',message:'车辆档案已不存在'}]};
 const {identity,assessed,withinLimits}=mainCarVehicleFacts(criteria,vehicle);
 if(!identity)blockers.push({code:'MAINCAR_VEHICLE_MISMATCH',message:'实车、车型或年款不符合商品承诺'});
 if(!assessed)blockers.push({code:'MAINCAR_CONDITION_REQUIRED',message:'请先完成车辆车况核验'});
 if(assessed&&criteria.conditionLimits&&!withinLimits)blockers.push({code:'MAINCAR_VEHICLE_MISMATCH',message:'已核验车况超出该商品的车况限制'});
 if(!['PUBLISHED','RESERVED','IN_USE'].includes(vehicle.status))blockers.push({code:'VEHICLE_NOT_ACTIVATED',message:'车辆尚未激活或当前状态不可履约'});
 if(vehicle.luxurySupply?.excluded)blockers.push({code:'LUXURY_SUPPLY_EXCLUDED',message:'车辆已人工排除，请核对豪车库存'});
 if(!vehicle.catalogPublished)blockers.push({code:'MAINCAR_STOCK_DISABLED',message:'共享车源尚未启用'});
 if(vehicle.holdId||vehicle.reservedOrderId||['RESERVED','IN_USE'].includes(vehicle.status))blockers.push({code:'VEHICLE_UNAVAILABLE',message:'车辆已被预留或在用，请改选当前可用车源'});
 await check(blockers,()=>requireVehicleUnrestricted(tx,vehicle.id,'ALLOCATION'));
 const assets=review?await review.preflight(tx,id,now):await publicationReadiness(tx,id,undefined,now);
 for(const detail of assets.checks){
  if(detail.required&&!detail.passed&&detail.key!=='PRODUCT')blockers.push({code:detail.key,message:detail.messages.join('、')});
 }
 const plan=planPending?undefined:await check(blockers,()=>requireMainCarStockPlan(tx,id,productVersionId),{code:'PLAN_UNAVAILABLE',message:'请上架本车对应定价版本的履约方案，并设为可见'});
 if(product){
  if(plan)await check(blockers,()=>checkMainCarStockPlan(tx,plan.id,canonicalHash(product)));
  const segmented=product.configurationVersion===3;
  await check(blockers,()=>requireMainCarStockAgreement(tx,id,shanghaiDay(now),segmented?1:product.months,segmented,!!product.termMonthlyFees,now),{
   code:'MAINCAR_COOPERATION_REQUIRED',message:'缺少覆盖起租期的有效合作协议'
  });
 }
 return {id,blockers,modelId:identity?vehicle.modelDefinitionId as string:undefined};
}

/** An advisory preflight. Actual publication still checks and locks its sources within the command transaction. */
export async function readMainCarPublishChecks(tx:any,actor:StaffActor,offerVersionId:string,now=new Date()){
 const row=await tx.mainCarOfferVersion.findUnique({where:{id:offerVersionId}});
 ensure(row,404,'NOT_FOUND','主驾商品不存在');
 return checkMainCarPublication(tx,actor,row,now);
}

// Only the combined release preview can plan an unpublished price or a pending stock link.
// The final offer command always revalidates the actual published records in the transaction.
export async function checkMainCarPublication(tx:any,actor:StaffActor,row:any,now:Date,planned?:{price:any;pending:ReadonlySet<string>;review:PublicationReview}){
 const [newer,productRow,docs,models]=await Promise.all([
  tx.mainCarOfferVersion.count({where:{offerId:row.offerId,version:{gt:row.version},status:{not:'VOIDED'}}}),
  planned?.price??readMainCarSourceProduct(tx,row.productVersionId),
  readMainCarOfferDocuments(tx,row),
  readMainCarOfferModels(tx,row.status==='DRAFT'?[...new Set<string>([...row.modelDefinitionIds,...(row.policyDraft?.sceneModelDefinitionIds??[])])]:row.modelDefinitionIds),
 ]);
 const sourceBlockers:Blocker[]=[];
 let reviewed:{documentRelease:MainCarEdition;documentSetHash:string}|undefined;
 const draftPrice=planned&&productRow.status==='DRAFT';
 const product=await check(sourceBlockers,()=>{
  if(!draftPrice)return requireMainCarProductSnapshot(productRow);
  validatePublishedVersion(productRow,true);
  return versionSnapshot(productRow);
 });
 if(product&&!draftPrice&&row.status==='DRAFT')await check(sourceBlockers,()=>requireCurrentLuxuryPricingVersion(tx,productRow));
 const draft=await check(sourceBlockers,()=>policyDraft.parse(row.policyDraft));
 const latest=row.status!=='VOIDED'&&newer===0;

 if(draft){
  if(row.status==='DRAFT')await check(sourceBlockers,()=>requireExplicitSceneModelScope(productRow?.configurationVersion,draft.commercialRevision,draft.sceneModelDefinitionIds));
  const segmented=productRow?.configurationVersion===3||draft.commercialRevision===luxuryCommercialRevision;
  const current=draft.commercialRevision===luxuryCommercialRevision;
  const daily=draftSceneDocumentType(docs,draft.scenePolicyDocumentId,current)===dailyRentSceneDocumentType;
  const needsR4=daily&&(row.status==='DRAFT'||hasMainCarBundle(row.snapshot?.documentRelease));
  const mileageType=needsR4?r4MileageType:segmented?(current?currentMonthlyMainCarDocumentType:monthlyDocumentType):quarterDocumentType;
  const mileageId=segmented?draft.monthlyPolicyDocumentId:draft.quarterPolicyDocumentId;
  await check(sourceBlockers,()=>mainCarPolicyDocumentRef(docs,mileageId,mileageType),{
   code:'MAINCAR_MILEAGE_POLICY_UNAPPROVED',message:needsR4?'临租日价须搭配同版主驾月度里程政策':`请关联已核对启用的${segmented?'月度':'季度'}里程政策`
  });
  await check(sourceBlockers,()=>mainCarPolicyDocumentRef(docs,draft.scenePolicyDocumentId,draftSceneDocumentType(docs,draft.scenePolicyDocumentId,current)),{
   code:'MAINCAR_SCENE_POLICY_UNAPPROVED',message:'请关联已核对启用的场景服务政策'
  });
  if(!draft.conditionLimits)sourceBlockers.push({code:'MAINCAR_CONDITION_LIMITS_REQUIRED',message:'请核定允许的车况范围'});
  if(!draft.specialRestrictions)sourceBlockers.push({code:'MAINCAR_RESTRICTIONS_REQUIRED',message:'请填写特殊限制说明'});
 }
 if(!row.vehicleIds.length)sourceBlockers.push({code:'MAINCAR_STOCK_REQUIRED',message:'请选择履约实车'});

 if(product&&draft){
  const blockers:Blocker[]=[];
  const snapshot=await check(blockers,()=>buildMainCarSnapshot(row,product,docs,models,row.status==='DRAFT'?models:row.snapshot?.sceneModels??[]));
  sourceBlockers.push(...blockers.filter(blocker=>!['MAINCAR_POLICY_UNAPPROVED','MAINCAR_OFFER_INCOMPLETE'].includes(blocker.code)));
  if(snapshot&&mainCarScenePricingRule(snapshot)){
   const edition=snapshot.documentRelease;
   if(hasMainCarBundle(edition)){
      const refs=await check(sourceBlockers,()=>readMainCarBundle(tx,edition));
      if(refs)reviewed={documentRelease:edition,documentSetHash:canonicalHash(refs)};
     }
   await check(sourceBlockers,()=>requireDailyRentMainCarTemplate(tx),{code:'MAINCAR_TEMPLATE_REQUIRED',message:'请先核定并发布支持场景临租日价的主驾订阅合同'});
   await check(sourceBlockers,()=>readSceneTemplate(tx,snapshot),{code:'SCENE_TEMPLATE_REQUIRED',message:'请先核定并发布支持场景临租日价的场景换用确认协议'});
  }
  if(snapshot&&row.status==='PUBLISHED')await check(sourceBlockers,()=>{
   ensure(assertMainCarSnapshot(row.snapshot).snapshotHash===snapshot.snapshotHash,409,'MAINCAR_SOURCE_CHANGED','主驾产品或政策来源已变化');
  });
 }

 const criteria:MainCarVehicleCriteria={models:models.filter((model:MainCarVehicleCriteria['models'][number])=>row.modelDefinitionIds.includes(model.id)),yearMin:row.yearMin,yearMax:row.yearMax,vehicleIds:row.vehicleIds,conditionLimits:draft?.conditionLimits};
 const vehicles=[];
 const represented=new Set<string>();
 const stock=!planned&&productRow?.configurationVersion===3&&productRow.termMonthlyFees&&row.vehicleIds.length
  ?await checkSelectedStock(tx,productRow,{...criteria,modelDefinitionIds:row.modelDefinitionIds,vehicleIds:row.vehicleIds},now,true):[];
 // Sequential reads keep the preflight bounded for transactions with many vehicles.
 for(const id of row.vehicleIds as string[]){
  const {modelId,...result}=await inspectVehicle(tx,id,criteria,row.productVersionId,product,now,planned?.pending.has(id),planned?.review);
  if(modelId)represented.add(modelId);
  const car=stock.find(c=>c.vehicleId===id);
  for(const issue of car?.blockers??[]){
   if(!result.blockers.some(e=>e.code===issue.code&&e.message===issue.message))result.blockers.push(issue);
  }
  vehicles.push({...result,...(car?{occupancy:car.occupancy,currentValid:car.currentValid,currentTypes:car.currentTypes}:{})});
 }
 if(row.vehicleIds.length&&row.modelDefinitionIds.some((id:string)=>!represented.has(id))&&!sourceBlockers.some(row=>row.code==='MAINCAR_MODEL_REQUIRED')){
  sourceBlockers.push({code:'MAINCAR_MODEL_REQUIRED',message:'每项所选车型都需要匹配的实车'});
 }
 return {
  offerVersionId:row.id,revision:row.revision,latest,...(planned?reviewed:undefined),
  canPublish:row.status==='DRAFT'&&latest&&allowed(actor.role,'luxury',true)&&allowed(actor.role,'goods',true),
  sourceBlockers,vehicles,
 };
}
