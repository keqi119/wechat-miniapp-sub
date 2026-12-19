import type {Prisma} from '@prisma/client';
import {HttpException} from '@nestjs/common';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {poolScopeSchema,type StockVehicle} from './candidates';
import type {Allocation,DrawCandidateSnapshot,DrawReceipt,DrawStore} from './draw';
import {blindBoxKind,type BlindBoxPromotionProof,type BlindBoxReservation} from './reservations';
import {blindBoxReservationStore} from './reservations-store';
import {lockBlindBoxVehicles,readBlindBoxSegmentCapacity,readBlindBoxStock,requireOwnedBlindBoxHold} from './stock';
import {blindBoxSupplyWindows} from './supply-cycles';
import {flexRule} from './flex-policy';
import {freezeDrawPosition} from './flex-position';
import {isDrawRule} from './draw-release';
import {rotationProof,rotationWindow,type RotationProof} from './rotation-policy';
import {requireLiveRotation,rotationSource} from './rotation-service';
import {allocationDisclosure} from './allocation-disclosure';

type Tx=Prisma.TransactionClient;
export {blindBoxKind} from './reservations';
export const BLIND_BOX_POINTS=Symbol('BLIND_BOX_POINTS');
export interface BlindBoxRedemption{allocationId:string;orderId:string;drawId:string}
export interface BlindBoxPoints{
 lockAvailable(tx:Tx,customerId:string,at:Date):Promise<number>;
 spend(tx:Tx,customerId:string,source:BlindBoxRedemption,at:Date):Promise<void>;
}

// CURRENT_TIMESTAMP is anchored at transaction start. A clock step backwards must
// never commit an unusable draw, a hold or the cost of a redraw.
class DrawClockConflict extends HttpException{
 constructor(){super({error:{code:'BLIND_BOX_DRAW_TIME_CONFLICT',message:'抽取记录时间异常，本次未抽取或扣分，请稍后重试'}},409);}
}

export async function retryDrawClockConflict<T>(transaction:()=>Promise<T>):Promise<T>{
 try{return await transaction();}
 catch(err){
  if(!(err instanceof DrawClockConflict))throw err;
  return transaction(); // one new transaction with the original idempotency key
 }
}

const states=z.enum(['READY','DRAWN','CONFIRMED','CANCELLED']);
const id=z.string().min(1);
const requiredFacts=z.object({
 reservationId:id,packageHash:z.string().regex(/^[a-f0-9]{64}$/),contractId:id,signedFileId:id,archiveVersionId:id,
 paidBillIds:z.array(id).min(2).max(13),paymentIds:z.array(id).min(2),
}).strict();
type Readiness=({status:string;reservation:BlindBoxReservation;rotation?:undefined;recovery?:undefined;
 resume:Awaited<ReturnType<typeof import('./flex-resume-events').liveResume>>})|({resume?:undefined}&(({status:string;reservation:BlindBoxReservation;proof:BlindBoxPromotionProof;rotation?:undefined}|
 {status:string;reservation:BlindBoxReservation;rotation:{proof:RotationProof;source:Awaited<ReturnType<typeof rotationSource>>}})&{recovery?:undefined}|{
 status:string;reservation:BlindBoxReservation;rotation?:undefined;recovery:Awaited<ReturnType<typeof import('./designation-recovery').readRecovery>>}));

