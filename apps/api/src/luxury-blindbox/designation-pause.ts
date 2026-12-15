import type {LuxuryBlindBoxCustody,Prisma} from '@prisma/client';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {designationHoldKind} from './designation-offer-state';
import {readTransferFacts,verifyExchangeHead,type TransferFacts} from './designation-transfer-facts';
import {drawUseEnd,flexRule} from './flex-policy';
import {recordPauseReceipt} from './flex-pause-events';
import type {ReturnProof} from './flex-pause-policy';

type Tx=Prisma.TransactionClient;
type Source=TransferFacts&{custody:LuxuryBlindBoxCustody};
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'DRAW_DESIGNATION_RECEIPT','请核对指定车的实际归还、接收凭据及返程占用');
}

// The package custody ends on the first leg. B08 and the next B02 need the
// later physical receipt of the designated VIN, never the package receipt.
async function verifiedReturn(tx:Tx,c:LuxuryBlindBoxCustody,now:Date,closed:boolean){
 valid(c.returnKind==='EXCHANGE_RETURN'&&c.returnHandoverId);
 const link=await tx.luxuryBlindBoxDesignationTransfer.findFirst({where:{orderId:c.orderId,customerId:c.customerId,
  handoverId:c.returnHandoverId,leg:'ORIGINAL_RETURN'},select:{checkout:{select:{offer:{select:{designationId:true}}}}}});
 valid(link);
 const s=await readTransferFacts(tx,c.orderId,link.checkout.offer.designationId,now);
 const head=await verifyExchangeHead(tx,c,s);
 const {f,d,offer}=s.v,back=s.active[2];
 valid(f.ruleVersionId===flexRule&&d.customerId===c.customerId&&d.contractId===c.contractId&&d.custodyId===c.id&&
  (closed?d.status==='CLOSED'&&offer.status==='COMPLETED':d.status==='CONFIRMED'&&offer.status==='CONFIRMED')&&
  head.count===1&&!head.assignmentId&&head.returnedAt&&
  s.designatedReceipt&&back?.leg==='DESIGNATED_RETURN'&&back.handover.status==='COMPLETED'&&
  back.handover.vehicleId===head.vehicleId&&f.stock.id===head.vehicleId&&f.manifest.vin);
 const receipt={id:s.designatedReceipt,proof:back.handoverId,receivedAt:+head.returnedAt};
 return {receipt,head,vin:f.manifest.vin,transfer:{...s,custody:c}};
}

export async function designatedReturn(tx:Tx,c:LuxuryBlindBoxCustody,now=new Date()){
 const {receipt,head,vin}=await verifiedReturn(tx,c,now,true);
 return {receipt,head,vin};
}

export async function completeExchange(tx:Tx,s:Source,actor:string,now:Date,reason:string){
 const {d,offer}=s.v;
 await tx.luxuryBlindBoxDesignation.update({where:{id:d.id,status:'CONFIRMED',revision:1},
  data:{status:'CLOSED',revision:2,closedAt:now,closedBy:actor,closeReason:reason}});
 await tx.luxuryBlindBoxDesignationOffer.update({where:{id:offer.id,status:'CONFIRMED',revision:1},data:{
  status:'COMPLETED',revision:2,releasedAt:now,releasedBy:actor,releaseReason:reason}});
}

export async function excuseDesignatedReturn(tx:Tx,c:LuxuryBlindBoxCustody,actualId:string,actor:string,now:Date){
 const {receipt,transfer}=await verifiedReturn(tx,c,now,false);
 valid(receipt.proof===actualId&&receipt.receivedAt<=+now);
 await releaseReturn(tx,transfer,actor,now);
 await completeExchange(tx,transfer,actor,now,'指定车已实际收回，平台已核实特殊交还原因');
 return receipt;
}

