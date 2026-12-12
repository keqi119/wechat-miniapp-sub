import {scenarioFinalReturnFacts} from './early-return-source';
import {releaseUnstartedReturn} from './release-unstarted-return';
import {sceneUsageScope} from './service-source';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireOrderScope} from '../business-scope/repository';
import {requireBusinessKind} from '../business-scope/policy';
import type {CustomerBusinessScope} from '../business-scope/types';
import {archiveCommand} from '../offline-documents/command';
import {currentPhysicalReceipt} from '../offline-documents/vehicle-receipt';
import {archiveOnlineCompletion,requireOnlineConfirmation} from '../operations/online-handover';
import {lockOrder} from '../order-changes/context';
import {lockAccount} from '../usage/rules';
import {openSegments} from '../vehicle-changes/assignments';
import {requireSwapFieldCompletion} from '../vehicle-changes/offline-physical-source';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {refreshSegmentPeriods} from '../vehicle-changes/segments';
import {requireScenarioAgreement} from './contracts';
import {scenarioAppliedTerms} from './chain';
import {guardScenarioHandover,naturalExpiry} from './fulfillment-guard';
import {readScenarioLegFunding} from './finance';
import {confirmInput} from './types';
import {requireScenarioLegSource} from './source';
import {scenarioDto} from './views';


