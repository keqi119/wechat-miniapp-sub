import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {releaseCustodyOffer} from './designation-offer-release';
import {lockOrder} from '../offline-documents/readiness';
import {flexRule} from './flex-policy';
import {requireSignedDraw} from './r4-contract';
import {readEffectiveRotationDeadline} from './retention-policy';
import {blindBoxReservationStore} from './reservations-store';
import {blindBoxKind} from './reservations';
import {lockBlindBoxVehicles,readBlindBoxWindowStock} from './stock';
import {requireReschedulableRotation,rotationProof,rotationWindow,type RotationAction} from './rotation-policy';

type Tx=Prisma.TransactionClient;
export async function rotationSource(tx:Tx,orderId:string,custodyId:string){
 const signed=await requireSignedDraw(tx,orderId);
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{
  id:custodyId,orderId,customerId:signed.customerId,contractId:signed.contractId,
 }});
 ensure(custody&&custody.noticeDueAt,409,'BLIND_BOX_ROTATION_SOURCE','本段未到轮换周期或交付凭证不匹配');
 const reservation=await blindBoxReservationStore(tx).readReservation(custody.segmentReservationId);
 ensure(reservation?.status==='PROMOTED'&&reservation.appId===signed.appId&&reservation.customerId===signed.customerId&&
  reservation.orderId===orderId&&reservation.packageHash===signed.packageHash&&reservation.ruleVersionId===signed.ruleVersionId,
  409,'BLIND_BOX_ROTATION_SOURCE','本段用车与签约套餐来源不一致');
 // R5's first reservation only holds the initial 720 hours. The actual
 // delivery chain, not the fallback VIN's hold, bounds subsequent rotations.
 const segmentEnd=signed.ruleVersionId===flexRule?custody.segmentEndAt:new Date(Math.min(+custody.segmentEndAt,+reservation.endsAt));
 const deadline=await readEffectiveRotationDeadline(tx,custody);
 return {custody,reservation,signed,segmentEnd,deadline,noticeDeadline:new Date(+deadline-72*3600000)};
}

export async function requireLiveRotation(tx:Tx,source:Awaited<ReturnType<typeof rotationSource>>,at:Date){
 const {custody,segmentEnd}=source;
 const order=await tx.order.findUnique({where:{id:custody.orderId},select:{status:true,currentAssignmentId:true}});
 const isOpen=!custody.returnedAt&&order?.currentAssignmentId===custody.assignmentId;
 const waitingForExchange=custody.returnKind==='ROTATION'&&custody.returnedAt&&order?.currentAssignmentId===null&&
  !await tx.luxuryBlindBoxCustody.count({where:{orderId:custody.orderId,deliveredAt:{gt:custody.deliveredAt}}});
 ensure(order?.status==='ACTIVE'&&at>=custody.deliveredAt&&at<segmentEnd&&(isOpen||waitingForExchange),
  409,'BLIND_BOX_ROTATION_CLOSED','当前用车段或本次轮换已结束，请查看最新配车记录');
}

