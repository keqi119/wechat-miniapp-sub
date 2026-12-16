import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {EntitlementService} from '../entitlements/service';
import {shanghaiDay} from '../usage/rules';
import {drawPosting} from './maturity-receipt';
import {verifyMaturityEvidence} from './maturity-service';
import {terminalCash} from './maturity-cash';
import {verifiedDrawUse} from './segment-source';
import {flexAccount} from './flex-account';
import {flexRule} from './flex-policy';
import {pauseLog} from './flex-pause-events';
import {readRotationReview} from './rotation-settlement';
import {guardRetentionBill} from './retention-billing';

type Tx=Prisma.TransactionClient;
type Staff={id:string;role:string};
const input=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
 confirmed:z.literal(true),idempotencyKey:z.string().min(8).max(128)}).strict();
const enabled=()=>process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';
const finance=(staff:Staff)=>staff.role==='ADMIN'||staff.role==='FINANCE';

async function pendingWork(tx:Tx,orderId:string){
 const blockers=[];
 if(await tx.luxuryCustomerChargeClaim.count({where:{orderId,status:{notIn:['EXECUTED','REJECTED']}}})||
    await tx.compensationPayout.count({where:{orderId,status:{notIn:['CONFIRMED','CANCELLED']}}}))blockers.push('CLAIM_PENDING');
 if(await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}})||
    await tx.luxuryBlindBoxDesignation.count({where:{orderId,status:{in:['REQUESTED','CONFIRMED']}}})||
    await tx.vehicleHold.count({where:{orderId,status:'HELD'}})||
    await tx.luxuryBlindBoxAllocation.count({where:{orderId,status:{in:['READY','DRAWN']}}}))blockers.push('CHANGE_PENDING');
 if(await tx.serviceRequest.count({where:{orderId,status:{notIn:['COMPLETED','CANCELLED']}}})||
    await tx.entitlementReservation.count({where:{orderId,status:'RESERVED'}}))blockers.push('SERVICE_PENDING');
 return blockers;
}

