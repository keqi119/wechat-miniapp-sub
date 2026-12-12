import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {receivableCash} from '../billing/receivable-cash';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {refundCashState} from '../billing/refund-proof';
import {monthlyBillingPolicy,prepaidMonthMs} from './monthly-policy';
export function verifiedCommitmentCredits(rows:any[],bills:any[]){
 let commitmentCreditAmount=0;const commitmentCredits:any[]=[],seen=new Set<string>();
 for(const row of rows){
  const s=row.source,p=s?.physical?.physical,planned=s?.physical?.bills;
  ensure(row.status==='EXECUTED'&&row.reviewedAt&&row.reviewedBy&&row.customerConfirmedAt&&row.executedAt&&row.sourceHash===canonicalHash(s)&&s.physicalHash===canonicalHash(s.physical)&&p.segmentId===row.segmentId&&row.segment?.snapshotHash===p.segmentSnapshotHash&&row.segment.chargedMonths===s.amounts.chargedMonths&&s.amounts.chargedMonths<=p.startedMonths&&Array.isArray(planned)&&Array.isArray(s.reductions),409,'COMMITMENT_CREDIT_SOURCE');
  const sorted=[...planned].sort((a:any,b:any)=>a.sequence-b.sequence);let sum=0;
  for(const item of s.reductions){
   const amount=item.commitmentCreditAmount,index=sorted.findIndex((b:any)=>b.id===item.billId),bill=bills.find((b:any)=>b.id===item.billId);
   const scoped=p.billingPolicy===monthlyBillingPolicy?
    row.segment?.snapshot?.billingPolicy===monthlyBillingPolicy&&row.segment.snapshot.elapsedMs===p.elapsedMs&&
     sorted[index]?.luxurySegmentId===bill?.luxurySegmentId&&sorted[index]?.month===Math.floor(p.elapsedMs/prepaidMonthMs)+index+1&&
     item.amount<=sorted[index]?.maxReductionAmount:bill?.luxurySegmentId===row.segmentId;
   ensure(Number.isSafeInteger(amount)&&amount>=0&&amount<=item.amount&&index>=0&&bill?.orderId===row.orderId&&bill.customerId===row.customerId&&scoped&&bill.type==='SUBSCRIPTION'&&bill.amount===sorted[index].amount&&bill.sequence===sorted[index].sequence&&(amount===0||index<s.amounts.chargedMonths&&index<p.startedMonths),409,'COMMITMENT_CREDIT_SOURCE');
   if(!amount)continue;
   ensure(!seen.has(bill.id),409,'COMMITMENT_CREDIT_DUPLICATE');seen.add(bill.id);
   const reduction=(bill.segmentReductions??[]).find((r:any)=>r.source?.refs?.responsibilitySettlementId===row.id);
   ensure(reduction&&reduction.amount===item.amount&&reduction.sourceHash===canonicalHash(reduction.source)&&reduction.source.billId===bill.id&&reduction.source.segmentId===row.segmentId&&reduction.source.refs.settlementHash===row.sourceHash,409,'COMMITMENT_CREDIT_SOURCE');
   sum+=amount;commitmentCredits.push({settlementId:row.id,sourceHash:row.sourceHash,billId:bill.id,reductionId:reduction.id,amount});
  }
  ensure(sum===s.amounts.commitmentCreditAmount,409,'COMMITMENT_CREDIT_SOURCE');commitmentCreditAmount+=sum;
 }
 ensure(Number.isSafeInteger(commitmentCreditAmount)&&commitmentCreditAmount<=2147483647,409,'SUBSCRIPTION_AMOUNT_OVERFLOW');return {commitmentCreditAmount,commitmentCredits};
}
export async function subscriptionMoneyFacts(tx:any,s:any){
 const bills=await tx.bill.findMany({where:{orderId:s.orderId,customerId:s.customerId},include:billBalanceInclude,orderBy:{id:'asc'}});
 const credits=verifiedCommitmentCredits(await tx.luxurySegmentResponsibilitySettlement.findMany({where:{orderId:s.orderId,customerId:s.customerId,status:'EXECUTED'},include:{segment:true},orderBy:{id:'asc'}}),bills);
 let paidRentAmount=0,depositAvailableAmount=0;const deposits:any[]=[],debts:any[]=[],blockers:string[]=[];
 for(const b of bills){
  const cash=receivableCash(b);ensure(cash.valid,409,'SUBSCRIPTION_FUNDS_REVIEW','存在待核对的收退款事实');
  ensure(b.payments.filter((p:any)=>p.status==='SUCCEEDED').every((p:any)=>p.succeededAt),409,'SUBSCRIPTION_FUNDS_REVIEW','实际到账须有已核实时间');
  if(b.payments.some((p:any)=>['CREATING','PENDING'].includes(p.status)||p.reconciliationRequired)||cash.refundPending)blockers.push('SUBSCRIPTION_FUNDS_PENDING');
  const balance=balanceFromBill(b);
  if(b.type==='SUBSCRIPTION'&&b.status!=='VOID')paidRentAmount+=Math.min(cash.net,balance.effectiveReceivableAmount);
  if(['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(b.type)){
   for(const p of b.payments.filter((p:any)=>p.status==='SUCCEEDED')){
    const applications=await tx.depositApplication.findMany({where:{sourcePaymentId:p.id},include:depositApplicationInclude});
    let available=depositPaymentCapacity(p,applications);
    for(const obligation of await tx.refundObligation.findMany({where:{paymentId:p.id},include:{refunds:true}})){
     ensure(obligation.orderId===s.orderId&&obligation.customerId===s.customerId&&obligation.sourceHash===canonicalHash(obligation.source)&&obligation.source.originalPaymentAmount===p.amount,409,'REFUND_OBLIGATION_SOURCE');
     available-=Math.max(0,obligation.amount-refundCashState(obligation.refunds).reserved);
    }
    ensure(available>=0,409,'REFUND_CAPACITY_SOURCE');
    deposits.push({paymentId:p.id,billId:b.id,originalAmount:p.amount,available,refundedAmount:refundCashState(p.refunds).actualRefunded,refundIds:p.refunds.filter((r:any)=>r.status==='SUCCEEDED').map((r:any)=>r.id)});depositAvailableAmount+=available;
   }
  }else if(b.status!=='VOID'&&balance.payableAmount){
   debts.push({billId:b.id,type:b.type,description:b.description??null,amount:balance.payableAmount,sourceHash:canonicalHash({id:b.id,status:b.status,balance}),status:b.status});
   if(['DRAFT','REVIEWED'].includes(b.status))blockers.push('SUBSCRIPTION_CHARGE_REVIEW_REQUIRED');
  }
 }
 const minimum=BigInt(s.monthlyFeeAmount)*BigInt(s.minimumPaidMonths);ensure(minimum<=2147483647n&&Number.isSafeInteger(paidRentAmount)&&paidRentAmount<=2147483647&&Number.isSafeInteger(depositAvailableAmount)&&depositAvailableAmount<=2147483647,409,'SUBSCRIPTION_AMOUNT_OVERFLOW');
 const minimumShortfallAmount=Math.max(0,Number(minimum)-paidRentAmount-credits.commitmentCreditAmount);
 return {paidRentAmount,paidMonths:Math.floor(paidRentAmount/s.monthlyFeeAmount),minimumUnpaidMonths:Math.ceil(minimumShortfallAmount/s.monthlyFeeAmount),minimumShortfallAmount,depositAvailableAmount,...credits,deposits,debts,blockers:[...new Set(blockers)]};
}
export async function readSubscriptionFinancials(tx:any,subscription:any){
 const {deposits,debts,blockers,commitmentCredits,...safe}=await subscriptionMoneyFacts(tx,subscription);
 return {...safe,financialBlockers:blockers};
}
