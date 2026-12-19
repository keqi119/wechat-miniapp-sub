import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {receivableCash} from '../billing/receivable-cash';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {refundObligationPerformance} from '../billing/refund-obligations';
import {drawPostingBalances,type drawPosting} from './maturity-receipt';

type Tx=Prisma.TransactionClient;
type Posted=NonNullable<Awaited<ReturnType<typeof drawPosting>>>;

// An executed statement accounts only for its own minimum charge and refund.
// Other reservations against the deposit, later charges and open provider
// requests still belong to the same order and must be cleared independently.
export async function terminalCash(tx:Tx,post:Posted){
 const {orderId,customerId,drawAppId}=post.row;
 const blockers=new Set<string>();
 const receipt=await drawPostingBalances(tx,post);
 if(receipt.unpaidFen)blockers.add('UNPAID');
 if(receipt.refundPendingFen||receipt.rentPendingFen)blockers.add('REFUND_PENDING');
 const obligations=await tx.refundObligation.findMany({where:{orderId},orderBy:{id:'asc'}});
 for(const o of obligations){
  // A legacy reservation without traceable refund references cannot be
  // treated as refunded, even when the new settlement itself has no debt.
  const refs=(o.source as {refs?:{baselineRefundIds?:unknown}}|null)?.refs;
  if(!refs||refs.baselineRefundIds!=null&&!Array.isArray(refs.baselineRefundIds)){
   blockers.add('REFUND_PENDING');blockers.add('CASH_REVIEW');continue;
  }
  const r=await refundObligationPerformance(tx,o);
  if(r.remainingAmount||r.requiresRefundSourceReview)blockers.add('REFUND_PENDING');
 }
 const bills=await tx.bill.findMany({where:{orderId},include:billBalanceInclude,orderBy:{id:'asc'}});
 const entries=[];
 const original=post.ctx.basis.funds;
 const depositIds=new Set<string>();
 for(const b of bills){
  ensure(b.customerId===customerId,409,'DRAW_MATURITY_FUNDS');
  const cash=receivableCash(b);
  if(!cash.valid||b.payments.some(p=>p.appId!==drawAppId||p.status==='SUCCEEDED'&&!p.succeededAt)){
   blockers.add('CASH_REVIEW');continue;
  }
  if(cash.refundPending)blockers.add('REFUND_PENDING');
  const payments=[];
  for(const p of b.payments.sort((a,b)=>a.id.localeCompare(b.id))){
   if(['CREATING','PENDING'].includes(p.status))blockers.add('PAYMENT_PENDING');
   if(b.type==='DEPOSIT'&&p.status==='SUCCEEDED'){
    ensure(original.some(f=>f.paymentId===p.id&&f.billId===b.id&&f.amount===p.amount),409,'DRAW_MATURITY_FUNDS');
    depositIds.add(p.id);
    const applications=await tx.depositApplication.findMany({where:{sourcePaymentId:p.id},include:depositApplicationInclude});
    if(depositPaymentCapacity(p,applications))blockers.add('DEPOSIT_PENDING');
   }
   payments.push({id:p.id,amount:p.amount,status:p.status,revision:p.revision,receipt:p.providerTransactionId,
    refunds:p.refunds.map(r=>({id:r.id,status:r.status,amount:r.amount,receipt:r.providerRefundId}))
     .sort((a,b)=>a.id.localeCompare(b.id))});
  }
  const balance=b.status==='VOID'||b.type==='DEPOSIT'?null:balanceFromBill(b);
  if(balance?.payableAmount)blockers.add('UNPAID');
  if(balance?.cashRefundDueAmount||b.status==='VOID'&&cash.net)blockers.add('REFUND_PENDING');
  if(b.type==='DEPOSIT_ADJUSTMENT'||b.type==='DEPOSIT'&&(b.sequence!==0||b.amount!==post.ctx.basis.facts.depositFen)||
    balance&&cash.net!==b.paidAmount)blockers.add('CASH_REVIEW');
  entries.push({id:b.id,type:b.type,status:b.status,amount:b.amount,paid:b.paidAmount,payments,balance});
 }
 if(depositIds.size!==original.length||obligations.some(o=>o.customerId!==customerId||
  o.sourceHash!==canonicalHash(o.source)||!bills.some(b=>b.payments.some(p=>p.id===o.paymentId))))blockers.add('CASH_REVIEW');
 return {blockers:[...blockers],hash:canonicalHash({entries,obligations:obligations.map(o=>[o.id,o.sourceHash])})};
}