export async function exchangePause(tx:Tx,s:Source){
 const {d,f}=s.v;
 if(f.ruleVersionId!==flexRule||s.active[1]?.handover.status!=='COMPLETED')return {};
 const scope={orderId:d.orderId,customerId:d.customerId,appId:d.appId,reservationId:s.custody.segmentReservationId};
 if(d.status==='CLOSED'){
  const saved=await tx.luxuryDrawPause.findFirst({where:{...scope,action:{in:['RECEIVE','EXCUSE']},
   source:{path:['custodyId'],equals:s.custody.id}},select:{source:true}});
  if(!saved)return {};
  const x=saved.source as {receipt:ReturnProof};
  valid(x.receipt?.id===s.designatedReceipt&&x.receipt.proof===s.active[2]?.handoverId&&
   x.receipt.receivedAt===+s.active[2].handover.actualAt!);
  return {pausedAt:x.receipt.receivedAt};
 }
 if(s.active[2])return {};
 const last=await tx.luxuryDrawPause.findFirst({where:scope,orderBy:{revision:'desc'}});
 if(last?.action!=='APPROVE')return {};
 const plan=last.source as {plannedAt:number;contractId:string;packageHash:string};
 valid(plan.contractId===d.contractId&&plan.packageHash===s.original.packageHash&&Number.isSafeInteger(plan.plannedAt));
 return plan.plannedAt<=+d.endsAt?{pauseAt:plan.plannedAt}:{};
}

// Only relinquish capacity from this exact exchange. If B05 has been converted
// to a return allocation its original hold was already released in that move.
async function releaseReturn(tx:Tx,s:Source,actor:string,now:Date){
 const {d,offer}=s.v,{orderId}=d;
 const leg=s.original.legs[1];
 if(s.original.returnPlan.kind==='END_SEGMENT')return;
 valid(leg?.role==='RETURN');
 const row=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'recovery:'+s.custody.id}});
 if(row){
  const {proof}=await (await import('./designation-recovery')).readRecovery(tx,row,now);
  valid(proof.designationId===d.id&&proof.originalHoldId===leg.holdId&&row.orderId===orderId&&
   !await tx.luxuryBlindBoxCustody.count({where:{allocationId:row.id}}));
  await (await import('./rotation-service')).cancelUndeliveredAllocation(tx,orderId,row,now);
 }else{
  const released=await tx.vehicleHold.updateMany({where:{id:leg.holdId,orderId,vehicleId:leg.stock.id,
   designationOfferId:offer.id,kind:designationHoldKind,status:'HELD',capacityRole:'RETURN',expiresAt:null},
   data:{status:'RELEASED',releasedAt:now}});
  const detached=await tx.vehicle.updateMany({where:{id:leg.stock.id,holdId:leg.holdId,reservedOrderId:null},
   data:{holdId:null,revision:{increment:1}}});
  valid(released.count===1&&detached.count===1);
 }
 await audit(tx,actor,'DRAW_RETURN_CAPACITY_RELEASED','orders',orderId,{designationId:d.id,
  originalHoldId:leg.holdId,allocationId:row?.id??null,holdId:row?.currentHoldId??leg.holdId});
}

export async function receiveDesignatedCar(tx:Tx,s:Source,receipt:ReturnProof,actor:string,now:Date){
 const {d,f}=s.v;
 valid(f.ruleVersionId===flexRule&&s.active[1]?.handover.assignmentId);
 const legs=await tx.vehicleAssignment.findMany({where:{orderId:d.orderId},orderBy:{startAt:'asc'},
  select:{id:true,startAt:true,endAt:true,returnHandoverId:true}});
 const last=legs.pop();
 valid(last&&last.id===s.active[1].handover.assignmentId&&last.returnHandoverId===receipt.proof&&
  last.endAt&&+last.endAt===receipt.receivedAt);
 const reservation=await tx.luxuryBlindBoxReservation.findFirst({where:{id:s.custody.segmentReservationId,
  orderId:d.orderId,customerId:d.customerId,ruleVersionId:flexRule,appId:d.appId,status:'PROMOTED'},
  select:{segmentMonths:true}});
 valid(reservation);
 const endsAt=drawUseEnd(reservation.segmentMonths,legs,last.startAt);
 const pause=await recordPauseReceipt(tx,s.custody,actor,now,{receipt,endsAt});
 if(!pause&&receipt.receivedAt<endsAt&&s.original.returnPlan.kind!=='END_SEGMENT')return null;
 await releaseReturn(tx,s,actor,now);
 return pause?'指定车已实际收回，按已确认的安排暂停用车':'本段结束，指定车已实际收回';
}
