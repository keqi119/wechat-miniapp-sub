import {requireReturnConfirmationOrRecovery} from './recovery';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {lockOrder} from '../order-changes/context';
import {completeSegmentUsageReturn} from '../usage/segmented';
import {swapReceiptMeteringSource,currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import {readSceneServiceSource,sceneServiceEndAt} from '../luxury-scenarios/service-source';
import {isMonthlyMainCar} from './monthly-policy';
import {settleMonthlyRentAtReturn} from './monthly-rent';
import {requireScenarioLegSource} from '../luxury-scenarios/source';
import {requireOnlineConfirmation,requireOnlineEvidence} from '../operations/online-handover';
import {currentPhysicalReceipt,requireReceiptMatchesHandover} from '../offline-documents/vehicle-receipt';

/** Annual closure reuses the actual accepted receipt; a SWAP_RETURN need not invent customer confirmation. */
export async function readCompletedSegmentCustody(tx:any,order:any,segment:any){
 const source=await readSceneServiceSource(tx,order,segment.id),h=await tx.handover.findUnique({where:{id:segment.returnHandoverId??''}});
 ensure(source.stage.status==='RETURNED'&&h?.orderId===order.id&&h.customerId===order.customerId&&h.luxurySegmentId===segment.id&&segment.actualReturnAt,409,'SUBSCRIPTION_RETURN_SOURCE');
 const a=await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId??''}});
 ensure(a?.orderId===order.id&&a.customerId===order.customerId&&a.vehicleId===h.vehicleId&&a.status==='CLOSED'&&a.returnHandoverId===h.id&&+a.endAt===+segment.actualReturnAt,409,'SUBSCRIPTION_RETURN_SOURCE');
 if(h.type==='RETURN'){
  ensure(!h.changeId&&h.status==='COMPLETED'&&+h.actualAt===+segment.actualReturnAt&&h.readingKm===a.endReadingKm,409,'SUBSCRIPTION_RETURN_SOURCE');await requireReturnConfirmationOrRecovery(tx,h);
  const receipt=await currentPhysicalReceipt(tx,order.id,segment.id),latest=await tx.vehicleReceiptEvent.findFirst({where:{handoverId:h.id},orderBy:{revision:'desc'}});
  ensure(receipt?.id===latest?.id&&receipt?.handoverId===h.id&&receipt.assignmentId===a.id&&receipt.vehicleId===h.vehicleId,409,'SUBSCRIPTION_RETURN_SOURCE');requireReceiptMatchesHandover(receipt,h);
  return {handoverId:h.id,receivedAt:receipt.receivedAt,readingKm:receipt.readingKm,receiptId:receipt.id,receiptHash:receipt.factHash};
 }
 ensure(h.type==='SWAP_RETURN'&&h.changeId,409,'SUBSCRIPTION_RETURN_SOURCE');await requireOnlineEvidence(tx,h);
 const src=await requireScenarioLegSource(tx,h.changeId);ensure(src.booking.termsSourceId===segment.id,409,'SUBSCRIPTION_RETURN_SOURCE');
 const entry=await tx.auditLog.findFirst({where:{resourceType:'orders',resourceId:order.id,action:'LUXURY_SEGMENT_SCENE_RETURNED',data:{path:['segmentId'],equals:segment.id}},orderBy:{createdAt:'asc'}}),pin=entry?.data?.receipt;
 const [receipt,latest]=await Promise.all([currentSwapReceipt(tx,h.changeId,true),currentSwapReceipt(tx,h.changeId)]);
 ensure(pin&&pin.handoverId===h.id&&pin.assignmentId===a.id&&pin.eventId===receipt?.id&&receipt?.id===latest?.id&&pin.factHash===receipt.factHash&&pin.revision===receipt.revision&&receipt.assignmentId===a.id&&receipt.handoverId===h.id&&receipt.vehicleId===a.vehicleId&&+receipt.receivedAt===+segment.actualReturnAt&&receipt.readingKm===a.endReadingKm,409,'SUBSCRIPTION_RETURN_SOURCE');
 const proof=await swapReceiptMeteringSource(tx,{assignment:a,vehicleId:a.vehicleId,endHandoverId:h.id,endAt:a.endAt,endReadingKm:a.endReadingKm});ensure(proof&&proof.receipt.eventId===receipt.id&&proof.receipt.factHash===receipt.factHash,409,'SUBSCRIPTION_RETURN_SOURCE');
 return {handoverId:h.id,receivedAt:receipt.receivedAt,readingKm:receipt.readingKm,receiptId:receipt.id,receiptHash:receipt.factHash};
}

