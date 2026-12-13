import {HttpException} from '@nestjs/common';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit,hash} from '../common/data';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {requireBusinessKind} from '../business-scope/policy';
import {requireOrderScope} from '../business-scope/repository';
import type {CustomerBusinessScope} from '../business-scope/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../order-changes/context';
import {commandInput} from '../luxury-maincar/types';
import {assertMainCarVehicle} from '../luxury-maincar/policy';
import {readSceneTemplate} from './scene-template';
import {sceneOffer} from './source-readiness';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {shanghaiDay} from '../usage/rules';
import {requireScenarioLegSource} from './source';
import {requireScenarioAgreement,verifyScenarioVehicleAuthority} from './contracts';
import {naturalExpiry} from './fulfillment-guard';
import {confirmInput} from './types';
import {extensionCharge,mainCarPromiseChanged,sceneAmendmentKind} from './amendment-policy';
import {requireSceneAmendmentSource} from './amendment-proof';
import {isCurrentLuxuryCommercialPolicy,mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';
import {frozenRestorationCalendar,requireRestorationCalendar} from './scheduling-policy';

const note=z.string().trim().min(2).max(1000),instant=z.iso.datetime({offset:true});
const proposal=z.discriminatedUnion('kind',[
 commandInput.extend({kind:z.literal('RETURN_EXTENSION'),reason:note,returnAt:instant,chargeStartAt:instant.optional()}).strict(),
 commandInput.extend({kind:z.literal('PERMANENT_MAINCAR_CHANGE'),reason:note,offerVersionId:z.string().min(1).max(200)}).strict()
]);
const cancelInput=commandInput.extend({reason:note}).strict();
const openStatus={notIn:['APPLIED','CANCELLED','REJECTED']};
async function bookingContext(tx:any,id:string,scope?:CustomerBusinessScope,lock=true){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const ref=await tx.luxuryScenarioBooking.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
 ensure(ref,404,'NOT_FOUND');
 if(lock){await lockOrder(tx,ref.orderId);await tx.$queryRaw`SELECT id FROM "LuxuryScenarioBooking" WHERE id=${id} FOR UPDATE`;}
 if(scope)await requireOrderScope(tx,scope,ref.orderId);
 return tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id}});
}
export async function noPendingAmendment(tx:any,id:string){
 ensure(!await tx.orderChange.count({where:{scenarioId:id,kind:sceneAmendmentKind,status:openStatus}}),409,'SCENE_AMENDMENT_PENDING','请先完成或撤回正在办理的补充约定');
}
export async function amendmentExecutionSources(tx:any,id:string){
 const b=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id}});
 ensure(!b.closedAt&&!await naturalExpiry(tx,id),409,'SCENE_AMENDMENT_CLOSED');
 const out=await tx.orderChange.findFirst({where:{scenarioId:id,kind:'LUXURY_SCENE',leg:'OUTBOUND',status:'APPLIED'}});
 ensure(out,409,'SCENE_OUTBOUND_REQUIRED');
 const src=await requireScenarioLegSource(tx,out.id),{order}=src;
 const chain=await requireElectronicSwapChain(tx,order),terms=await tx.orderTermsVersion.findUnique({where:{id:chain.termsVersionId??''}});
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:order.currentAssignmentId??'',orderId:order.id,customerId:order.customerId,changeId:out.id,status:'ACTIVE',vehicleId:out.targetVehicleId}});
 ensure(order.status==='ACTIVE'&&assignment?.deliveryHandoverId===out.deliveryHandoverId&&terms&&terms.id===order.effectiveTermsVersionId,409,'SCENE_AMENDMENT_ASSIGNMENT');
 const due=terms.snapshot.sceneAmendment?.bookingId===id?terms.snapshot.sceneAmendment.effectiveReturnAt:+b.endAt;
 ensure(due<+b.serviceEndAt&&Date.now()<+b.serviceEndAt,409,'SCENE_AMENDMENT_CLOSED');
 const ret=await tx.orderChange.findFirst({where:{scenarioId:id,kind:'LUXURY_SCENE',leg:'RETURN'}});
 ensure(ret&&['AWAITING_CONFIRMATION','AWAITING_FINANCE'].includes(ret.status)&&!ret.returnHandoverId&&!ret.deliveryHandoverId&&!await tx.handover.count({where:{changeId:ret.id}}),409,'SCENE_RETURN_ALREADY_STARTED');
 const rq=await tx.delayQuote.findUnique({where:{id:ret.activeQuoteId},include:{contract:true}});
 ensure(rq?.changeId===ret.id&&!rq.contract&&!rq.financePreparedAt&&canonicalHash(rq.snapshot)===rq.commercialHash,409,'SCENE_AMENDMENT_RETURN_CHANGED');
 const tasks=await tx.fieldHandoverTask.findMany({where:{orderId:order.id,changeId:ret.id,status:'ASSIGNED'},include:{_count:{select:{files:true}}}});
 ensure(tasks.every((t:any)=>t.quoteId===rq.id&&!t.currentHandoverId&&t._count.files===0&&!Object.keys(t.draft??{}).length),409,'SCENE_RETURN_ALREADY_STARTED');
 ensure(!await tx.handover.count({where:{orderId:order.id,type:'RETURN',assignmentId:assignment.id,status:{not:'SUPERSEDED'}}}),409,'SCENE_RETURN_ALREADY_STARTED');
 ensure(!await tx.fieldHandoverTask.count({where:{orderId:order.id,type:'RETURN',status:'ASSIGNED',vehicleAssignmentId:assignment.id}}),409,'SCENE_RETURN_ALREADY_STARTED');
 const openMoney=await tx.payment.count({where:{bill:{orderId:order.id},OR:[{status:{in:['CREATING','PENDING']}},{reconciliationRequired:true},{refunds:{some:{status:{in:['PROCESSING','PENDING_APPROVAL']}}}}]}});
 ensure(!openMoney,409,'SCENE_AMENDMENT_FINANCE_PENDING');
 const hold=await tx.vehicleHold.findFirst({where:{scenarioId:id,orderId:order.id,changeId:ret.id,quoteId:rq.id,vehicleId:ret.targetVehicleId,kind:'LUXURY_SCENE',capacityRole:'RETURN',status:'HELD',expiresAt:null}});
 ensure(hold&&(await tx.vehicle.findUnique({where:{id:hold.vehicleId},select:{holdId:true}}))?.holdId===hold.id,409,'SCENE_RETURN_CAPACITY_REQUIRED');
 return {b,src,order,terms,chain,assignment,due,ret,rq,tasks,hold};
}
function dto(c:any,q:any,b:any){
 const s=q.snapshot,p=s.luxuryFulfillmentAmendment;
 const expired=+b.serviceEndAt<=Date.now()||s.extensionCharge&&(s.extensionCharge.toAt<=Date.now()||s.extensionCharge.amountFen>0&&s.extensionCharge.fromAt<=Date.now());
 const blockers=expired&&!['APPLIED','CANCELLED','REJECTED'].includes(c.status)?[{code:'SCENE_AMENDMENT_WINDOW_CHANGED',message:'补充约定的生效时段已过，请联系运营重新核定'}]:[];
 return {id:c.id,bookingId:b.id,revision:b.revision,changeRevision:c.revision,quoteId:q.id,contractId:q.contract?.id??null,commercialHash:q.commercialHash,status:c.status,quoteStatus:q.status,agreementMode:'OWN_SIGNED',kind:p.kind,previousReturnAt:s.previousReturnAt,returnAt:p.returnAt??null,reason:s.reasonNote,charge:s.extensionCharge??null,replacementPromise:s.replacementPromise?{offerVersionId:s.replacementPromise.offerVersionId,models:s.replacementPromise.models,conditionStandard:s.replacementPromise.conditionStandard,specialRestrictions:s.replacementPromise.specialRestrictions,snapshotHash:s.replacementPromise.snapshotHash,...(s.replacementPromise.sceneModelDefinitionIds===undefined?{}:{sceneModelDefinitionIds:s.replacementPromise.sceneModelDefinitionIds,sceneModels:s.replacementPromise.sceneModels})}:null,availableActions:!b.closedAt&&!blockers.length&&c.status==='AWAITING_CONFIRMATION'&&q.status==='PUBLISHED'?['CONFIRM_AMENDMENT']:[],blockers, template:{version:s.template.version,body:s.template.body},effectiveAt:c.actualCompletedAt};
}
export async function listScenarioAmendments(tx:any,id:string,scope?:CustomerBusinessScope,actor?:StaffActor){
 if(!scope)await requireCurrentStaff(tx,actor!,'luxury',false);
 const b=await bookingContext(tx,id,scope,false),rows=await tx.orderChange.findMany({where:{scenarioId:id,kind:sceneAmendmentKind},orderBy:{createdAt:'desc'}});
 return {items:await Promise.all(rows.map(async(c:any)=>{
  const q=await tx.delayQuote.findUniqueOrThrow({where:{id:c.activeQuoteId},include:{contract:{select:{id:true}}}}),view=dto(c,q,b);
  if(view.availableActions.includes('CONFIRM_AMENDMENT')){
   try{await verifyLiveAmendment(tx,await requireSceneAmendmentSource(tx,c.id));}
   catch(e){
    if(!(e instanceof HttpException)||e.getStatus()!==409)throw e;
    const code=(e.getResponse() as any).error.code;
    view.availableActions=[];view.blockers=[{code,message:code==='SCENE_AMENDMENT_FINANCE_PENDING'?'订单有待核清款项，暂不能确认补充约定':'履约来源已变化，请联系运营核对'}];
   }
  }
  return view;
 }))};
}
export async function proposeScenarioAmendment(tx:any,actor:StaffActor,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=proposal.parse(raw),b=await bookingContext(tx,id);
 return archiveCommand(tx,actor,'scene:'+id,'PROPOSE_AMENDMENT',i,async()=>{
  ensure(b.revision===i.revision,409,'REVISION_CONFLICT');await noPendingAmendment(tx,id);
  const {src,order,terms,chain,assignment,due,ret,rq,hold}=await amendmentExecutionSources(tx,id);
  const proof=await requireScenarioAgreement(tx,src),base={schema:'LUXURY_FULFILLMENT_AMENDMENT_V1',orderId:order.id,customerId:order.customerId,bookingId:id,priorQuoteId:src.q.id,priorQuoteHash:src.q.commercialHash};
  let pin,charge=null,replacement=null;
  if(i.kind==='RETURN_EXTENSION'){
   const to=Date.parse(i.returnAt),chargeFrom=i.chargeStartAt?Date.parse(i.chargeStartAt):due;
   ensure(to>Date.now(),409,'SCENE_EXTENSION_WINDOW');
   charge=extensionCharge(b,due,to,src.s.price.dailyUpgradeFen,chargeFrom);
   if(b.reason==='CUSTOMER_SCENE'){
    await frozenRestorationCalendar(tx,b.mainCarSnapshotJson,src.s);
    requireRestorationCalendar(b.mainCarSnapshotJson,src.s.scheduling,to,+b.serviceEndAt);
   }
   ensure(!charge.amountFen||chargeFrom>Date.now(),409,'SCENE_EXTENSION_CHARGE_WINDOW');
   pin={...base,kind:i.kind,previousReturnAt:due,returnAt:to,dailyUpgradeFen:charge.dailyUpgradeFen};
  }else{
   replacement=await sceneOffer(tx,i.offerVersionId);
   const old=b.mainCarSnapshotJson,v=await tx.vehicle.findUniqueOrThrow({where:{id:assignment.vehicleId},include:{modelDefinition:true,conditionAssessment:true}});
   ensure(isCurrentLuxuryCommercialPolicy(old)===isCurrentLuxuryCommercialPolicy(replacement)&&mainCarScenePricingRule(old)===mainCarScenePricingRule(replacement),409,'SCENE_REPLACEMENT_PROMISE_CHANGED','更换主驾须保留原合同商务及场景计价规则版本');
   assertMainCarVehicle(replacement,v);
   ensure(replacement.snapshotHash!==old.snapshotHash&&mainCarPromiseChanged(old,replacement)&&replacement.monthlyFeeAmount===terms.snapshot.monthlyFeeAmount&&replacement.depositAmount===terms.snapshot.depositAmount&&replacement.excessMileagePriceAmount===old.excessMileagePriceAmount&&replacement.schema===old.schema&&replacement.months===old.months&&replacement.mileagePolicy.monthlyAllowanceKm===old.mileagePolicy.monthlyAllowanceKm&&replacement.mileagePolicy.quarterAllowanceKm===old.mileagePolicy.quarterAllowanceKm,409,'SCENE_REPLACEMENT_PROMISE_CHANGED');
   pin={...base,kind:i.kind,newMainCarSnapshotHash:replacement.snapshotHash};
  }
  const through=pin.kind==='RETURN_EXTENSION'?pin.returnAt:+b.serviceEndAt;
  const candidates=src.s.candidates.map((c:any)=>c.role==='OUTBOUND'?{...c,lessorSnapshot:{...c.lessorSnapshot,
   ...(c.lessorSnapshot.authorityPeriod?{authorityPeriod:{...c.lessorSnapshot.authorityPeriod,endsAt:new Date(through).toISOString()}}:{}),
   leaseRange:{...c.lessorSnapshot.leaseRange,endDate:shanghaiDay(new Date(through-1))}}}:c);
  for(const candidate of candidates)await verifyScenarioVehicleAuthority(tx,candidate,candidate.lessorSnapshot.leaseRange.startDate);
  const snapshot={...src.s,schema:'LUXURY_SCENE_AMENDMENT_V1',leg:null,agreementMode:'OWN_SIGNED',originalAssignmentId:assignment.id,priorTermsVersionId:terms.id,priorTermsHash:chain.termsHash,outboundChangeId:src.change.id,outboundContractId:proof.contractId,outboundArchiveVersionId:proof.archiveVersionId,targetLessorSnapshot:candidates.find((c:any)=>c.role==='OUTBOUND').lessorSnapshot,previousReturnAt:due,returnChangeId:ret.id,returnQuoteId:rq.id,returnQuoteHash:rq.commercialHash,returnHoldId:hold.id,luxuryFulfillmentAmendment:pin,extensionCharge:charge,replacementPromise:replacement,candidates,template:await readSceneTemplate(tx,src.order),reasonNote:i.reason};
  const commercialHash=canonicalHash(snapshot);
  const c=await tx.orderChange.create({data:{kind:sceneAmendmentKind,scenarioId:id,orderId:order.id,customerId:order.customerId,originalContractId:src.change.originalContractId,originalArchiveVersionId:src.change.originalArchiveVersionId,originalAssignmentId:assignment.id,priorTermsVersionId:terms.id,priorTerms:terms.snapshot,priorTermsHash:hash(terms.snapshot),reason:i.reason,idempotencyKey:'amend:'+i.idempotencyKey,requestHash:hash(i),createdBy:actor.id,status:'AWAITING_CONFIRMATION'}});
  const q=await tx.delayQuote.create({data:{changeId:c.id,revision:1,status:'PUBLISHED',commercialHash,snapshot,fundsSnapshot:{extensionCharge:charge},createdBy:actor.id}});
  await tx.orderChange.update({where:{id:c.id},data:{activeQuoteId:q.id}});
  await audit(tx,actor.id,'SCENE_AMENDMENT_PROPOSED','luxury-scenarios',id,{quoteId:q.id,commercialHash});
  return dto(c,q,await tx.luxuryScenarioBooking.update({where:{id},data:{revision:{increment:1}}}));
 });
}
export async function confirmSceneAmendment(tx:any,scope:CustomerBusinessScope,id:string,changeId:string,raw:unknown){
 const i=confirmInput.parse(raw),b=await bookingContext(tx,id,scope);
 return archiveCommand(tx,{id:scope.customerId,role:'CUSTOMER'},'scene:'+id,'CONFIRM_AMENDMENT:'+changeId,i,async()=>{
  ensure(b.revision===i.revision,409,'REVISION_CONFLICT');
  const src=await requireSceneAmendmentSource(tx,changeId);
  ensure(src.booking.id===id&&src.order.customerId===scope.customerId&&src.change.status==='AWAITING_CONFIRMATION'&&src.q.id===i.quoteId&&src.q.commercialHash===i.commercialHash&&src.q.status==='PUBLISHED',409,'SCENE_AMENDMENT_SOURCE');
  await verifyLiveAmendment(tx,src);
  const q=await tx.delayQuote.update({where:{id:src.q.id},data:{confirmedAt:new Date(),status:'CONFIRMED'}});
  const c=await tx.orderChange.update({where:{id:changeId},data:{status:'AWAITING_SIGNATURE',revision:{increment:1}}});
  await audit(tx,scope.customerId,'SCENE_AMENDMENT_CONFIRMED','luxury-scenarios',id,{changeId,quoteId:q.id},'CUSTOMER');
  return dto(c,q,await tx.luxuryScenarioBooking.update({where:{id},data:{revision:{increment:1}}}));
 });
}
export async function verifyLiveAmendment(tx:any,src:Awaited<ReturnType<typeof requireSceneAmendmentSource>>,checkWindow=true){
 const ctx=await amendmentExecutionSources(tx,src.booking.id),s=src.s;
 ensure(ctx.assignment.id===s.originalAssignmentId&&ctx.terms.id===s.priorTermsVersionId&&ctx.ret.id===s.returnChangeId&&ctx.rq.id===s.returnQuoteId&&ctx.rq.commercialHash===s.returnQuoteHash&&ctx.hold.id===s.returnHoldId&&ctx.due===s.previousReturnAt,409,'SCENE_AMENDMENT_SOURCE');
 if(s.extensionCharge){
  ensure(!await tx.luxuryScenarioBooking.count({where:{orderId:ctx.order.id,id:{not:src.booking.id},confirmedOutboundQuoteId:{not:null},closedAt:null,startAt:{lt:new Date(s.extensionCharge.toAt)},endAt:{gt:new Date(ctx.due)}}}),409,'SCENE_EXTENSION_CONFLICT');
 }
 for(const candidate of s.candidates)await verifyScenarioVehicleAuthority(tx,candidate,candidate.lessorSnapshot.leaseRange.startDate);
 if(s.extensionCharge&&checkWindow)ensure(s.extensionCharge.toAt>Date.now()&&(!s.extensionCharge.amountFen||s.extensionCharge.fromAt>=Date.now()),409,'SCENE_EXTENSION_CHARGE_WINDOW');
 if(s.replacementPromise){
  const offer=await sceneOffer(tx,s.replacementPromise.offerVersionId);
  ensure(offer.snapshotHash===s.replacementPromise.snapshotHash,409,'SCENE_REPLACEMENT_PROMISE_CHANGED');
  assertMainCarVehicle(offer,await tx.vehicle.findUniqueOrThrow({where:{id:ctx.assignment.vehicleId},include:{modelDefinition:true,conditionAssessment:true}}));
 }
 return ctx;
}
export async function cancelScenarioAmendment(tx:any,actor:StaffActor,id:string,changeId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=cancelInput.parse(raw),b=await bookingContext(tx,id);
 return archiveCommand(tx,actor,'scene:'+id,'CANCEL_AMENDMENT:'+changeId,i,async()=>{
  ensure(b.revision===i.revision,409,'REVISION_CONFLICT');
  const src=await requireSceneAmendmentSource(tx,changeId);
  const task=src.q.contract?.electronicTask,stopped=task?.withdrawnAt&&!task.legalCompletedAt&&!task.stoppedEvidenceId&&['PROVIDER_CLOSED','STOPPED_LOCAL_ONLY'].includes(task.stopStatus);
  ensure(src.booking.id===id&&['AWAITING_CONFIRMATION','AWAITING_SIGNATURE'].includes(src.change.status)&&(!src.q.contract||stopped),409,'SCENE_AMENDMENT_SIGNATURE_PENDING','已准备的文书须先核清外部签署状态');
  const c=await tx.orderChange.update({where:{id:changeId},data:{status:'CANCELLED',revision:{increment:1}}});
  await audit(tx,actor.id,'SCENE_AMENDMENT_CANCELLED','luxury-scenarios',id,{changeId,reason:i.reason});
  return dto(c,src.q,await tx.luxuryScenarioBooking.update({where:{id},data:{revision:{increment:1}}}));
 });
}
