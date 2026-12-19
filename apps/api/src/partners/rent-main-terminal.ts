import type {Prisma} from '@prisma/client';
import {receivableCash} from '../billing/receivable-cash';
import {refundReceiptIdentity} from '../billing/refund-proof';
import {canonicalHash} from '../customers/types';
import {monthlyBillingPolicy,monthlyExitRule} from '../luxury-maincar/monthly-version';
import {subscriptionClosureReadiness} from '../luxury-subscription/finance-finalize';
import {exitFundingHash,verifiedExitReduction} from '../luxury-subscription/monthly-exit-value';
import {prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {monthSource,type paidBaseRent} from './rent-service-funds';
import type {MainTerminal} from './rent-service-month';

type Tx=Prisma.TransactionClient;
type Bill=Parameters<typeof paidBaseRent>[0];

// A settled customer bill holds the net amount. Replay the original receipt for
// the allocation interval only after matching every cent to its confirmed refund.
async function returnedRent(tx:Tx,row:any,b:Bill,month:number,returnedFen:number,now:Date){
 const reduction=b.segmentReductions[0],cash=receivableCash(b);
 const paid=b.payments.filter(p=>p.status==='SUCCEEDED').sort((a,c)=>a.id.localeCompare(c.id));
 const line=row.source.monthlyExit.lines.find((l:any)=>l.billId===b.id);
 monthSource(cash.valid&&!cash.refundPending&&cash.received===b.amount&&cash.returned===returnedFen&&
  cash.net===b.paidAmount&&b.status==='PAID'&&!b.adjustments.length&&!b.credits.length&&!b.depositApplications.length&&
  b.segmentReductions.length===1&&reduction.amount===returnedFen&&reduction.sourceHash===canonicalHash(reduction.source)&&
  reduction.segmentId===b.luxurySegmentId&&line?.month===month&&line.sequence===b.sequence&&line.paymentIds.length===paid.length&&
  paid.every(p=>p.succeededAt&&p.succeededAt<=row.customerConfirmedAt&&verifiedExitReduction(row,reduction,p))&&
  exitFundingHash(paid)===line.fundingHash);
 const due=await tx.refundObligation.findMany({where:{sourceId:reduction.id,sourceKind:'SEGMENT_REDUCTION'},
  orderBy:{id:'asc'},include:{refunds:{where:{status:'SUCCEEDED'},orderBy:{id:'asc'}}}});
 const proof=[];
 for(const o of due){
  const refs=o.source as any;
  monthSource(o.orderId===b.orderId&&o.customerId===b.customerId&&line.paymentIds.includes(o.paymentId)&&
   refs?.billId===b.id&&refs.paymentId===o.paymentId&&refs.reductionId===reduction.id&&refs.reductionHash===reduction.sourceHash&&
   canonicalHash(refs)===o.sourceHash&&o.amount>0&&o.refunds.every(f=>f.paymentId===o.paymentId&&
    f.customerId===o.customerId&&f.succeededAt&&f.succeededAt>=row.customerConfirmedAt&&f.succeededAt<=now&&refundReceiptIdentity(f))&&
   o.refunds.reduce((n,f)=>n+f.amount,0)===o.amount);
  proof.push({id:o.id,source:o.sourceHash,amount:o.amount,refunds:o.refunds.map(f=>({id:f.id,
   amount:f.amount,at:f.succeededAt,receipt:refundReceiptIdentity(f)}))});
 }
 const settled=new Set(due.flatMap(o=>o.refunds.map(f=>f.id)));
 monthSource(due.reduce((n,o)=>n+o.amount,0)===returnedFen&&
  paid.every(p=>p.refunds.every(f=>f.status!=='SUCCEEDED'||settled.has(f.id))));
 const original={...b,paidAmount:b.amount,segmentReductions:[],payments:b.payments.map(p=>({...p,
  refunds:p.refunds.filter(f=>!settled.has(f.id))}))};
 return {original,proof};
}

export async function mainTerminalRent(tx:Tx,order:any,s:any,bill:Bill,month:number,usedMs:number,now:Date){
 const remainder=usedMs%prepaidMonthMs;
 if(!remainder||Math.ceil(usedMs/prepaidMonthMs)!==month||order.status!=='COMPLETED'||
  order.finalPlanSnapshot.mainCarSnapshot.monthlyExitRule!==monthlyExitRule)return;
 const row=await tx.luxurySubscriptionSettlement.findFirst({where:{orderId:order.id,subscriptionId:s.id,
  customerId:order.customerId,status:'EXECUTED',terminalKey:s.id}});
 if(!row||!['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION'].includes(row.kind))return;
 const data=row.source as any,expire=row.kind==='MATURITY';
 monthSource(!order.currentAssignmentId&&s.closedAt&&s.closedAt<=now&&row.executedAt&&row.executedAt<=now&&
  row.reviewedAt&&row.reviewedAt<=row.executedAt&&data?.kind===row.kind&&data.subscriptionId===s.id&&
  data.customerId===order.customerId&&data.orderId===order.id&&data.subscriptionSnapshotHash===s.snapshotHash&&
  data.billingPolicy===monthlyBillingPolicy&&data.usedMs===usedMs&&data.validUntil===s.validUntil.toISOString()&&
  canonicalHash(data)===row.sourceHash&&bill.type==='SUBSCRIPTION'&&bill.customerId===s.customerId&&
  bill.orderId===s.orderId&&bill.amount===s.monthlyFeeAmount);
 const closure=await subscriptionClosureReadiness(tx,order.id);
 monthSource(closure.terminal&&closure.orderStatus==='COMPLETED'&&!closure.blockers.length);
 const meters=await tx.usagePeriod.findMany({where:{orderId:order.id,status:{not:'CANCELLED'}},orderBy:{sequence:'asc'}});
 monthSource(meters.length&&meters.every(p=>p.status==='SETTLED'&&p.settledAt&&p.settledAt<=row.executedAt!));
 let returnedFen=0,original=bill,proof:unknown=null;
 if(expire){
  monthSource(s.status==='EXPIRED'&&row.executedAt>=s.validUntil&&!data.monthlyExit);
 }else{
  const m=data.termination?.amounts?.months?.[month-1];
  monthSource(s.status==='TERMINATED'&&row.customerConfirmedAt&&row.customerConfirmedAt<=row.executedAt&&
   data.monthlyExit?.rule===monthlyExitRule&&m?.usedMs===remainder&&m.month===month&&m.billId===bill.id&&
   m.sequence===bill.sequence&&m.amount===bill.amount&&Number.isSafeInteger(m.unusedAmount)&&
   m.unusedAmount>=0&&m.unusedAmount<=bill.amount);
  returnedFen=m.unusedAmount;
  if(returnedFen)({original,proof}=await returnedRent(tx,row,bill,month,returnedFen,now));
 }
 const terminal:MainTerminal={line:'MAINCAR',kind:expire?'EXPIRED':'EXIT',postHash:row.sourceHash,
  proofHash:canonicalHash({id:row.id,at:row.executedAt,meters:meters.map(p=>({id:p.id,settledAt:p.settledAt,
   revision:p.revision,usedKm:p.usedKm,pricing:p.pricingSnapshot,excessAmount:p.excessAmount,billId:p.billId})),proof}),
  usedMs:remainder,returnedFen};
 return {original,terminal};
}
