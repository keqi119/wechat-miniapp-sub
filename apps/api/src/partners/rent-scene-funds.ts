import type {Prisma} from '@prisma/client';
import {balanceFromBill,type billBalanceInclude} from '../billing/bill-balance';
import {receivableCash} from '../billing/receivable-cash';
import {refundCashState} from '../billing/refund-proof';
import {canonicalHash} from '../customers/types';
import type {RentDrive} from './rent-performance-policy';
import type {BaseRentFunds} from './rent-service-funds';
import type {sceneIncome} from './rent-scene-policy';

type Bill=Prisma.BillGetPayload<{include:typeof billBalanceInclude}>;
type Debt=Prisma.RefundObligationGetPayload<{include:{refunds:true}}>;
type Income=ReturnType<typeof sceneIncome>;
export type ReductionRef={settlementId:string;settlementHash:string;physicalHash:string;segmentSnapshotHash:string;confirmedAt:Date};

// A verified reduction fixes the composition of the charge. Paying the related
// refund changes cash on hand, but must not make a second negative income line.
export function sceneFunds(b:Bill,debts:Debt[],d:RentDrive,line:Income,decision:ReductionRef|null,now:Date){
 const main=line.kind==='SCENE',limit=line.totalReductionFen;
 if(b.id!==line.billId||b.orderId!==d.orderId||b.customerId!==d.customerId||b.luxurySegmentId!==d.segmentId||
  b.amount!==line.grossFen||b.status!=='PAID'||b.adjustments.length||b.credits.length||b.depositApplications.length||
  b.type!==(main?'LUXURY_SCENE':'LUXURY_EXTENSION')||
  (main?b.scenarioQuoteId!==line.quoteId:b.idempotencyKey!=='luxury-extension:'+line.quoteId)||
  b.segmentReductions.length!==(limit?1:0))return null;
 const cash=receivableCash(b);
 if(!cash.valid||cash.received!==b.amount||b.paidAmount!==cash.net||cash.returned>limit)return null;
 const r=b.segmentReductions[0];
 if(limit){
  if(!decision||!main||!r||r.amount!==limit||r.confirmedAt>now||+r.confirmedAt!==+decision.confirmedAt||
   r.orderId!==d.orderId||r.customerId!==d.customerId||r.billId!==b.id||r.segmentId!==d.segmentId||r.reason!=='SCENE_EARLY_RETURN')return null;
  const {settlementId,settlementHash,physicalHash,segmentSnapshotHash}=decision;
  const expected={orderId:d.orderId,customerId:d.customerId,segmentId:d.segmentId,segmentSnapshotHash,billId:b.id,
   amount:limit,reason:r.reason,refs:{settlementId,settlementHash,physicalHash}};
  if(r.sourceHash!==canonicalHash(r.source)||r.sourceHash!==canonicalHash(expected))return null;
 }
 const obligations=[],payments:BaseRentFunds['payments']=[];
 const byPayment=new Map(debts.map(o=>[o.paymentId,o]));
 if(byPayment.size!==debts.length)return null;
 for(const p of b.payments){
  if(p.allocations.length)return null;
  if(p.status==='FAILED'||p.status==='CLOSED')continue;
  if(p.status!=='SUCCEEDED'||!p.succeededAt||+p.succeededAt>(main?d.startAt:d.endAt)||p.succeededAt>now)return null;
  const debt=byPayment.get(p.id);
  if(debt){
   if(!r||!limit||debt.sourceKind!=='SEGMENT_REDUCTION'||debt.sourceId!==r.id||debt.orderId!==d.orderId||
    debt.customerId!==d.customerId||debt.amountConfirmedAt>now||+debt.amountConfirmedAt!==Math.max(+r.confirmedAt,+p.succeededAt)||
    !Number.isSafeInteger(debt.amount)||debt.amount<=0||debt.amount>p.amount||
    debt.sourceKey!==canonicalHash({reductionId:r.id,paymentId:p.id})||debt.debtKey!==debt.sourceKey||
    debt.sourceHash!==canonicalHash(debt.source)||debt.sourceHash!==canonicalHash({originalPaymentAmount:p.amount,
     paymentId:p.id,billId:b.id,reductionId:r.id,reductionHash:r.sourceHash,refs:{segmentId:d.segmentId,baselineRefundIds:[]}}))return null;
   const refunds=new Set(debt.refunds.map(v=>v.id));
   if(refunds.size!==p.refunds.length||p.refunds.some(v=>!refunds.has(v.id)||v.obligationId!==debt.id||
    (v.succeededAt&&(v.succeededAt>now||v.succeededAt<debt.amountConfirmedAt)))||refundCashState(p.refunds).reserved>debt.amount)return null;
   obligations.push({id:debt.id,sourceHash:debt.sourceHash,amountFen:debt.amount,confirmedAt:debt.amountConfirmedAt.toISOString()});
  }else if(p.refunds.length)return null;
  payments.push({kind:'CASH',id:p.id,paymentId:p.id,amountFen:p.amount,occurredAt:p.succeededAt.toISOString(),
   sourceHash:canonicalHash({id:p.id,billId:b.id,amount:p.amount,receipt:p.providerTransactionId,at:p.succeededAt})});
 }
 if(!payments.length||obligations.length!==debts.length||obligations.reduce((n,v)=>n+v.amountFen,0)!==limit)return null;
 const balance=balanceFromBill(b);
 if(balance.payableAmount||balance.cashRefundDueAmount!==limit-cash.returned||balance.serviceReductionAmount!==limit)return null;
 return {payments:payments.sort((a,b)=>a.id.localeCompare(b.id)),obligations:obligations.sort((a,b)=>a.id.localeCompare(b.id))};
}