async function createReturn(tx:any,outId:string,actorId:string){
 const src=await requireScenarioLegSource(tx,outId),{booking,order,change,q,s}=src;
 if(['END_SUBSCRIPTION','END_SEGMENT'].includes(booking.returnDisposition)||await naturalExpiry(tx,booking.id))return;
 ensure(change.leg==='OUTBOUND'&&change.status==='APPLIED'&&booking.returnDisposition==='RESTORE_MAINCAR',409,'SCENE_OUTBOUND_REQUIRED');
 const proof=await requireScenarioAgreement(tx,src),chain=await requireElectronicSwapChain(tx,order);
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:order.currentAssignmentId,changeId:outId,status:'ACTIVE',orderId:order.id,customerId:order.customerId}});
 const terms=await tx.orderTermsVersion.findFirst({where:{id:chain.termsVersionId,quoteId:q.id,orderId:order.id}});
 ensure(assignment?.deliveryHandoverId===change.deliveryHandoverId&&terms&&hash(terms.snapshot)===chain.termsHash,409,'SCENE_OUTBOUND_REQUIRED');
 const target=s.candidates.find((c:any)=>c.role==='RETURN');
 const hold=await tx.vehicleHold.findFirst({where:{kind:'LUXURY_SCENE',scenarioId:booking.id,capacityRole:'RETURN',orderId:order.id,changeId:change.id,quoteId:q.id,status:'HELD',expiresAt:null}});
 ensure(target&&hold?.vehicleId===target.vehicleId,409,'SCENE_RETURN_CAPACITY_REQUIRED');
 const snapshot={...s,leg:'RETURN',agreementMode:'INHERITED_OUTBOUND',originalAssignmentId:assignment.id,originalArchiveVersionId:change.originalArchiveVersionId,priorTermsVersionId:terms.id,priorTermsHash:chain.termsHash,outboundQuoteId:q.id,outboundQuoteHash:q.commercialHash,agreementProof:{contractId:proof.contractId,archiveVersionId:proof.archiveVersionId,scopeHash:proof.scopeHash},targetVehicleId:target.vehicleId,targetLessorSnapshot:target.lessorSnapshot,oldVehicleIdentification:s.targetVehicleIdentification,targetVehicleIdentification:target.vehicleIdentification};
 const ret=await tx.orderChange.create({data:{kind:'LUXURY_SCENE',scenarioId:booking.id,leg:'RETURN',orderId:order.id,customerId:order.customerId,originalAssignmentId:assignment.id,priorTermsVersionId:terms.id,priorTerms:terms.snapshot,priorTermsHash:chain.termsHash,originalContractId:change.originalContractId,originalArchiveVersionId:change.originalArchiveVersionId,targetVehicleId:target.vehicleId,status:'AWAITING_CONFIRMATION',reason:booking.reason,createdBy:actorId,idempotencyKey:'scene-return:'+booking.id,requestHash:canonicalHash(snapshot)}});
 const quote=await tx.delayQuote.create({data:{changeId:ret.id,revision:1,status:'PUBLISHED',commercialHash:canonicalHash(snapshot),snapshot,fundsSnapshot:{schema:'LUXURY_SCENE_V1',outboundQuoteId:q.id,outboundQuoteHash:q.commercialHash},createdBy:actorId}});
 await tx.orderChange.update({where:{id:ret.id},data:{activeQuoteId:quote.id}});
 // Preserve the original confirmed hold as history. Transfer this VIN under its row lock.
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${target.vehicleId} FOR UPDATE`;
 const released=await tx.vehicleHold.updateMany({where:{id:hold.id,status:'HELD'},data:{status:'RELEASED',releasedAt:new Date()}});
 ensure(released.count===1,409,'SCENE_RETURN_CAPACITY_REQUIRED');
 const replacement=await tx.vehicleHold.create({data:{kind:'LUXURY_SCENE',scenarioId:booking.id,capacityRole:'RETURN',orderId:order.id,changeId:ret.id,quoteId:quote.id,vehicleId:target.vehicleId,expiresAt:null}});
 const moved=await tx.vehicle.updateMany({where:{id:target.vehicleId,holdId:hold.id},data:{holdId:replacement.id,revision:{increment:1}}});
 ensure(moved.count===1,409,'SCENE_RETURN_CAPACITY_REQUIRED');
}
export async function confirmScenarioReturn(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 const input=confirmInput.parse(raw),booking=await tx.luxuryScenarioBooking.findFirst({where:{id,customerId:scope.customerId}});
 ensure(booking,404,'NOT_FOUND');await lockOrder(tx,booking.orderId);await requireOrderScope(tx,scope,booking.orderId);
 return archiveCommand(tx,{id:scope.customerId,role:'CUSTOMER'},'scene:'+id,'CONFIRM_RETURN',input,async()=>{
  const current=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id}});
  ensure(current.revision===input.revision&&!current.closedAt&&!await naturalExpiry(tx,id),409,'REVISION_CONFLICT');
  await(await import('./amendment-service')).noPendingAmendment(tx,id);
  const change=await tx.orderChange.findFirst({where:{scenarioId:id,leg:'RETURN',kind:'LUXURY_SCENE'}});
  ensure(change?.status==='AWAITING_CONFIRMATION'&&change.activeQuoteId===input.quoteId,409,'SCENE_RETURN_QUOTE_CHANGED');
  const src=await requireScenarioLegSource(tx,change.id),{q,s}=src;
  ensure(q.status==='PUBLISHED'&&q.commercialHash===input.commercialHash&&src.order.currentAssignmentId===src.assignment.id&&src.order.effectiveTermsVersionId===change.priorTermsVersionId,409,'SCENE_RETURN_QUOTE_CHANGED');
  await requireElectronicSwapChain(tx,src.order);
  const inherited=s.agreementMode==='INHERITED_OUTBOUND',p=inherited?await requireScenarioAgreement(tx,await requireScenarioLegSource(tx,src.outbound.changeId)):null;
  await tx.delayQuote.update({where:{id:q.id},data:{status:'CONFIRMED',confirmedAt:new Date(),approvedArchiveVersionId:p?.archiveVersionId??null}});
  if(inherited)await requireScenarioAgreement(tx,await requireScenarioLegSource(tx,change.id));
  await tx.orderChange.update({where:{id:change.id},data:{status:inherited?'AWAITING_FINANCE':'AWAITING_SIGNATURE',revision:{increment:1}}});
  await audit(tx,scope.customerId,'SCENE_RETURN_CONFIRMED','luxury-scenarios',id,{quoteId:q.id,commercialHash:q.commercialHash},'CUSTOMER');
  return scenarioDto(tx,await tx.luxuryScenarioBooking.update({where:{id},data:{revision:{increment:1}}}));
 });
}
export async function applyScenarioHandover(tx:any,actor:{id:string},handoverId:string):Promise<void>{
 const ref=await tx.handover.findUniqueOrThrow({where:{id:handoverId}});
 await lockOrder(tx,ref.orderId);
 const h=await tx.handover.findUniqueOrThrow({where:{id:handoverId}});
 ensure(h.executionMode==='ELECTRONIC'&&h.type==='SWAP_DELIVERY'&&h.confirmationMode==='ONLINE_RECORD',409,'SCENE_DELIVERY_REQUIRED');
 if(h.status==='COMPLETED'){await requireElectronicSwapChain(tx,await tx.order.findUniqueOrThrow({where:{id:h.orderId}}));return;}
 ensure(h.status==='CUSTOMER_CONFIRMED',409,'HANDOVER_NOT_READY');
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${h.vehicleId} FOR UPDATE`;
 const src=await guardScenarioHandover(tx,h),{change,order,q,proof,hold,booking}=src;
 await requireOnlineConfirmation(tx,h);
 const money=await readScenarioLegFunding(tx,change.id);
 ensure(money.ready&&!money.blockers.length,409,money.blockers[0]?.code??'SCENE_FINANCE_SOURCE_REQUIRED',money.blockers[0]?.message);
 const task=await requireSwapFieldCompletion(tx,h,change,q);
 await lockAccount(tx,order.id);
 const assignment=await tx.vehicleAssignment.create({data:{orderId:order.id,customerId:order.customerId,vehicleId:h.vehicleId,changeId:change.id,deliveryHandoverId:h.id,startAt:h.actualAt,startReadingKm:h.readingKm}});
 await openSegments(tx,assignment,false,sceneUsageScope(src));
 const max=await tx.orderTermsVersion.aggregate({where:{orderId:order.id},_max:{version:true}});
 const terms=await tx.orderTermsVersion.create({data:{orderId:order.id,quoteId:q.id,version:(max._max.version??0)+1,snapshot:scenarioAppliedTerms(src,proof),hash:q.commercialHash,effectiveAt:h.actualAt,offlineArchiveVersionId:proof.archiveVersionId}});
 const taken=await tx.vehicleHold.updateMany({where:{id:hold.id,status:'HELD'},data:{status:'CONSUMED',releasedAt:new Date()}});
 ensure(taken.count===1,409,'SCENE_HOLD_CHANGED');
 const claimed=await tx.vehicle.updateMany({where:{id:h.vehicleId,holdId:hold.id,reservedOrderId:null},data:{holdId:null,status:'IN_USE',reservedOrderId:order.id,mileageKm:h.readingKm,revision:{increment:1}}});
 ensure(claimed.count===1,409,'SCENE_TARGET_CHANGED');
 await tx.order.update({where:{id:order.id},data:{vehicleId:h.vehicleId,currentAssignmentId:assignment.id,effectiveTermsVersionId:terms.id,confirmedMileageKm:h.readingKm,revision:{increment:1}}});
 await tx.orderChange.update({where:{id:change.id},data:{status:'APPLIED',actualCompletedAt:h.actualAt,appliedAt:new Date(),revision:{increment:1}}});
 const completedAt=new Date();await archiveOnlineCompletion(tx,h,actor.id,completedAt);
 await tx.handover.update({where:{id:h.id},data:{status:'COMPLETED',completedAt,assignmentId:assignment.id,...(src.s.serviceScope==='SEGMENT'?{luxurySegmentId:booking.termsSourceId}:{})}});
 if(task){const updated=await tx.fieldHandoverTask.updateMany({where:{id:task.id,version:task.version,status:'ASSIGNED',currentHandoverId:h.id},data:{status:'COMPLETED',vehicleAssignmentId:assignment.id,version:{increment:1},updatedBy:actor.id}});ensure(updated.count===1,409,'FIELD_SWAP_SOURCE_CHANGED');}
 if(change.leg==='OUTBOUND')await createReturn(tx,change.id,actor.id);
 else await requireElectronicSwapChain(tx,await tx.order.findUniqueOrThrow({where:{id:order.id}}));
 await tx.luxuryScenarioBooking.update({where:{id:booking.id},data:{revision:{increment:1},...(change.leg==='RETURN'?{closedAt:completedAt}:{})}});
 await refreshSegmentPeriods(tx,order.id,sceneUsageScope(src));
 await audit(tx,actor.id,'SCENE_LEG_DELIVERED','luxury-scenarios',booking.id,{changeId:change.id,quoteId:q.id,termsVersionId:terms.id,assignmentId:assignment.id,handoverId:h.id,archiveVersionId:proof.archiveVersionId,coverageEvidence:src.coverageEvidence});
}
export async function recordScenarioFinalReturn(tx:any,handoverId:string){
 const h=await tx.handover.findUniqueOrThrow({where:{id:handoverId}});
 if(!h.assignmentId||h.type!=='RETURN')return;
 const a=await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId}});
 if(!a?.changeId)return;
 const c=await tx.orderChange.findUnique({where:{id:a.changeId}});
 if(c?.kind!=='LUXURY_SCENE'||c.leg!=='OUTBOUND')return;
 const src=await requireScenarioLegSource(tx,c.id),{booking,order}=src;
 const remedy=await(await import('./amendment-proof')).effectiveSceneRemedy(tx,booking);
 const termination=await(await import('./termination-exit')).verifiedScenarioTermination(tx,booking);
 if(!isSegmentedMainCar(order)&&!['END_SUBSCRIPTION','END_SEGMENT'].includes(remedy?.effectiveReturnDisposition??booking.returnDisposition)&&!await naturalExpiry(tx,booking.id)&&!termination)return;
 await requireElectronicSwapChain(tx,order);
 await requireOnlineConfirmation(tx,h);
 const receipt=await currentPhysicalReceipt(tx,h.orderId),segmented=isSegmentedMainCar(order),settlement=segmented?await tx.luxuryServiceSegment.findFirst({where:{id:booking.termsSourceId,orderId:order.id,customerId:order.customerId,status:'RETURNED',returnHandoverId:h.id}}):await tx.returnSettlement.findUnique({where:{orderId:h.orderId}});
 if(segmented)ensure(h.luxurySegmentId===booking.termsSourceId&&settlement&&+settlement.actualReturnAt===+h.actualAt,409,'SCENE_FINAL_RETURN_REQUIRED');
 ensure(c.status==='APPLIED'&&h.orderId===booking.orderId&&h.customerId===booking.customerId&&h.status==='COMPLETED'&&!h.changeId&&h.vehicleId===a.vehicleId&&a.deliveryHandoverId===c.deliveryHandoverId&&a.returnHandoverId===h.id&&a.status==='CLOSED'&&receipt?.factHash&&receipt.handoverId===h.id&&receipt.assignmentId===a.id&&receipt.vehicleId===a.vehicleId&&receipt.receivedAt.getTime()===a.endAt.getTime()&&receipt.readingKm===a.endReadingKm&&settlement?.customerId===booking.customerId&&(!booking.finalHandoverId||booking.finalHandoverId===h.id),409,'SCENE_FINAL_RETURN_REQUIRED');
 if(!booking.finalHandoverId){
  if(segmented){
   const disposition=remedy?.effectiveReturnDisposition??booking.returnDisposition;
   const ret=await tx.orderChange.findFirst({where:{scenarioId:booking.id,leg:'RETURN',kind:'LUXURY_SCENE'}});
   if(ret&&ret.status!=='CANCELLED'||await tx.vehicleHold.count({where:{scenarioId:booking.id,capacityRole:'RETURN',kind:'LUXURY_SCENE',status:'HELD'}}))await releaseUnstartedReturn(tx,{order,booking},'actual-return',{out:c,quote:src.q,s:src.s},disposition);
   const source=scenarioFinalReturnFacts(src,settlement,a,h,receipt),sourceHash=canonicalHash(source);
   await audit(tx,'actual-return','SCENE_SEGMENT_FINAL_RETURN','luxury-scenarios',booking.id,{source,sourceHash},'SYSTEM');
   const early=booking.reason==='CUSTOMER_SCENE'&&+h.actualAt<Date.parse(src.s.endAt),responsibility=await tx.luxuryFulfillmentCase.count({where:{bookingId:booking.id,facts:{some:{kind:'RESPONSIBILITY'}}}});
   if(early||responsibility)await tx.luxuryServiceSegment.update({where:{id:booking.termsSourceId},data:{responsibilitySettlementRequired:true,revision:{increment:1}}});
  }
  await tx.luxuryScenarioBooking.update({where:{id:booking.id},data:{finalHandoverId:h.id,closedAt:h.completedAt,revision:{increment:1}}});
 }
}
