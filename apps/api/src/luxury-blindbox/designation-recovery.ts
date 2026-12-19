import {randomUUID} from 'node:crypto';
import type {LuxuryBlindBoxAllocation,Prisma} from '@prisma/client';
import {z} from 'zod';
import {audit,key} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {designationHoldKind} from './designation-offer-state';
import {requireRecoveryBridge,returnWindow,selectRecoveryInventory} from './designation-recovery-policy';
import {recoveryProof} from './designation-recovery-proof';
import {transferSource} from './designation-transfer-source';
import {verifyExchangeHead} from './designation-transfer-facts';
import {flexRule} from './flex-policy';
import {requireSignedDraw} from './r4-contract';
import {blindBoxKind} from './reservations';
import {blindBoxReservationStore} from './reservations-store';
import {lockBlindBoxVehicles,readBlindBoxWindowStock} from './stock';

type Tx=Prisma.TransactionClient;
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const recoveryCommand=z.object({version:digest,idempotencyKey:key}).strict();
export {recoveryProof} from './designation-recovery-proof';
export type RecoveryProof=z.infer<typeof recoveryProof>;
const action='BLIND_BOX_RECOVERY_PREPARED',resourceType='luxury-blind-box-allocations';
function check(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_RECOVERY_SOURCE','请核对指定车实际交付、返程安排及本段签约套餐');
}

async function recoverySource(tx:Tx,orderId:string,designationId:string,at:Date){
 const s=await transferSource(tx,orderId,designationId,at);
 const {custody,active,original,v}=s,{d,offer,checkout}=v;
 const delivery=active[1],leg=original.legs[1];
 check(original.returnPlan.kind!=='END_SEGMENT'&&leg?.role==='RETURN'&&delivery?.leg==='DESIGNATED_DELIVERY'&&
  delivery.handover.status==='COMPLETED'&&delivery.handover.vehicleId&&delivery.handover.assignmentId&&
  delivery.handover.vehicleId!==custody.vehicleId&&custody.returnKind==='EXCHANGE_RETURN'&&custody.returnedAt);
 const vehicleId=delivery.handover.vehicleId;
 const prior=await tx.luxuryBlindBoxAllocation.findFirst({where:{id:custody.allocationId,contractId:d.contractId,orderId,
  customerId:d.customerId,appId:d.appId,status:'CONFIRMED',currentVehicleId:custody.vehicleId}});
 const reservation=await blindBoxReservationStore(tx).readReservation(custody.segmentReservationId);
 check(prior?.currentModelKey&&reservation?.status==='PROMOTED'&&reservation.orderId===orderId&&reservation.customerId===d.customerId&&
  reservation.appId===d.appId&&reservation.packageHash===original.packageHash&&reservation.poolVersionId===prior.poolVersionId&&
  reservation.ruleVersionId===prior.ruleVersionId&&
  (reservation.ruleVersionId===flexRule?v.f.ruleVersionId===flexRule&&+custody.segmentEndAt>=original.quote.terms.segmentEndAt:
   reservation.endsAt>=custody.segmentEndAt));
 const binding={
  kind:'R4_DESIGNATION_RETURN' as const,designationId,checkoutId:checkout.id,custodyId:custody.id,vehicleId,
  priorAllocationId:prior.id,priorModelKey:prior.currentModelKey,segmentReservationId:reservation.id,packageHash:reservation.packageHash,
  handoverLocation:v.request.returnLocation,offerHash:offer.sourceHash,transferHash:delivery.sourceHash,originalHoldId:leg.holdId,
 };
 return {s,binding,reservation,leg,receipt:active[2]?.handover.actualAt??null};
}
type Source=Awaited<ReturnType<typeof recoverySource>>;
export async function requireLiveRecovery(tx:Tx,source:Source,deliveryAt?:Date){
 ensure(!(await (await import('./designation-pause')).exchangePause(tx,source.s)).pauseAt,
  409,'DRAW_PAUSE_BOOKED','已确认直接交还暂停，无需安排返程车辆');
 const {v,active}=source.s,{d,offer}=v;
 const order=await tx.order.findUniqueOrThrow({where:{id:d.orderId}});
 check(order.status==='ACTIVE'&&order.vehicleId===source.binding.vehicleId&&order.customerId===d.customerId&&order.originAppId===d.appId&&
  order.currentAssignmentId===(source.receipt?null:active[1].handover.assignmentId)&&d.status==='CONFIRMED'&&offer.status==='CONFIRMED');
 // An R5 physical return already needs the signed draw and swap chain to
 // verify the current paid month. Read that evidence once for this movement.
 if(deliveryAt&&v.f.ruleVersionId===flexRule){
  const funding=await (await import('./flex-month')).fundedDelivery(tx,d.orderId,deliveryAt);
  check(funding.signed.contractId===d.contractId&&funding.signed.packageHash===source.binding.packageHash&&
   funding.signed.ruleVersionId===flexRule&&funding.reservationId===source.reservation.id);
  return funding;
 }
 const signed=await requireSignedDraw(tx,d.orderId);
 check(signed.contractId===d.contractId&&signed.packageHash===source.binding.packageHash);
 await requireElectronicSwapChain(tx,order);
 return null;
}
const freeze=(a:LuxuryBlindBoxAllocation)=>canonicalHash({id:a.id,orderId:a.orderId,contractId:a.contractId,sourceKey:a.sourceKey,
 startsAt:a.startsAt.toISOString(),endsAt:a.endsAt.toISOString(),proof:a.readinessSnapshot});