async function inspect(tx:Tx,orderId:string,staff:Staff){
 const post=await drawPosting(tx,orderId,{staff});
 ensure(post,409,'DRAW_CLOSURE_UNPOSTED','请先完成到期结算入账');
 const at=new Date(),proof=await verifiedDrawUse(tx,orderId,at);
 const {signed,assignments,order,custodies}=proof;
 const {basis}=post.ctx;
 const last=assignments.at(-1);
 const log=await pauseLog(tx,proof);
 const {balance:b}=await flexAccount(tx,proof,at,false,log);
 const receipts=assignments.map(a=>({id:a.id,start:+a.startAt,end:a.endAt?+a.endAt:null,
  delivered:a.deliveryHandoverId,received:a.returnHandoverId}));
 const account=await tx.usageAccount.findUnique({where:{orderId}});
 ensure(['SETTLING','COMPLETED'].includes(order.status)&&!order.currentAssignmentId&&
  account&&account.policyVersion===flexRule&&account.customerId===order.customerId&&
  signed.contractId===basis.contractId&&signed.packageHash===basis.packageHash&&signed.ruleVersionId===flexRule&&
  ['EXPIRED','USED'].includes(b.state)&&b.usedMs===basis.facts.usedMs&&b.paidMonths===basis.facts.paidMonths&&
  b.firstAt===basis.firstAt&&b.expiresAt===basis.expiresAt&&(log.last?.eventHash??null)===basis.pauseHash&&
  last?.endAt&&last.endReadingKm!==null&&last.endAt<=at&&assignments.every(a=>a.endAt&&a.returnHandoverId)&&
  canonicalHash(receipts)===canonicalHash(basis.receipts),409,'DRAW_CLOSURE_CHANGED','请核对签约版本、实际收车和结算依据');
 const cash=await terminalCash(tx,post);
 const pending=new Set([...cash.blockers,...await pendingWork(tx,orderId)]);
 const retained=await tx.luxuryBlindBoxRetention.findMany({where:{orderId,
  status:{in:['EFFECTIVE','REVIEW','AWAITING_SIGNATURE']}},select:{custodyId:true,status:true}});
 if(retained.some(t=>!custodies.some(c=>c.id===t.custodyId)))pending.add('RETENTION_PENDING');
 for(const c of custodies){
  const terms=retained.filter(t=>t.custodyId===c.id);
  if(terms.length){
   const end=await tx.luxuryBlindBoxRetentionSettlement.findUnique({where:{custodyId:c.id}});
   if(!end||terms.some(t=>t.status!=='EFFECTIVE')){pending.add('RETENTION_PENDING');continue;}
   if(end.billId)await guardRetentionBill(tx,await tx.bill.findUniqueOrThrow({where:{id:end.billId}}),order,at);
  }
  if(c.returnedAt&&c.returnedAt>c.rotationDueAt){
   const review=await readRotationReview(tx,orderId,c.id,staff.id,at);
   if(review.events.length&&!review.settled)pending.add('ROTATION_PENDING');
  }
 }
 const blockers=[...pending].sort(),completed=order.status==='COMPLETED';
 ensure(!completed||!blockers.length,409,'DRAW_CLOSURE_CHANGED','已完成订单的结算依据有变化，请复核');
 // The only values changed by finalization are the order and usage revisions
 // and the terminal state. Keep the immutable evidence read under the lock,
 // without replaying the entire handover and payment history twice.
 const snapshot=(revision:number,usage:number,done:boolean)=>{
  const status=done?'COMPLETED':blockers.length?'WAITING':'READY';
  const sourceHash=canonicalHash({orderId,revision,status,posting:post.row.sourceHash,receipt:post.h.last!.eventHash,
   usage,cash:cash.hash,blockers});
  const canFinalize=status==='READY'&&finance(staff)&&enabled();
  return {orderId,revision,status,sourceHash,blockers,canFinalize};
 };
 return {view:snapshot(order.revision,account.revision,completed),snapshot,post,account,last};
}
export async function readDrawClosure(tx:Tx,id:string,staff:Staff){
 return (await inspect(tx,id,staff)).view;
}

export async function finalizeDrawOrder(tx:Tx,id:string,staff:Staff,raw:unknown){
 ensure(finance(staff),403,'FORBIDDEN');
 ensure(enabled(),409,'DRAW_MATURITY_DISABLED','抽卡结算暂未开放');
 const command=input.parse(raw);
 await lockOrder(tx,id);
 return archiveCommand(tx,staff,'draw-maturity:'+id,'FINALIZE',command,async()=>{
  const {view,snapshot,post,account,last}=await inspect(tx,id,staff);
  ensure(view.revision===command.revision,409,'REVISION_CONFLICT','订单已更新，请重新核对');
  ensure(view.sourceHash===command.sourceHash,409,'DRAW_CLOSURE_CHANGED','收退款或结算依据已更新，请重新核对');
  ensure(view.canFinalize,409,'DRAW_CLOSURE_PENDING','本单尚未完成全部核对');
  await verifyMaturityEvidence(tx,post.h,post.h.reviewer!);
  const moved=await tx.order.updateMany({where:{id,revision:command.revision,status:'SETTLING',
   currentAssignmentId:null,customerId:post.row.customerId,originAppId:post.row.drawAppId!,businessKind:'LUXURY_BLIND_BOX'},
   data:{status:'COMPLETED',revision:{increment:1}}});
  ensure(moved.count===1,409,'REVISION_CONFLICT');
  const expired=await tx.usageAccount.update({where:{id:account.id,revision:account.revision},data:{packStatus:'EXPIRED',
   returnedOn:new Date(shanghaiDay(last.endAt!)),returnReadingKm:last.endReadingKm,revision:{increment:1}}});
  await new EntitlementService().expire(tx,id);
  await audit(tx,staff.id,'DRAW_MATURITY_COMPLETED','orders',id,{sourceHash:view.sourceHash,revision:view.revision,
   postingHash:post.row.sourceHash});
  return snapshot(view.revision+1,expired.revision,true);
 });
}
