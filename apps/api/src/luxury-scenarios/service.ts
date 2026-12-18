import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {isCurrentLuxuryCommercialPolicy,luxuryCommercialRevision,mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';
import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import {audit,hash} from '../common/data';
import {ensure,fail} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {luxuryAppId,requireBusinessKind} from '../business-scope/policy';
import type {CustomerBusinessScope} from '../business-scope/types';
import {requireOrderScope} from '../business-scope/repository';
import {archiveCommand} from '../offline-documents/command';
import {customerInput,replacementInput,quoteInput,confirmInput,expireInput,type Reason} from './types';
import {commandInput} from '../luxury-maincar/types';
import {offerPriceIsCurrent} from '../luxury-maincar/offers';
import {amendmentLeadRequestedAt,checkWindow,schedulingSource,requireRestorationCalendar,frozenSchedulingSource} from './scheduling-policy';
import {distanceSource,liveTerms,readSceneTemplate,replacementSource,sceneOffer} from './source-readiness';
import {scenarioDto} from './views';
import {quoteScenario,type ScenarioPricingInput} from './pricing';
import {DAY_MS} from './pricing-types';
import {sceneSigningScopeSupported} from './scene-template';
import {bindCapacity,lockedCapacity,releaseSceneHold,vehicleIdentification} from './capacity';
import {requireSceneInventory} from './inventory';
import {requireSceneOfferModels} from './model-scope';
import {listSceneCatalog} from './catalog';

const customerActor=(s:CustomerBusinessScope)=>({id:s.customerId,role:'CUSTOMER'});
async function lockedOrder(tx:any,id:string,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${id} FOR UPDATE`;
 const o=scope?await requireOrderScope(tx,scope,id):await tx.order.findUnique({where:{id}});
 ensure(o?.businessKind==='LUXURY_MAINCAR'&&o.originAppId===luxuryAppId,404,'NOT_FOUND','主驾订单不存在');return o;
}
export async function listOrderSceneOffers(tx:any,scope:CustomerBusinessScope,orderId:string,query:unknown){
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 const order=await requireOrderScope(tx,scope,orderId);
 ensure(order.businessKind==='LUXURY_MAINCAR'&&order.originAppId===scope.appId&&scope.appId===luxuryAppId,404,'NOT_FOUND','主驾订单不存在');
 const terms=await liveTerms(tx,order);
 ensure(terms.serviceEndAt>new Date(),409,'SCENE_ACTIVE_ORDER_REQUIRED','本次主驾用车时段已结束');
 return listSceneCatalog(tx,query,{main:terms.main,sceneRef:(order.finalPlanSnapshot as any).mainCarContractSource?.documents?.M02,monthlyFeeAmount:terms.terms.monthlyFeeAmount,serviceEndAt:terms.serviceEndAt});
}
export async function listSceneOrders(tx:any,scope:CustomerBusinessScope){
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 ensure(scope.appId===luxuryAppId,404,'NOT_FOUND','主驾订单不存在');
 const candidates=await tx.order.findMany({where:{
  customerId:scope.customerId,originAppId:scope.appId,businessKind:'LUXURY_MAINCAR',status:'ACTIVE',currentAssignmentId:{not:null},
  luxuryScenarios:{none:{closedAt:null}},changes:{none:{status:{notIn:['APPLIED','REJECTED','CANCELLED']}}}
 },select:{id:true},orderBy:[{createdAt:'desc'},{id:'desc'}]});
 const items=[];
 for(const candidate of candidates){
  try{
   const order=await requireOrderScope(tx,scope,candidate.id);
   const terms=await liveTerms(tx,order);
   if(terms.serviceEndAt<=new Date())continue;
   items.push({id:order.id,revision:order.revision,customerId:order.customerId,title:terms.main.title});
  }catch(error){
   if(error instanceof ZodError||error instanceof HttpException&&[400,403,404,409].includes(error.getStatus()))continue;
   throw error;
  }
 }
 return {items};
}
async function lockBooking(tx:any,id:string,scope?:CustomerBusinessScope){
 const found=await tx.luxuryScenarioBooking.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})},select:{orderId:true}});
 ensure(found,404,'NOT_FOUND','预约不存在');
 const order=await lockedOrder(tx,found.orderId,scope);
 await tx.$queryRaw`SELECT id FROM "LuxuryScenarioBooking" WHERE id=${id} FOR UPDATE`;
 const booking=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id}});
 const change=await tx.orderChange.findFirstOrThrow({where:{orderId:order.id,customerId:order.customerId,scenarioId:id,kind:'LUXURY_SCENE',leg:'OUTBOUND'}});
 return {order,booking,change};
}
function requireRevision(row:any,n:number){ensure(row.revision===n,409,'REVISION_CONFLICT','预约或订单版本已变化');}
async function noOverlap(tx:any,customerId:string,start:Date,end:Date,id?:string){
 ensure(!await tx.luxuryScenarioBooking.count({where:{customerId,closedAt:null,...(id?{id:{not:id}}:{}),startAt:{lt:end},endAt:{gt:start}}}),409,'SCENE_OVERLAP','客户已有重叠的未结束预约');
}
async function create(tx:any,scope:CustomerBusinessScope|undefined,actor:{id:string;role:string},input:ReturnType<typeof customerInput.parse>&{workOrderId?:string},recordedIntent=false){
 const order=await lockedOrder(tx,input.orderId,scope);
 const reason:Reason=scope||recordedIntent?'CUSTOMER_SCENE':'PROVIDER_REPLACEMENT';
 return archiveCommand(tx,actor,'scene-order:'+order.id,recordedIntent?'RECORD_INTENT':'CREATE',input,async()=>{
  ensure(process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true',409,'SCENE_TRANSACTIONS_DISABLED','当前未开放新场景预约');
  requireRevision(order,input.revision);
  const terms=await liveTerms(tx,order),scene=await sceneOffer(tx,input.sceneOfferVersionId);
  const eligibleScene=reason==='CUSTOMER_SCENE'?requireSceneOfferModels(terms.main.sceneModelDefinitionIds,scene):scene;
  if(reason==='CUSTOMER_SCENE')ensure(await offerPriceIsCurrent(tx,scene),409,'LUXURY_PRICING_NOT_CURRENT','该商品引用的定价不可用，请重新选择商品');
  if(input.workOrderId)await replacementSource(tx,input.workOrderId,order,terms.assignment);
  const requestedAt=new Date(),startAt=new Date(input.startAt),endAt=new Date(input.endAt);
  const policy=reason==='CUSTOMER_SCENE'?await schedulingSource(tx,scene,terms.main):null;
  const disposition=checkWindow(reason,requestedAt,startAt,endAt,terms.serviceEndAt,policy,terms.serviceScope);
  if(reason==='CUSTOMER_SCENE'){
   requireRestorationCalendar(terms.main,policy,+endAt,+terms.serviceEndAt);
  }
  await noOverlap(tx,order.customerId,startAt,endAt);
  ensure(!await tx.luxuryScenarioBooking.count({where:{orderId:order.id,closedAt:null}}),409,'SCENE_OPEN_BOOKING','本订单已有未结束的预约');
  ensure(!await tx.orderChange.count({where:{orderId:order.id,status:{notIn:['APPLIED','REJECTED','CANCELLED']}}}),409,'ACTIVE_ORDER_CHANGE','已有未完成的订单变更');
  if(scope)await requireSceneInventory(tx,eligibleScene,startAt,endAt);
  const booking=await tx.luxuryScenarioBooking.create({data:{orderId:order.id,customerId:order.customerId,reason,workOrderId:input.workOrderId??null,sceneOfferVersionId:scene.offerVersionId,mainCarSnapshotHash:terms.main.snapshotHash,mainCarSnapshotJson:terms.main,requestedAt,startAt,endAt,address:input.address,returnDisposition:disposition,serviceEndAt:terms.serviceEndAt,termsSourceId:terms.stage.id}});
  await tx.orderChange.create({data:{kind:'LUXURY_SCENE',leg:'OUTBOUND',scenarioId:booking.id,orderId:order.id,customerId:order.customerId,reason,createdBy:actor.id,originalContractId:terms.chain.original.contractId,originalArchiveVersionId:terms.chain.original.archiveVersionId,originalAssignmentId:terms.assignment.id,priorTermsVersionId:terms.chain.termsVersionId,priorTerms:terms.terms,priorTermsHash:terms.chain.termsHash,idempotencyKey:'scene:'+booking.id,requestHash:hash(input)}});
  await tx.order.update({where:{id:order.id},data:{revision:{increment:1}}});
  await audit(tx,actor.id,recordedIntent?'SCENE_INTENT_RECORDED':'SCENE_CREATED','luxury-scenarios',booking.id,{reason,workOrderId:input.workOrderId??null},actor.role==='CUSTOMER'?'CUSTOMER':'ADMIN');
  return scenarioDto(tx,booking);
 });
}
export async function createCustomerScenario(tx:any,scope:CustomerBusinessScope,raw:unknown){return create(tx,scope,customerActor(scope),customerInput.parse(raw));}
export async function recordSceneIntent(tx:any,actor:StaffActor,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 return create(tx,undefined,actor,customerInput.parse(raw),true);
}
export async function createProviderReplacement(tx:any,actor:StaffActor,raw:unknown){await requireCurrentStaff(tx,actor,'luxury',true);return create(tx,undefined,actor,replacementInput.parse(raw));}

function checkedPrice(input:ScenarioPricingInput){
 try{return quoteScenario(input);}catch(error){if(error instanceof RangeError||error instanceof TypeError)fail(400,'SCENE_PRICE_INVALID','运距、计划时间或来源金额超出支持范围');throw error;}
}
type QuoteInput=ReturnType<typeof quoteInput.parse>;
type Locked=Awaited<ReturnType<typeof lockBooking>>;
async function commercialSource(tx:any,{booking:b,order,change}:Locked,input:QuoteInput,operator:string,frozenQuote?:any){
 const t=await liveTerms(tx,order),scene=await sceneOffer(tx,b.sceneOfferVersionId,{retained:true});
 ensure(canonicalHash(b.mainCarSnapshotJson)===canonicalHash(t.main)&&b.mainCarSnapshotHash===t.main.snapshotHash&&t.assignment.id===change.originalAssignmentId&&t.chain.original.contractId===change.originalContractId&&t.chain.original.archiveVersionId===change.originalArchiveVersionId,409,'SCENE_SOURCE_CHANGED','主驾约定、原合同档案或当前在用分配已变化');
 const r4Disclosure=frozenQuote?frozenQuote.r4Disclosure:input.r4Disclosure;
 ensure((b.reason==='CUSTOMER_SCENE'&&hasMainCarBundle(t.main.documentRelease))===!!r4Disclosure,400,'MAINCAR_R4_FACTS','请按本单签约版本核对场景车保险及重点条款说明凭证');
 const pricingRule=b.reason==='CUSTOMER_SCENE'?mainCarScenePricingRule(t.main):undefined;
 if(pricingRule&&!frozenQuote)ensure(await offerPriceIsCurrent(tx,scene),409,'LUXURY_PRICING_NOT_CURRENT','该商品引用的定价不可用，请重新预约报价');
 const startAt=input.startAt?new Date(input.startAt):b.startAt,endAt=input.endAt?new Date(input.endAt):b.endAt;
 const policy=b.reason==='CUSTOMER_SCENE'?(frozenQuote?await frozenSchedulingSource(tx,t.main,frozenQuote,scene):await schedulingSource(tx,scene,t.main)):null;
 const accepted=b.confirmedOutboundQuoteId?await tx.delayQuote.findFirst({where:{id:change.activeQuoteId,changeId:change.id,status:'CONFIRMED'}}):null;
 if(b.confirmedOutboundQuoteId)ensure(accepted&&accepted.commercialHash===canonicalHash(accepted.snapshot)&&Date.parse(accepted.snapshot.startAt)===+b.startAt,409,'SCENE_SOURCE_CHANGED','原预约提前量来源已变化');
 const leadRequestedAt=frozenQuote?new Date(frozenQuote.leadRequestedAt):amendmentLeadRequestedAt(b.requestedAt,b.startAt,startAt,accepted?new Date(accepted.snapshot.leadRequestedAt):null,new Date());
 const disposition=checkWindow(b.reason,leadRequestedAt,startAt,endAt,t.serviceEndAt,policy,t.serviceScope);
 if(b.reason==='CUSTOMER_SCENE')requireRestorationCalendar(t.main,policy,+endAt,+t.serviceEndAt);
 ensure(startAt>=new Date(),409,'SCENE_WINDOW_INVALID','计划交接时间已过');
 await noOverlap(tx,order.customerId,startAt,endAt,b.id);
 const workOrder=b.workOrderId?await replacementSource(tx,b.workOrderId,order,t.assignment):null;
 const evidence=await distanceSource(tx,input.distanceEvidenceId,operator);
 const price=checkedPrice({...(t.serviceScope?{serviceScope:t.serviceScope}:{}),...(b.reason==='CUSTOMER_SCENE'?{reason:'CUSTOMER_SCENE',days:(+endAt-+startAt)/DAY_MS,pricingRule}:{reason:'PROVIDER_REPLACEMENT',workOrderId:workOrder!.id}),startAt:+startAt,endAt:+endAt,serviceEndAt:+t.serviceEndAt,termsSourceId:t.stage.id,mainMonthlyFen:t.terms.monthlyFeeAmount,sceneMonthlyFen:scene.monthlyFeeAmount,region:input.region,distanceMeters:input.distanceMeters,distanceEvidenceId:evidence.id});
 const eligibleScene=b.reason==='CUSTOMER_SCENE'?requireSceneOfferModels(t.main.sceneModelDefinitionIds,scene):scene;
 const capacity=await lockedCapacity(tx,b,change,{...input,startAt,endAt,serviceEndAt:t.serviceEndAt,disposition,scene:eligibleScene,main:t.main,assignment:t.assignment,allowModelStock:policy?.scarcitySource==='MODEL_PRICING'});
 const currentVehicle=await tx.vehicle.findUniqueOrThrow({where:{id:t.assignment.vehicleId}});
 const target=capacity.candidates.find(c=>c.role==='OUTBOUND')!;
 const snapshot={...(r4Disclosure?{r4Disclosure}:{}),...(isCurrentLuxuryCommercialPolicy(t.main)?{commercialRevision:luxuryCommercialRevision}:{}),...(t.serviceScope?{serviceScope:t.serviceScope}:{}),leadRequestedAt:leadRequestedAt.toISOString(),executionMode:'ELECTRONIC',agreementMode:'OWN_SIGNED',leg:'OUTBOUND',oldVehicleIdentification:vehicleIdentification(currentVehicle),targetVehicleIdentification:target.vehicleIdentification,targetVehicleId:target.vehicleId,targetLessorSnapshot:target.lessorSnapshot,schema:'LUXURY_SCENE_V1',scenarioId:b.id,orderId:order.id,customerId:order.customerId,address:b.address,reason:b.reason,workOrder,price,region:input.region,distanceMeters:input.distanceMeters,evidence,expiresAt:new Date(input.expiresAt).toISOString(),startAt:startAt.toISOString(),endAt:endAt.toISOString(),originalContractId:change.originalContractId,originalArchiveVersionId:change.originalArchiveVersionId,originalAssignmentId:t.assignment.id,termsSourceId:t.stage.id,termsSourceHash:t.stage.snapshotHash,priorTermsVersionId:t.chain.termsVersionId,priorTermsHash:t.chain.termsHash,mainCarSnapshotHash:t.main.snapshotHash,mainMonthlyFen:t.terms.monthlyFeeAmount,mainOwnerId:t.terms.lessorSnapshot.ownerId,sceneOfferVersionId:scene.offerVersionId,sceneSnapshotHash:scene.snapshotHash,sceneMonthlyFen:scene.monthlyFeeAmount,...(pricingRule?{sceneProductVersionId:scene.productVersionId}:{}),rule:t.main.scenePolicy,scheduling:policy,template:await readSceneTemplate(tx,order),candidates:capacity.candidates};
 return {capacity,snapshot,priorTerms:t.terms,commercialHash:canonicalHash(snapshot)};
}
async function beforeExecution(tx:any,{booking,change}:Locked){
 ensure(!booking.closedAt&&!change.returnHandoverId&&!change.deliveryHandoverId&&['DRAFT','AWAITING_CONFIRMATION','AWAITING_SIGNATURE'].includes(change.status),409,'SCENE_EXECUTION_STARTED','请按当前履约阶段办理补充约定');
 if(booking.confirmedOutboundQuoteId){
  await (await import('./finance')).requireUntouchedScenarioDrafts(tx,booking.id);
  ensure(!await tx.contract.count({where:{delayQuote:{changeId:change.id}}})&&!await tx.delayQuote.count({where:{changeId:change.id,OR:[{financePreparedAt:{not:null}},{approvedArchiveVersionId:{not:null}}]}})&&!await tx.handover.count({where:{changeId:change.id}}),409,'SCENE_EXECUTION_STARTED','已有签署、资金或交接来源，须办理正式补充约定');
 }
}
async function bump(tx:any,id:string,data:object={}){return tx.luxuryScenarioBooking.update({where:{id},data:{...data,revision:{increment:1}}});}
export async function reserveScenarioVehicles(tx:any,actor:StaffActor,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const input=quoteInput.parse(raw),lock=await lockBooking(tx,id),{booking:b,change}=lock;
 return archiveCommand(tx,actor,'scene:'+id,'QUOTE',input,async()=>{
  requireRevision(b,input.revision);await beforeExecution(tx,lock);
  ensure(new Date(input.expiresAt)>new Date(),400,'SCENE_QUOTE_EXPIRED','报价有效期已过');
  const {capacity,snapshot,commercialHash}=await commercialSource(tx,lock,input,actor.id);
  const last=await tx.delayQuote.findFirst({where:{changeId:change.id},orderBy:{revision:'desc'}});
  await tx.delayQuote.updateMany({where:{changeId:change.id,status:'PUBLISHED'},data:{status:'SUPERSEDED'}});
  const q=await tx.delayQuote.create({data:{changeId:change.id,revision:(last?.revision??0)+1,status:'PUBLISHED',commercialHash,snapshot,fundsSnapshot:{schema:'LUXURY_SCENE_V1',price:snapshot.price},createdBy:actor.id}});
  if(!b.confirmedOutboundQuoteId){
   await bindCapacity(tx,b,change.id,q.id,new Date(input.expiresAt),capacity);
   await tx.orderChange.update({where:{id:change.id},data:{status:'AWAITING_CONFIRMATION',activeQuoteId:q.id,revision:{increment:1}}});
  }
  await audit(tx,actor.id,'SCENE_QUOTED','luxury-scenarios',id,{quoteId:q.id,commercialHash});
  return scenarioDto(tx,await bump(tx,id));
 });
}
export async function confirmScenario(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const input=confirmInput.parse(raw),lock=await lockBooking(tx,id,scope),{booking:b,change}=lock;
 return archiveCommand(tx,customerActor(scope),'scene:'+id,'CONFIRM',input,async()=>{
  requireRevision(b,input.revision);await beforeExecution(tx,lock);
  const q=await tx.delayQuote.findFirst({where:{id:input.quoteId,changeId:change.id,status:'PUBLISHED'}});
  ensure(q&&q.commercialHash===input.commercialHash&&q.commercialHash===canonicalHash(q.snapshot),409,'SCENE_QUOTE_CHANGED','报价已变化');
  const s=q.snapshot;ensure(new Date(s.expiresAt)>new Date(),409,'SCENE_QUOTE_EXPIRED','报价已过期');
  const scene=s.candidates.find((v:any)=>v.role==='OUTBOUND'),ret=s.candidates.find((v:any)=>v.role==='RETURN');
  const source=await commercialSource(tx,lock,{...input,sceneVehicleId:scene.vehicleId,returnVehicleId:ret?.vehicleId,region:s.region,distanceMeters:s.distanceMeters,distanceEvidenceId:s.evidence.id,startAt:s.startAt,endAt:s.endAt,expiresAt:s.expiresAt},q.createdBy,s);
  ensure(source.commercialHash===q.commercialHash,409,'SCENE_SOURCE_CHANGED','现场容量或商业来源已变，请重新报价');
  ensure(sceneSigningScopeSupported(s,lock.order.finalPlanSnapshot.partiesSnapshot),409,'SCENE_PARTY_SCOPE_REQUIRED','该出租方组合尚无可执行的签署流程，请由运营重新安排');
  ensure(new Date(s.expiresAt)>new Date(),409,'SCENE_QUOTE_EXPIRED','报价已过期');
  if(!b.confirmedOutboundQuoteId)ensure(source.capacity.old.length===s.candidates.length&&source.capacity.old.every(h=>h.quoteId===q.id&&h.expiresAt&&h.expiresAt>new Date()&&s.candidates.some((c:any)=>c.role===h.capacityRole&&c.vehicleId===h.vehicleId)),409,'SCENE_HOLD_CHANGED','原报价独占预留已失效');
  await bindCapacity(tx,b,change.id,q.id,null,source.capacity);
  await tx.delayQuote.update({where:{id:q.id},data:{status:'CONFIRMED',confirmedAt:new Date()}});
  await tx.orderChange.update({where:{id:change.id},data:{activeQuoteId:q.id,targetVehicleId:scene.vehicleId,priorTerms:source.priorTerms,priorTermsVersionId:s.priorTermsVersionId,priorTermsHash:s.priorTermsHash,status:'AWAITING_SIGNATURE',revision:{increment:1}}});
  const row=await bump(tx,id,{...(!b.confirmedOutboundQuoteId?{confirmedOutboundQuoteId:q.id,confirmedOutboundQuoteHash:q.commercialHash}:{}),startAt:new Date(s.startAt),endAt:new Date(s.endAt),serviceEndAt:new Date(s.price.serviceEndAt),returnDisposition:s.price.returnDisposition,termsSourceId:s.termsSourceId});
  await (await import('./finance')).ensureScenarioChargeBills(tx,id);
  await audit(tx,scope.customerId,'SCENE_CONFIRMED','luxury-scenarios',id,{quoteId:q.id,commercialHash:q.commercialHash},'CUSTOMER');
  return scenarioDto(tx,row);
 });
}
export async function cancelScenario(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const input=commandInput.parse(raw),{booking:b,change}=await lockBooking(tx,id,scope);
 return archiveCommand(tx,customerActor(scope),'scene:'+id,'CANCEL',input,async()=>{
  requireRevision(b,input.revision);
  ensure(!b.closedAt&&!b.confirmedOutboundQuoteId&&['DRAFT','AWAITING_CONFIRMATION'].includes(change.status),409,'SCENE_CANCEL_UNAVAILABLE','已接受的约定须按履约阶段办理');
  const holds=await tx.vehicleHold.findMany({where:{kind:'LUXURY_SCENE',scenarioId:id,changeId:change.id,status:'HELD'},orderBy:{vehicleId:'asc'}});
  for(const hold of holds){await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${hold.vehicleId} FOR UPDATE`;await releaseSceneHold(tx,hold);}
  await tx.delayQuote.updateMany({where:{changeId:change.id,status:'PUBLISHED'},data:{status:'REJECTED'}});
  await tx.orderChange.update({where:{id:change.id},data:{activeQuoteId:null,status:'CANCELLED',revision:{increment:1}}});
  await audit(tx,scope.customerId,'SCENE_CANCELLED','luxury-scenarios',id,{},'CUSTOMER');
  return scenarioDto(tx,await bump(tx,id,{closedAt:new Date()}));
 });
}
export async function expireScenarioQuote(tx:any,actor:StaffActor,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const input=expireInput.parse(raw),{booking:b,change}=await lockBooking(tx,id);
 return archiveCommand(tx,actor,'scene:'+id,'EXPIRE',input,async()=>{
  requireRevision(b,input.revision);
  const q=await tx.delayQuote.findFirst({where:{id:input.quoteId,changeId:change.id,status:'PUBLISHED'}});
  ensure(q&&new Date(q.snapshot.expiresAt)<=new Date(),409,'SCENE_QUOTE_NOT_EXPIRED','仅可释放未确认且已过期的报价');
  const holds=await tx.vehicleHold.findMany({where:{kind:'LUXURY_SCENE',scenarioId:id,changeId:change.id,quoteId:q.id,status:'HELD'},orderBy:{vehicleId:'asc'}});
  for(const hold of holds){await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${hold.vehicleId} FOR UPDATE`;await releaseSceneHold(tx,hold);}
  await tx.delayQuote.update({where:{id:q.id},data:{status:'REJECTED'}});
  if(!b.confirmedOutboundQuoteId)await tx.orderChange.update({where:{id:change.id},data:{activeQuoteId:null,status:'DRAFT',revision:{increment:1}}});
  await audit(tx,actor.id,'SCENE_QUOTE_EXPIRED','luxury-scenarios',id,{quoteId:q.id});
  return scenarioDto(tx,await bump(tx,id));
 });
}