export async function readRecovery(tx:Tx,row:LuxuryBlindBoxAllocation,at:Date){
 const parsed=recoveryProof.safeParse(row.readinessSnapshot);
 check(parsed.success);
 const proof=parsed.data;
 const {position,...prepared}=proof;
 check(row.ruleVersionId===flexRule&&row.status==='CONFIRMED'?position&&position.asOf===+row.updatedAt:!position);
 const source=await recoverySource(tx,row.orderId,proof.designationId,at);
 const {s:{v,custody},binding,reservation,receipt}=source;
 const range=returnWindow(v.d.endsAt,custody.segmentEndAt,proof.preparedAfterReceipt?receipt:null,source.s.original.quote.terms.segmentEndAt);
 check(canonicalHash({...proof,...binding})===canonicalHash(proof)&&(!proof.preparedAfterReceipt||receipt)&&
  row.contractId===v.d.contractId&&row.customerId===v.d.customerId&&row.appId===v.d.appId&&row.sourceKey==='recovery:'+custody.id&&
  row.poolVersionId===reservation.poolVersionId&&row.ruleVersionId===reservation.ruleVersionId&&
  canonicalHash(row.poolSnapshot)===canonicalHash(reservation.packageSnapshot.scope)&&
  +range.startsAt===+row.startsAt&&+range.endsAt===+row.endsAt&&proof.fallback.id!==proof.vehicleId&&
  (row.status!=='READY'||row.currentVehicleId===proof.fallback.id));
 const saved=await tx.auditLog.findFirst({where:{action,resourceType,resourceId:row.id,actorId:proof.createdBy,
  data:{path:['fingerprint'],equals:freeze({...row,readinessSnapshot:prepared})}}});
 const released=await tx.vehicleHold.findFirst({where:{id:binding.originalHoldId,designationOfferId:v.offer.id,orderId:row.orderId,
  vehicleId:source.leg.stock.id,capacityRole:'RETURN',kind:designationHoldKind,status:'RELEASED',releasedAt:{not:null}}});
 check(saved&&released);
 return {proof,source};
}
const summary=(a:LuxuryBlindBoxAllocation)=>({id:a.id,status:a.status,revision:a.revision});
export async function prepareRecovery(tx:Tx,orderId:string,designationId:string,actor:string,raw:unknown,at=new Date()){
 const input=recoveryCommand.parse(raw);
 await lockOrder(tx,orderId);
 const source=await recoverySource(tx,orderId,designationId,at);
 const {s:{v,custody,version},reservation,binding,leg,receipt}=source;
 const commandHash=canonicalHash({orderId,designationId,input,actor});
 const sourceKey='recovery:'+custody.id;
 const old=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey}});
 if(old){
  check(old.orderId===orderId);
  const {proof}=await readRecovery(tx,old,at);
  ensure(proof.commandHash===commandHash&&proof.createdBy===actor,409,'REVISION_CONFLICT','本次返程已安排，请刷新查看现有配车单');
  return summary(old);
 }
 ensure(input.version===version,409,'REVISION_CONFLICT','交接进度已变化，请刷新后再安排返程');
 await requireLiveRecovery(tx,source);
 const window=returnWindow(v.d.endsAt,custody.segmentEndAt,receipt,source.s.original.quote.terms.segmentEndAt);
 check(at<window.endsAt);
 const scope=reservation.packageSnapshot.scope;
 const ownHold={id:leg.holdId,vehicleId:leg.stock.id};
 await lockBlindBoxVehicles(tx,{scope,current:{holdId:leg.holdId,vehicleId:leg.stock.id,modelKey:null}});
 const stock=await readBlindBoxWindowStock(tx,{...window,scope},at,{ownHold,rotationFromVehicleId:binding.vehicleId,requireInsurance:true});
 const inventory=selectRecoveryInventory(scope,stock,binding.priorModelKey,binding.vehicleId);
 const fallback=inventory.vehicles.find(c=>c.id===leg.stock.id)??inventory.vehicles[0];
 // Move the B05 capacity into the same order's B02 in one transaction. A failed claim restores the original reservation.
 const released=await tx.vehicleHold.updateMany({where:{id:leg.holdId,orderId,vehicleId:leg.stock.id,kind:designationHoldKind,
  capacityRole:'RETURN',designationOfferId:v.offer.id,status:'HELD',expiresAt:null},data:{status:'RELEASED',releasedAt:at}});
 const freed=await tx.vehicle.updateMany({where:{id:leg.stock.id,holdId:leg.holdId,reservedOrderId:null},
  data:{holdId:null,revision:{increment:1}}});
 check(released.count===1&&freed.count===1);
 const proof=recoveryProof.parse({...binding,mechanism:inventory.kind,commandHash,createdBy:actor,preparedAfterReceipt:!!receipt,fallback});
 const holdId=randomUUID();
 const row=await tx.luxuryBlindBoxAllocation.create({data:{
  orderId,customerId:v.d.customerId,appId:v.d.appId,contractId:v.d.contractId,poolVersionId:reservation.poolVersionId,
  ruleVersionId:reservation.ruleVersionId,sourceKey,poolSnapshot:scope,readinessSnapshot:proof,...window,status:'READY',
  currentVehicleId:fallback.id,currentHoldId:holdId,
 }});
 await tx.vehicleHold.create({data:{id:holdId,vehicleId:fallback.id,kind:blindBoxKind,orderId,blindBoxAllocationId:row.id}});
 const claimed=await tx.vehicle.updateMany({where:{id:fallback.id,status:'PUBLISHED',catalogPublished:true,luxurySupply:{isNot:{excluded:true}},holdId:null,reservedOrderId:null},
  data:{holdId,revision:{increment:1}}});
 ensure(claimed.count===1,409,'BLIND_BOX_STOCK_CHANGED','返程车源已变化，请重新核对');
 await audit(tx,actor,action,resourceType,row.id,{orderId,designationId,commandHash,fingerprint:freeze(row),mechanism:inventory.kind,
  originalHoldId:leg.holdId,holdId,startsAt:row.startsAt,endsAt:row.endsAt});
 return summary(row);
}

