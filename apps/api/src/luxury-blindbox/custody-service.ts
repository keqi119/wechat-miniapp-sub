import type {Prisma} from '@prisma/client';
import {releaseCustodyOffer} from './designation-offer-release';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {lockOrder} from '../offline-documents/readiness';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {periods,shanghaiDay} from '../usage/rules';
import {currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import {assertActualDelivery,assertPriorCustody,custodyClock} from './custody-facts';
import {flexRule,drawUseEnd} from './flex-policy';
import {isDrawRule} from './draw-release';
import {requireSignedDraw} from './r4-contract';
import {blindBoxKind} from './reservations';

type Tx=Prisma.TransactionClient;
export function hasR4CustodyTerms(order:{businessKind?:string|null;finalPlanSnapshot:unknown}){
 const plan=order.finalPlanSnapshot as {blindBoxPackageSnapshot?:{ruleVersionId?:string}}|null;
 return order.businessKind===blindBoxKind&&isDrawRule(plan?.blindBoxPackageSnapshot?.ruleVersionId);
}

export async function readBlindBoxCustodies(tx:Tx,orderId:string,signedScope?:SignedScope){
 const scope=signedScope??await requireSignedDraw(tx,orderId);
 ensure(scope.orderId===orderId,409,'BLIND_BOX_CUSTODY_SCOPE');
 return tx.luxuryBlindBoxCustody.findMany({where:{orderId,contractId:scope.contractId,customerId:scope.customerId},orderBy:[{deliveredAt:'desc'},{id:'desc'}]});
}

/** Reconcile only recorded facts. Neither an operator-provided timestamp nor a draw can create custody. */
export async function reconcileBlindBoxHandover(tx:Tx,orderId:string,handoverId:string,actorId:string,now=new Date()){
 await lockOrder(tx,orderId);
 const scope=await requireSignedDraw(tx,orderId);
 const event=await tx.handover.findFirst({where:{id:handoverId,orderId,customerId:scope.customerId}});
 ensure(event?.vehicleId&&event.assignmentId,409,'BLIND_BOX_HANDOVER_REQUIRED','请先完成本订单车辆交接并绑定实车分配');
 if(event.type==='RETURN'||event.type==='SWAP_RETURN')return reconcileReturn(tx,event.id,scope,actorId,now);
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:event.assignmentId,vehicleId:event.vehicleId,orderId,customerId:scope.customerId},
  include:{vehicle:{select:{vin:true}}}});
 ensure(assignment?.vehicle.vin,409,'BLIND_BOX_DELIVERY_VIN_REQUIRED','请核对本次实际交付车辆的 VIN');
 const existing=await tx.luxuryBlindBoxCustody.findUnique({where:{deliveryHandoverId:handoverId}});
 if(existing){
  ensure(existing.orderId===orderId&&existing.contractId===scope.contractId&&existing.assignmentId===assignment.id&&
   existing.vehicleId===event.vehicleId&&event.status==='COMPLETED'&&+existing.deliveredAt===+assignment.startAt,
   409,'BLIND_BOX_CUSTODY_SOURCE_CHANGED','已登记周期与交付证据不符');
  return existing;
 }
 const at=assignment.startAt;
 const previous=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId},orderBy:[{deliveredAt:'desc'},{id:'desc'}]});
 const reservation=await tx.luxuryBlindBoxReservation.findFirst({where:{orderId,customerId:scope.customerId,appId:scope.appId,
  status:'PROMOTED',ruleVersionId:scope.ruleVersionId,packageHash:scope.packageHash,startsAt:{lte:at},...(previous&&scope.ruleVersionId===flexRule?{}:{endsAt:{gt:at}})}});
 ensure(reservation?.allocationId&&at>=scope.effectiveAt,409,'BLIND_BOX_ACTIVE_SEGMENT_REQUIRED','交付时缺少对应已生效合同与有效用车段');
 const day=shanghaiDay(scope.effectiveAt);
 const expiry=+scope.effectiveAt+(+periods(day,12).at(-1)!.endDate-Date.parse(day));
 const segmentEndAt=scope.ruleVersionId===flexRule?
  new Date(drawUseEnd(reservation.segmentMonths,await tx.vehicleAssignment.findMany({
   where:{orderId,startAt:{lt:at}},select:{startAt:true,endAt:true},orderBy:{startAt:'asc'}}),at)):
  new Date(Math.min(expiry,+reservation.endsAt));
 assertActualDelivery(event,assignment,{startsAt:reservation.startsAt,endsAt:segmentEndAt},now);
 await requireOnlineConfirmation(tx,event);
 const exchange=previous?.segmentReservationId===reservation.id&&previous.returnKind==='EXCHANGE_RETURN';
 const resumed=scope.ruleVersionId===flexRule&&previous?.segmentReservationId===reservation.id&&
  (previous.returnKind==='SEGMENT_RETURN'||exchange&&!!event.blindBoxAllocationId&&!!await tx.luxuryBlindBoxAllocation.count({
   where:{id:event.blindBoxAllocationId,orderId,contractId:scope.contractId,sourceKey:{startsWith:'resume:'}}}));
 const returning=exchange&&!resumed;
 const sourceKey=resumed?{startsWith:'resume:'}:previous?.segmentReservationId===reservation.id?(returning?'recovery:':'rotation:')+previous.id:'reservation:'+reservation.id;
 const allocation=await tx.luxuryBlindBoxAllocation.findFirst({where:{sourceKey,...(resumed?{id:event.blindBoxAllocationId??''}:{}),contractId:scope.contractId,orderId,customerId:scope.customerId,
  appId:scope.appId,status:'CONFIRMED',currentVehicleId:event.vehicleId,poolVersionId:reservation.poolVersionId,ruleVersionId:scope.ruleVersionId,
  startsAt:{lte:at},endsAt:{gt:at},updatedAt:{lte:at}}});
 ensure(allocation&&allocation.currentHoldId&&(resumed||returning||allocation.sourceKey.startsWith('rotation:')||reservation.allocationId===allocation.id),
  409,'BLIND_BOX_CONFIRMED_ALLOCATION_REQUIRED','实际交付前须已确认本车对应的配车单与档期');
 ensure(event.blindBoxLeg==='DELIVERY'&&event.blindBoxAllocationId===allocation.id,409,'BLIND_BOX_HANDOVER_SOURCE_CHANGED','交接记录须关联本次确认的配车单');
 // Recheck the return after assignment, independent of the pre-delivery check.
 const restored=returning?await (await import('./designation-recovery')).verifyRecoveryDelivery(tx,allocation,at,now):null;
 const documents=await (await import('./allocation-signing')).requireBlindBoxDeliveryDocuments(tx,allocation.id,orderId,event.vehicleId,at,restored?.forDocument);
 const check=event.checklist as {label:string;value:string}[];
 ensure(check.some(row=>row.label==='车辆确认单档案版本'&&row.value===documents.allocation.archiveVersionId)&&
  (!documents.crossLessor||check.some(row=>row.label==='跨出租方确认单档案版本'&&row.value===documents.crossLessor!.archiveVersionId)),
  409,'BLIND_BOX_HANDOVER_SOURCE_CHANGED','客户已确认交接凭据中的签署档案与本车不符');
 const restart=resumed?await (await import('./flex-resume-events')).resumeEvidence(tx,allocation,previous):null;
 assertPriorCustody(previous,event.vehicleId,reservation.id,allocation.sourceKey,at,restored?.bridge??restart?.exchange?.head,restart?.bridge);
 const receipt=await tx.luxuryBlindBoxDraw.findFirst({where:{allocationId:allocation.id,holdId:allocation.currentHoldId,
  vehicleId:event.vehicleId,modelKey:allocation.currentModelKey??'',revision:allocation.revision-1,createdAt:{lte:at}}});
 ensure(receipt,409,'BLIND_BOX_CONFIRMED_ALLOCATION_REQUIRED','交付车辆与本次确认的抽取结果不一致');
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${event.vehicleId} FOR UPDATE`;
 ensure(!await tx.luxuryBlindBoxCustody.count({where:{vehicleId:event.vehicleId,OR:[{returnedAt:null},{returnedAt:{gt:at}}]}}),
  409,'BLIND_BOX_CUSTODY_OVERLAP','本车已有重叠实际用车记录，请核对交还顺序');
 const custody=await tx.luxuryBlindBoxCustody.create({data:{orderId,customerId:scope.customerId,contractId:scope.contractId,
  allocationId:allocation.id,segmentReservationId:reservation.id,vehicleId:event.vehicleId,vin:assignment.vehicle.vin.trim().toUpperCase(),
  assignmentId:assignment.id,deliveryHandoverId:event.id,deliveredAt:at,segmentEndAt,...custodyClock(at,segmentEndAt)}});
 if(restored)await (await import('./designation-recovery')).finishRecovery(tx,restored.source,allocation.id,actorId,now);
 await audit(tx,actorId,'BLIND_BOX_ACTUAL_DELIVERY','luxury-blind-box-custody',custody.id,{handoverId,assignmentId:assignment.id,allocationId:allocation.id});
 return custody;
}

type SignedScope=Awaited<ReturnType<typeof requireSignedDraw>>;
async function reconcileReturn(tx:Tx,handoverId:string,scope:SignedScope,actorId:string,now:Date){
 const event=await tx.handover.findUniqueOrThrow({where:{id:handoverId}});
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId:scope.orderId,contractId:scope.contractId,
  customerId:scope.customerId,assignmentId:event.assignmentId!,vehicleId:event.vehicleId!}});
 ensure(custody,409,'BLIND_BOX_DELIVERY_NOT_RECORDED','请先核对本车真实交付记录');
 const swap=event.type==='SWAP_RETURN';
 const receipt=swap&&event.changeId?await currentSwapReceipt(tx,event.changeId,true):
  await tx.vehicleReceiptEvent.findFirst({where:{handoverId,orderId:scope.orderId,isCurrent:true}});
 ensure(receipt?.id&&receipt.factHash&&receipt.evidenceFileIds?.length&&receipt.handoverId===handoverId&&receipt.orderId===scope.orderId&&
  receipt.vehicleId===custody.vehicleId&&receipt.assignmentId===custody.assignmentId&&
  receipt.receivedAt>=custody.deliveredAt&&receipt.receivedAt<=now,409,'BLIND_BOX_PHYSICAL_RETURN_REQUIRED','请核对本车实物收回时间、读数及原始接收凭据');
 if(!swap)await verifyReceiptFact(tx,receipt);
 if(custody.receiptEventId===receipt.id&&custody.returnedAt?.getTime()===receipt.receivedAt.getTime())return custody;
 ensure(!custody.returnHandoverId||custody.returnHandoverId===handoverId,409,'BLIND_BOX_RETURN_SOURCE_CHANGED','当前分配已有其他归还凭证');
 const later=await tx.luxuryBlindBoxCustody.findFirst({where:{id:{not:custody.id},OR:[{vehicleId:custody.vehicleId},{orderId:scope.orderId}],
  deliveredAt:{gte:custody.deliveredAt}},orderBy:{deliveredAt:'asc'}});
 ensure(!later||receipt.receivedAt<=later.deliveredAt,409,'BLIND_BOX_CUSTODY_OVERLAP','收车更正与后续已发生的交付重叠');
 const rotation=event.blindBoxLeg==='ROTATION_RETURN';
 const updated=await tx.luxuryBlindBoxCustody.update({where:{id:custody.id},data:{returnHandoverId:handoverId,receiptEventId:receipt.id,
  returnedAt:receipt.receivedAt,returnKind:rotation?'ROTATION':swap?'EXCHANGE_RETURN':'SEGMENT_RETURN'}});
 if(!custody.returnHandoverId){
  await releaseCustodyOffer(tx,scope.orderId,custody.id,now,actorId,'原车已实际收回');
  const pending={orderId:scope.orderId,custodyId:custody.id,status:'REQUESTED'};
  const data={revision:{increment:1},closedAt:now,closedBy:'SYSTEM'};
  await tx.luxuryBlindBoxDesignation.updateMany({where:{...pending,startsAt:{lte:receipt.receivedAt}},
   data:{...data,status:'EXPIRED',closeReason:'申请已过换出时间'}});
  await tx.luxuryBlindBoxDesignation.updateMany({where:pending,
   data:{...data,status:'CLOSED',closeReason:'原车已经实际收回，本次申请已关闭'}});
 }
 if(updated.returnKind==='SEGMENT_RETURN'){
  await (await import('./rotation-service')).cancelUnusedRotation(tx,scope.orderId,custody.id,receipt.receivedAt);
  if(scope.ruleVersionId===flexRule&&!custody.returnHandoverId)
   await (await import('./flex-pause-events')).recordPauseReceipt(tx,updated,actorId,now);
 }
 await audit(tx,actorId,'BLIND_BOX_ACTUAL_RETURN','luxury-blind-box-custody',updated.id,{handoverId,receiptEventId:receipt.id,priorReceiptEventId:custody.receiptEventId});
 return updated;
}