export function blindBoxDrawStore(tx:Tx,points?:BlindBoxPoints):DrawStore{
 const reservations=blindBoxReservationStore(tx);
 let facts:Readiness|undefined;
 let verifiedAt:Date|undefined;
 let verifiedCandidates:StockVehicle[]=[];
 return {
  async lockAllocation(owner,id){
   const scope={id,customerId:owner.customerId,appId:owner.appId};
   const link=await tx.luxuryBlindBoxAllocation.findFirst({where:scope,select:{orderId:true}});
   if(!link)return null;
   await lockOrder(tx,link.orderId);
   const row=await tx.luxuryBlindBoxAllocation.findFirst({where:scope});
   if(!row)return null;
   const order=await tx.order.findFirst({
    where:{id:row.orderId,customerId:owner.customerId,originAppId:owner.appId,businessKind:blindBoxKind},
    select:{status:true},
   });
   if(!order)return null;
   const pool=poolScopeSchema.safeParse(row.poolSnapshot),status=states.safeParse(row.status);
   ensure(pool.success&&status.success,409,'BLIND_BOX_SOURCE_INVALID','配车单的冻结来源不完整，请联系运营核对');
   if(row.sourceKey.startsWith('resume:')){
    const resume=await (await import('./flex-resume-events')).liveResume(tx,row,new Date());
    facts={status:order.status,reservation:resume.reservation,resume};
   }else if(row.sourceKey.startsWith('recovery:')){
    const recovery=await (await import('./designation-recovery')).readRecovery(tx,row,new Date());
    facts={status:order.status,reservation:recovery.source.reservation,recovery};
   }else if(row.sourceKey.startsWith('rotation:')){
    const parsed=rotationProof.safeParse(row.readinessSnapshot);
    ensure(parsed.success&&row.sourceKey==='rotation:'+parsed.data.custodyId,
     409,'BLIND_BOX_ROTATION_SOURCE','轮换配车单缺少原车交付来源');
    const proof=parsed.data,source=await rotationSource(tx,row.orderId,proof.custodyId);
    const {custody,reservation,signed}=source;
    ensure(!proof.deadlineAt||proof.deadlineAt===source.deadline.toISOString(),409,'BLIND_BOX_ROTATION_NOTICE_STALE','已确认留用期限发生变化，请重新安排轮换');
    const window=rotationWindow(custody.deliveredAt,row.startsAt,source.segmentEnd);
    ensure(signed.contractId===row.contractId&&signed.ruleVersionId===row.ruleVersionId&&signed.packageHash===proof.packageHash&&
     reservation.id===proof.segmentReservationId&&custody.vehicleId===proof.vehicleId&&row.poolVersionId===reservation.poolVersionId&&
     proof.fallback.id!==custody.vehicleId&&
     canonicalHash(pool.data)===canonicalHash(reservation.packageSnapshot.scope)&&+window.endsAt===+row.endsAt&&
     (status.data!=='READY'||row.currentVehicleId===proof.fallback.id),
     409,'BLIND_BOX_ROTATION_SOURCE','轮换的实车、档期或套餐来源已变化');
    facts={status:order.status,reservation,rotation:{proof,source}};
   }else{
   const readiness=requiredFacts.safeParse(row.readinessSnapshot);
   ensure(readiness.success,409,'BLIND_BOX_SOURCE_INVALID','配车单的冻结来源不完整，请联系运营核对');
   const {reservationId,packageHash,...proof}=readiness.data;
   const reservation=await reservations.lockReservation(reservationId,owner);
   ensure(reservation?.status==='PROMOTED'&&row.sourceKey==='reservation:'+reservation.id&&reservation.orderId===row.orderId&&
    reservation.allocationId===row.id&&reservation.poolVersionId===row.poolVersionId&&reservation.ruleVersionId===row.ruleVersionId&&
    reservation.packageHash===packageHash&&proof.contractId===row.contractId&&
    +reservation.startsAt===+row.startsAt&&+blindBoxSupplyWindows(row.ruleVersionId,reservation)[0].endsAt===+row.endsAt&&
    canonicalHash(reservation.packageSnapshot.scope)===canonicalHash(pool.data),
    409,'BLIND_BOX_SOURCE_INVALID','配车单与已确认的档期预留不一致，请联系运营核对');
   ensure(status.data!=='READY'||row.currentVehicleId===reservation.vehicleId,
    409,'BLIND_BOX_SOURCE_INVALID','首次开盒的预留车来源不一致，请联系运营核对');
   facts={status:order.status,reservation,proof};
   }
   ensure((row.currentVehicleId===null)===(row.currentHoldId===null)&&(!row.currentModelKey||row.currentVehicleId),
    409,'BLIND_BOX_SOURCE_INVALID','配车单的车辆占用来源不一致');
   const allocation:Allocation={
    id:row.id,orderId:row.orderId,customerId:row.customerId,appId:row.appId,poolVersionId:row.poolVersionId,
    ruleVersionId:row.ruleVersionId,scope:pool.data,status:status.data,revision:row.revision,startsAt:row.startsAt,endsAt:row.endsAt,
    current:row.currentVehicleId&&row.currentHoldId?{vehicleId:row.currentVehicleId,holdId:row.currentHoldId,modelKey:row.currentModelKey}:null,
    redrawCount:row.redrawCount,
    ...(facts.recovery?{recovery:{custodyId:facts.recovery.proof.custodyId,priorModelKey:facts.recovery.proof.priorModelKey,
     vehicleId:facts.recovery.proof.vehicleId}}:{}),
    ...(facts.rotation?{rotation:{custodyId:facts.rotation.proof.custodyId,vehicleId:facts.rotation.proof.vehicleId,
     notice:facts.rotation.proof.notice}}:{}),
   };
   return allocation;
  },
  async verifyReady(allocation,at){
   if(facts?.resume){
    ensure(allocation.current&&at<allocation.endsAt&&facts.status==='ACTIVE',
     409,'DRAW_RESUME_CHANGED','恢复预约或实车占用已变化，请重新核对');
    verifiedAt=at;
    return;
   }
   if(facts?.recovery){
    ensure(allocation.current&&at<allocation.endsAt,409,'BLIND_BOX_RETURN_WINDOW','返程档期或车源占用已失效，请联系运营核对');
    await (await import('./designation-recovery')).requireLiveRecovery(tx,facts.recovery.source);
    verifiedAt=at;
    return;
   }
   if(facts?.rotation){
    ensure(allocation.current&&at<allocation.endsAt,409,'BLIND_BOX_ROTATION_CLOSED','轮换档期或车源占用已失效');
    await requireLiveRotation(tx,facts.rotation.source,at);
    verifiedAt=at;
    return;
   }
   ensure(facts&&facts.status==='AWAITING_HANDOVER'&&allocation.startsAt<allocation.endsAt&&at<allocation.endsAt,
    409,'BLIND_BOX_ORDER_NOT_READY','订单尚未满足开盒条件，或已超过本次用车档期');
   ensure(allocation.current,409,'BLIND_BOX_HOLD_REQUIRED','本次完整档期尚未预留兜底车辆，请联系运营核对');
   const {reservation,proof}=facts;
   ensure(await reservations.verifyOrderSource(reservation,allocation.orderId),
    409,'BLIND_BOX_SOURCE_INVALID','订单与原档期预留来源不一致，请联系运营核对');
   const live=await reservations.verifyPromotionProof(reservation,at);
   ensure(live&&canonicalHash(live)===canonicalHash(proof),
    409,'BLIND_BOX_PROMOTION_REQUIRED','签署归档或首期到账凭据已变化，请联系运营核对');
   verifiedAt=at;
  },
  async findDraw(allocationId,idempotencyKey){
   const row=await tx.luxuryBlindBoxDraw.findUnique({where:{allocationId_idempotencyKey:{allocationId,idempotencyKey}}});
   if(!row)return null;
   const candidateSnapshot=row.candidateSnapshot as DrawCandidateSnapshot;
   ensure(candidateSnapshot?.allocationId===allocationId&&candidateSnapshot.round===row.round&&Array.isArray(candidateSnapshot.items),
    409,'BLIND_BOX_DRAW_SOURCE_INVALID','抽取记录来源有误，请联系运营核对');
   const recorded=candidateSnapshot.items.find(model=>model.key===row.modelKey)?.vehicles.find(vehicle=>vehicle.vehicleId===row.vehicleId);
   ensure(recorded&&recorded.modelYear===row.modelYear&&recorded.vehicleModelId===row.vehicleModelId&&recorded.agreementVersionId===row.agreementVersionId&&
    (row.round==='FIRST'&&row.pointsSpent===0||row.round==='REDRAW'&&row.pointsSpent===1),
    409,'BLIND_BOX_DRAW_SOURCE_INVALID','抽取记录来源有误，请联系运营核对');
   return {
    ...recorded,id:row.id,idempotencyKey:row.idempotencyKey,requestHash:row.requestHash,round:row.round,pointsSpent:row.pointsSpent,
    revision:row.revision,holdId:row.holdId,candidateSnapshot,
   } as DrawReceipt;
  },
  async eligibleStock(allocation){
   ensure(facts&&verifiedAt,409,'BLIND_BOX_ORDER_NOT_READY','订单尚未满足开盒条件');
   const held=await requireOwnedBlindBoxHold(tx,allocation);
   const frozen=facts.resume?.proof.fallback??facts.recovery?.proof.fallback??facts.rotation?.proof.fallback??facts.reservation.supplySnapshot;
   if(!facts.resume&&!facts.recovery&&!facts.rotation&&isDrawRule(allocation.ruleVersionId)){
    const segment={...allocation,endsAt:facts.reservation.endsAt};
    const ownHold=held?{id:held.id,vehicleId:held.vehicleId}:undefined;
    verifiedCandidates=(await readBlindBoxSegmentCapacity(tx,segment,allocation.ruleVersionId,verifiedAt,{ownHold})).vehicles;
   }else verifiedCandidates=await readBlindBoxStock(tx,allocation,frozen.lessorId,held?.id??null,verifiedAt);
   // A B05 hold protects capacity only. Rebuild eligible return stock at every disclosure and replace it under lock.
   if(allocation.status==='READY'&&!facts.recovery){
    const fallback=verifiedCandidates.find(vehicle=>vehicle.id===frozen.id);
    ensure(fallback&&canonicalHash(fallback)===canonicalHash(frozen),
     409,'BLIND_BOX_HOLD_CHANGED','首次开盒预留车或合作授权已变化，请联系运营核对');
   }
   return verifiedCandidates;
  },
  async lockPoints(customerId,at){
   ensure(points,503,'BLIND_BOX_REDRAW_DISABLED','积分重抽暂未开放');
   return points.lockAvailable(tx,customerId,at);
  },
  lockVehicles:allocation=>lockBlindBoxVehicles(tx,allocation),
  async claimHold(allocation,vehicle){
   ensure(verifiedAt,409,'BLIND_BOX_ORDER_NOT_READY','订单尚未满足开盒条件');
   if(allocation.current?.vehicleId===vehicle.vehicleId){
    const held=await requireOwnedBlindBoxHold(tx,allocation);
    ensure(held,409,'BLIND_BOX_HOLD_CHANGED','原预留车辆已失效，请联系运营核对');
    return held.id;
   }
   const hold=await tx.vehicleHold.create({data:{kind:blindBoxKind,orderId:allocation.orderId,vehicleId:vehicle.vehicleId,blindBoxAllocationId:allocation.id}});
   const claimed=await tx.vehicle.updateMany({
    where:{id:vehicle.vehicleId,status:'PUBLISHED',catalogPublished:true,luxurySupply:{isNot:{excluded:true}},holdId:null,reservedOrderId:null},
    data:{holdId:hold.id,revision:{increment:1}},
   });
   ensure(claimed.count===1,409,'BLIND_BOX_STOCK_CHANGED','实车档期已变化，请重新核对候选');
   return hold.id;
  },
  async releaseHold(allocation,hold){
   const released=await tx.vehicleHold.updateMany({
    where:{id:hold.holdId,blindBoxAllocationId:allocation.id,orderId:allocation.orderId,vehicleId:hold.vehicleId,kind:blindBoxKind,status:'HELD'},
    data:{status:'RELEASED',releasedAt:verifiedAt},
   });
   ensure(released.count===1,409,'BLIND_BOX_HOLD_CHANGED','原车占用已变化，请重新核对配车单');
   const detached=await tx.vehicle.updateMany({
    where:{id:hold.vehicleId,holdId:hold.holdId,reservedOrderId:null},data:{holdId:null,revision:{increment:1}},
   });
   ensure(detached.count===1,409,'BLIND_BOX_HOLD_CHANGED','原车占用已变化，请重新核对配车单');
  },
  async spendPoint(allocation,drawId,at){
   ensure(points,503,'BLIND_BOX_REDRAW_DISABLED','积分重抽暂未开放');
   await points.spend(tx,allocation.customerId,{allocationId:allocation.id,orderId:allocation.orderId,drawId},at);
  },
  async persistDraw(allocation,receipt,current){
   let presentedAt:Date|undefined;
   if(isDrawRule(allocation.ruleVersionId)){
    const displayed=await tx.auditLog.findFirst({where:{actorType:'CUSTOMER',actorId:allocation.customerId,action:'BLIND_BOX_DRAW_DISCLOSED',
     resourceId:allocation.id,resourceType:'luxury-blind-box-allocations',data:{path:['fingerprint'],equals:receipt.candidateSnapshot.fingerprint}},
     orderBy:{createdAt:'asc'},select:{createdAt:true}});
    ensure(displayed,409,'BLIND_BOX_DRAW_DISCLOSURE_REQUIRED','请阅读本次抽取所列候选车型、年款及概率');
    presentedAt=displayed.createdAt;
   }
   const moved=await tx.luxuryBlindBoxAllocation.updateMany({
    where:{id:allocation.id,status:allocation.status,revision:allocation.revision},
    data:{status:'DRAWN',revision:receipt.revision,redrawCount:receipt.round==='REDRAW'?1:0,
     currentVehicleId:current.vehicleId,currentHoldId:current.holdId,currentModelKey:receipt.modelKey},
   });
   ensure(moved.count===1,409,'REVISION_CONFLICT','配车单已更新，请刷新后重试');
   const draw=await tx.luxuryBlindBoxDraw.create({select:{createdAt:true},data:{
    id:receipt.id,allocationId:allocation.id,revision:receipt.revision,round:receipt.round,idempotencyKey:receipt.idempotencyKey,
    requestHash:receipt.requestHash,pointsSpent:receipt.pointsSpent,vehicleId:receipt.vehicleId,holdId:receipt.holdId,
    vehicleModelId:receipt.vehicleModelId,modelKey:receipt.modelKey,modelYear:receipt.modelYear,agreementVersionId:receipt.agreementVersionId,
    candidateSnapshot:receipt.candidateSnapshot,
   }});
   if(presentedAt&&draw.createdAt<presentedAt)throw new DrawClockConflict();
  },
  async confirm(allocation){
   if(isDrawRule(allocation.ruleVersionId)){
    const disclosure=await allocationDisclosure(tx,allocation.id,{customerId:allocation.customerId,appId:allocation.appId});
    ensure(disclosure.receiptAt,409,'BLIND_BOX_DISCLOSURE_REQUIRED','请本人核对并确认收到本车保险及车况披露');
   }
   const round=allocation.redrawCount>0?'REDRAW':'FIRST';
   const source=await tx.luxuryBlindBoxDraw.findUnique({where:{allocationId_round:{allocationId:allocation.id,round}}});
   const fresh=verifiedCandidates.find(vehicle=>vehicle.id===allocation.current?.vehicleId);
   ensure(source&&fresh&&source.vehicleId===fresh.id&&source.vehicleModelId===fresh.modelId&&source.agreementVersionId===fresh.agreementVersionId&&
    source.holdId===allocation.current?.holdId&&source.revision===allocation.revision,
    409,'BLIND_BOX_CONFIRMED_STOCK_CHANGED','车辆或合作协议来源已更新，请联系运营核对');
   const continuing=facts?.resume??facts?.rotation??facts?.recovery;
   const snapshot=continuing&&verifiedAt&&allocation.ruleVersionId===flexRule?
    {...continuing.proof,position:await freezeDrawPosition(tx,allocation.orderId,verifiedAt)}:null;
   const result=await tx.luxuryBlindBoxAllocation.updateMany({
    where:{id:allocation.id,status:'DRAWN',revision:allocation.revision,currentHoldId:allocation.current?.holdId},
    data:{status:'CONFIRMED',revision:{increment:1},...(snapshot?{readinessSnapshot:snapshot,updatedAt:verifiedAt}:{})},
   });
   ensure(result.count===1,409,'REVISION_CONFLICT','配车单已更新，请刷新后重试');
  },
 };
}