export async function prepareBlindBoxRotation(tx:Tx,orderId:string,input:RotationAction,actorId:string,now:Date){
 await lockOrder(tx,orderId);
 const source=await rotationSource(tx,orderId,input.custodyId);
 const {custody,reservation,signed}=source;
 ensure(signed.appId===luxuryAppId,404,'NOT_FOUND','未找到本订单');
 const sourceKey='rotation:'+custody.id;
 const existing=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey}});
 if(existing){
  const proof=rotationProof.parse(existing.readinessSnapshot);
  ensure(existing.orderId===orderId,409,'BLIND_BOX_ROTATION_SOURCE','请核对原订单');
  if(existing.status!=='CANCELLED'&&+existing.startsAt===+input.exchangeAt&&proof.handoverLocation===input.handoverLocation&&
   (!proof.deadlineAt||proof.deadlineAt===source.deadline.toISOString()))
   return {id:existing.id,status:existing.status,revision:existing.revision};
  if(existing.status!=='CANCELLED')requireReschedulableRotation(existing.status,existing.revision,input.expectedRevision);
  else ensure(input.expectedRevision===undefined||input.expectedRevision===existing.revision,409,'REVISION_CONFLICT');
 }
 await requireLiveRotation(tx,source,now);
 ensure(input.exchangeAt>now,409,'BLIND_BOX_ROTATION_WINDOW','请选择可实际交接的未来时点');
 ensure(source.deadline<source.segmentEnd&&(+source.deadline===+custody.rotationDueAt||input.exchangeAt>=source.deadline),
  409,'BLIND_BOX_ROTATION_WINDOW','请在已确认留用期届满后、本次有效用车段内安排轮换');
 const window=rotationWindow(custody.deliveredAt,input.exchangeAt,source.segmentEnd);
 const scope=reservation.packageSnapshot.scope;
 await releaseCustodyOffer(tx,orderId,custody.id,now,actorId,'已安排正常轮换');
 await lockBlindBoxVehicles(tx,{scope,current:null});
 const old=existing?.currentHoldId&&existing.currentVehicleId?{id:existing.currentHoldId,vehicleId:existing.currentVehicleId}:undefined;
 const options=await readBlindBoxWindowStock(tx,{...window,scope},now,{
  rotationFromVehicleId:custody.vehicleId,ownHold:old,
 });
 const fallback=options.find(car=>car.id===old?.vehicleId)??options[0];
 ensure(fallback,409,'BLIND_BOX_ROTATION_NO_STOCK','原套餐内暂无其他可覆盖本次档期且保险齐全的实车');
 if(existing)await cancelUnusedRotation(tx,orderId,custody.id,now);
 const holdId=randomUUID(),data={
  orderId,customerId:signed.customerId,appId:signed.appId,contractId:signed.contractId,
  poolVersionId:reservation.poolVersionId,ruleVersionId:signed.ruleVersionId,sourceKey,poolSnapshot:scope,
  readinessSnapshot:{kind:'R4_ROTATION',custodyId:custody.id,vehicleId:custody.vehicleId,segmentReservationId:reservation.id,
   packageHash:signed.packageHash,handoverLocation:input.handoverLocation,deadlineAt:source.deadline.toISOString(),fallback},
  ...window,status:'READY',currentVehicleId:fallback.id,currentHoldId:holdId,
 };
 const row=existing?await tx.luxuryBlindBoxAllocation.update({where:{id:existing.id,status:'CANCELLED'},data}):
  await tx.luxuryBlindBoxAllocation.create({data});
 await tx.vehicleHold.create({data:{id:holdId,vehicleId:fallback.id,kind:blindBoxKind,orderId,blindBoxAllocationId:row.id}});
 const claimed=await tx.vehicle.updateMany({where:{id:fallback.id,status:'PUBLISHED',catalogPublished:true,luxurySupply:{isNot:{excluded:true}},holdId:null,reservedOrderId:null},
  data:{holdId,revision:{increment:1}}});
 ensure(claimed.count===1,409,'BLIND_BOX_STOCK_CHANGED','轮换车源档期已变化，请重新核对');
 await audit(tx,actorId,'BLIND_BOX_ROTATION_PREPARED','luxury-blind-box-allocations',row.id,{
  orderId,custodyId:custody.id,poolVersionId:row.poolVersionId,packageHash:signed.packageHash,
  startsAt:row.startsAt,endsAt:row.endsAt,handoverLocation:input.handoverLocation,fallbackId:fallback.id,
  ...(existing?{priorStartsAt:existing.startsAt,priorEndsAt:existing.endsAt,priorReadiness:existing.readinessSnapshot}:{}),
 });
 return {id:row.id,status:row.status,revision:row.revision};
}

/** The caller holds the order lock and has confirmed a real segment return. */
export async function cancelUnusedRotation(tx:Tx,orderId:string,custodyId:string,returnedAt:Date){
 const allocation=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'rotation:'+custodyId}});
 if(!allocation||allocation.status==='CANCELLED')return;
 await cancelUndeliveredAllocation(tx,orderId,allocation,returnedAt);
}

export async function cancelUndeliveredAllocation(tx:Tx,orderId:string,allocation:import('@prisma/client').LuxuryBlindBoxAllocation,returnedAt:Date){
 const {currentHoldId,currentVehicleId}=allocation;
 ensure(allocation.orderId===orderId&&currentHoldId&&currentVehicleId,409,'BLIND_BOX_ROTATION_SOURCE','请核对轮换车占用来源');
 const delivered=await tx.luxuryBlindBoxCustody.findUnique({where:{allocationId:allocation.id},select:{id:true}});
 if(delivered)return;
 const released=await tx.vehicleHold.updateMany({where:{
  id:currentHoldId,orderId,vehicleId:currentVehicleId,blindBoxAllocationId:allocation.id,kind:blindBoxKind,status:'HELD',
 },data:{status:'RELEASED',releasedAt:returnedAt}});
 const detached=await tx.vehicle.updateMany({where:{id:currentVehicleId,holdId:currentHoldId,reservedOrderId:null},
  data:{holdId:null,revision:{increment:1}}});
 ensure(released.count===1&&detached.count===1,409,'BLIND_BOX_HOLD_CHANGED','轮换车占用发生变化，请重新核对');
 await tx.luxuryBlindBoxRotationNotice.updateMany({where:{allocationId:allocation.id,orderId,withdrawnAt:null},
  data:{withdrawnAt:new Date(),withdrawalCode:'ALLOCATION_CANCELLED'}});
 await tx.luxuryBlindBoxAllocation.update({where:{id:allocation.id,revision:allocation.revision},
  data:{status:'CANCELLED',currentHoldId:null,currentVehicleId:null,currentModelKey:null,revision:{increment:1}}});
}