export async function verifyRecoveryDelivery(tx:Tx,row:LuxuryBlindBoxAllocation,deliveredAt:Date,now:Date){
 const {source,proof}=await readRecovery(tx,row,now);
 const {s:{custody,v}}=source;
 // readRecovery has just replayed the signed transfers for this exact return.
 // Recheck the custody and assignment using those facts inside this transaction.
 const first=source.s.active[0];
 check(first?.leg==='ORIGINAL_RETURN'&&first.orderId===custody.orderId&&first.handoverId===custody.returnHandoverId);
 const bridge=await verifyExchangeHead(tx,custody,source.s);
 check(row.currentVehicleId&&row.status==='CONFIRMED'&&v.d.status==='CONFIRMED'&&v.offer.status==='CONFIRMED');
 requireRecoveryBridge(custody,bridge,{vehicleId:row.currentVehicleId,segmentId:proof.segmentReservationId,sourceKey:row.sourceKey,at:deliveredAt});
 // The allocation document in this same read phase needs the exact same
 // approved return. Bind it to this transaction and every scalar on the row.
 const fingerprint=canonicalHash(row);
 const forDocument=(client:Tx,current:LuxuryBlindBoxAllocation)=>{
  check(client===tx&&canonicalHash(current)===fingerprint);
  return {source,proof};
 };
 return {bridge,source,forDocument};
}

export async function finishRecovery(tx:Tx,source:Source,allocationId:string,actor:string,now:Date){
 const {d,offer}=source.s.v;
 const reason='指定车已收回，返程车辆已实际交付';
 await tx.luxuryBlindBoxDesignation.update({where:{id:d.id,status:'CONFIRMED',revision:1},
  data:{status:'CLOSED',revision:2,closedAt:now,closedBy:actor,closeReason:reason}});
 await tx.luxuryBlindBoxDesignationOffer.update({where:{id:offer.id,status:'CONFIRMED',revision:1},
  data:{status:'COMPLETED',revision:2,releasedAt:now,releasedBy:actor,releaseReason:reason}});
 await audit(tx,actor,'BLIND_BOX_RECOVERY_DELIVERED',resourceType,allocationId,{designationId:d.id,orderId:d.orderId,offerId:offer.id});
}