/** An already received scene vehicle closes only its annual service segment. */
export async function completeSceneSegmentReturn(tx:any,order:any,booking:any,h:any,pin:any,actorId:string,reason:'NORMAL_SEGMENT_END'|'PROVIDER_FAULT'|'LEGAL_TERMINATION'){
 await lockOrder(tx,order.id);
 const current=await tx.order.findUniqueOrThrow({where:{id:order.id}}),source=await readSceneServiceSource(tx,current,booking.termsSourceId),segment=source.stage;
 ensure(source.serviceScope==='SEGMENT'&&booking.orderId===current.id&&booking.customerId===current.customerId&&!current.currentAssignmentId&&h.type==='SWAP_RETURN'&&h.orderId===current.id&&h.customerId===current.customerId&&h.id===pin.handoverId&&h.assignmentId===pin.assignmentId,409,'SCENE_TERMINAL_CUSTODY');
 const [a,event,latest]=await Promise.all([tx.vehicleAssignment.findUnique({where:{id:h.assignmentId}}),currentSwapReceipt(tx,h.changeId,true),currentSwapReceipt(tx,h.changeId)]);
 ensure(a?.orderId===current.id&&a.customerId===current.customerId&&a.status==='CLOSED'&&a.returnHandoverId===h.id&&a.vehicleId===h.vehicleId&&event?.id===pin.eventId&&latest?.id===event.id&&event.factHash===pin.factHash&&event.revision===pin.revision&&event.assignmentId===a.id&&event.handoverId===h.id&&+event.receivedAt===+a.endAt&&event.readingKm===a.endReadingKm&&event.receivedAt>=segment.actualDeliveryAt,409,'SCENE_TERMINAL_CUSTODY');
 const proof=await swapReceiptMeteringSource(tx,{assignment:a,vehicleId:a.vehicleId,endHandoverId:h.id,endAt:a.endAt,endReadingKm:a.endReadingKm});
 ensure(proof?.receipt.eventId===event.id,409,'SCENE_TERMINAL_CUSTODY');
 if(segment.status==='RETURNED'){
  ensure(segment.returnHandoverId===h.id&&+segment.actualReturnAt===+event.receivedAt,409,'SEGMENT_RETURN_SOURCE');return segment;
 }
 ensure(segment.status==='ACTIVE'&&(reason!=='NORMAL_SEGMENT_END'||+event.receivedAt>=sceneServiceEndAt(source.snapshot)),409,'SEGMENT_RETURN_REASON');
 if(isMonthlyMainCar(current))await settleMonthlyRentAtReturn(tx,current,source.subscription,segment,event.receivedAt);
 const facts={...h,luxurySegmentId:segment.id,actualAt:event.receivedAt,readingKm:event.readingKm,segmentReturnReason:reason};
 const returned=await completeSegmentUsageReturn(tx,current,segment,facts,pin);
 await tx.handover.update({where:{id:h.id},data:{luxurySegmentId:segment.id,segmentReturnReason:reason}});
 const responsibility=await tx.luxuryFulfillmentCase.count({where:{bookingId:booking.id,facts:{some:{kind:'RESPONSIBILITY'}}}});
 await tx.luxuryServiceSegment.update({where:{id:segment.id},data:{status:'RETURNED',actualReturnAt:event.receivedAt,returnHandoverId:h.id,chargedMonths:returned.chargedMonths,responsibilitySettlementRequired:reason!=='NORMAL_SEGMENT_END'||responsibility>0,revision:{increment:1}}});
 await tx.order.update({where:{id:current.id},data:{status:'ACTIVE',currentAssignmentId:null,confirmedMileageKm:event.readingKm,revision:{increment:1}}});
 await tx.luxurySubscription.update({where:{id:source.subscription.id},data:{status:'PAUSED',revision:{increment:1}}});
 await audit(tx,actorId,'LUXURY_SEGMENT_SCENE_RETURNED','orders',current.id,{segmentId:segment.id,receipt:pin,reason,chargedMonths:returned.chargedMonths,annualQualificationRetained:true});return segment;
}
