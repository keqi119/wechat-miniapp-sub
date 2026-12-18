import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {billBalanceInclude} from '../billing/bill-balance';
import {monthlyBillingPolicy,monthlyExitRule} from '../luxury-maincar/monthly-version';
import {roundedFen} from '../luxury-scenarios/pricing-types';
import {applySegmentBillReduction} from './finance-cancellation';
import {monthlyRentAccounts,monthlyRentBills} from './monthly-rent';
import {prepaidMonthMs} from './monthly-policy';

type RentLine={billId:string;month:number;sequence:number;amount:number;fundingHash:string;paymentIds:string[]};
type Month={billId:string;month:number;sequence:number;amount:number;usedMs:number;unusedAmount:number};
function source(ok:unknown):asserts ok{
 ensure(ok,409,'TERMINATION_PRICE_SOURCE','请按已确认的实际交还时刻核对订阅月和原收款');
}

export function exitFundingHash(orderedPayments:readonly any[]){
 return canonicalHash(orderedPayments.map(p=>({id:p.id,amount:p.amount,at:p.succeededAt.toISOString(),
  proof:p.providerTransactionId,billId:p.billId,customerId:p.customerId})));
}

// Use the very same periods as the effective three-party termination.
// Compensation and deposit balances have separate sources and never alter this amount.
export function exitRent(terms:{formula:string;months:Month[]},bills:any[],reserved:string[]){
 source(terms.formula===monthlyBillingPolicy&&Array.isArray(terms.months)&&terms.months.length===bills.length);
 let performedRentAmount=0,rentRefundAmount=0,review=false;
 const lines:RentLine[]=[],seen=new Set<string>();
 for(const [i,m] of terms.months.entries()){
  const b=bills[i];
  source(b&&b.id===m.billId&&b.type==='SUBSCRIPTION'&&m.sequence===b.sequence&&m.amount===b.amount&&
   m.month===i+1&&!seen.has(b.id)&&Number.isSafeInteger(m.amount)&&m.amount>0&&Number.isSafeInteger(m.usedMs)&&
   m.usedMs>=0&&m.usedMs<=prepaidMonthMs&&m.unusedAmount===roundedFen(
    BigInt(m.amount)*BigInt(prepaidMonthMs-m.usedMs),BigInt(prepaidMonthMs)));
  seen.add(b.id);
  performedRentAmount+=m.amount-m.unusedAmount;
  if(!m.unusedAmount)continue;
  // Non-cash settlements, disputes and a prior reduction require reconciliation
  // against their own original obligation. Never manufacture a second refund.
  const paid=b.payments.filter((p:any)=>p.status==='SUCCEEDED').sort((x:any,y:any)=>x.id.localeCompare(y.id));
  if(b.status!=='PAID'||b.paidAmount!==b.amount||b.adjustments.length||b.segmentReductions.length||b.credits.length||
   b.depositApplications.length||b.payments.some((p:any)=>['CREATING','PENDING'].includes(p.status)||p.reconciliationRequired)||
   paid.reduce((n:number,p:any)=>n+p.amount,0)!==b.amount||new Set(paid.map((p:any)=>p.id)).size!==paid.length||
   new Set(paid.map((p:any)=>p.providerTransactionId)).size!==paid.length||
   paid.some((p:any)=>p.billId!==b.id||p.customerId!==b.customerId||!p.providerTransactionId||!p.succeededAt||
    !Number.isSafeInteger(p.amount)||p.amount<=0||reserved.includes(p.id)||p.allocations?.length||
    p.refunds.some((r:any)=>!['REJECTED','FAILED','CANCELLED'].includes(r.status)))){
   review=true;continue;
  }
  const fundingHash=exitFundingHash(paid);
  lines.push({billId:b.id,sequence:b.sequence,month:m.month,amount:m.unusedAmount,
   paymentIds:paid.map((p:any)=>p.id),fundingHash});
  rentRefundAmount+=m.unusedAmount;
 }
 source(Number.isSafeInteger(performedRentAmount)&&Number.isSafeInteger(rentRefundAmount)&&
  performedRentAmount<=2147483647&&rentRefundAmount<=2147483647);
 return {lines,review,summary:{performedRentAmount,rentRefundAmount}};
}

export async function previewExitRent(tx:any,order:any,s:any,termination:any,blockers:string[]){
 if(!termination?.amounts||order.finalPlanSnapshot?.mainCarSnapshot?.monthlyExitRule!==monthlyExitRule)return;
 const {live}=monthlyRentAccounts(s,await monthlyRentBills(tx,s));
 const ids=live.flatMap(b=>b.payments.map((p:any)=>p.id));
 const due=await tx.refundObligation.findMany({where:{paymentId:{in:ids}},select:{paymentId:true}});
 const result=exitRent(termination.amounts,live,due.map((d:any)=>d.paymentId));
 if(result.review)blockers.push('SUBSCRIPTION_EXIT_RENT_REVIEW');
 return {rule:monthlyExitRule,lines:result.lines,summary:result.summary};
}

export async function applyExitRent(tx:any,order:any,row:any,actorId:string,at:Date|null){
 const {monthlyExit,termination}=row.source;
 if(!monthlyExit)return;
 source(at&&monthlyExit.rule===monthlyExitRule&&row.status==='EXECUTED'&&row.customerConfirmedAt&&
  ['VOLUNTARY_TERMINATION','PROVIDER_TERMINATION'].includes(row.kind)&&row.sourceHash===canonicalHash(row.source));
 for(const line of monthlyExit.lines as RentLine[]){
  const m=termination.amounts.months[line.month-1];
  const bill=await tx.bill.findUniqueOrThrow({where:{id:line.billId},include:billBalanceInclude});
  const segment=await tx.luxuryServiceSegment.findUniqueOrThrow({where:{id:m.segmentId}});
  source(m.billId===line.billId&&m.unusedAmount===line.amount&&bill.luxurySegmentId===segment.id&&
   segment.subscriptionId===row.subscriptionId&&['RETURNED','CANCELLED'].includes(segment.status));
  await applySegmentBillReduction(tx,order,segment,bill,line.amount,actorId,'MONTHLY_EXIT',at,
   {settlementId:row.id,settlementHash:row.sourceHash,fundingHash:line.fundingHash});
  const due=await tx.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION',
   paymentId:{in:line.paymentIds}},select:{amount:true}});
  source(due.reduce((n:number,d:any)=>n+d.amount,0)===line.amount);
 }
}

export function verifiedExitReduction(row:any,reduction:any,payment:any){
 const s=row?.source,refs=reduction.source?.refs;
 const line=s?.monthlyExit?.lines?.find((l:RentLine)=>l.billId===reduction.billId);
 return Boolean(line&&row.status==='EXECUTED'&&row.id===refs?.settlementId&&row.sourceHash===refs.settlementHash&&
  row.sourceHash===canonicalHash(s)&&row.reviewedAt&&row.customerConfirmedAt&&row.executedAt&&
  +reduction.confirmedAt===+row.customerConfirmedAt&&s.billingPolicy===monthlyBillingPolicy&&
  s.monthlyExit.rule===monthlyExitRule&&reduction.reason==='MONTHLY_EXIT'&&row.terminalKey===s.subscriptionId&&
  row.subscriptionId===s.subscriptionId&&row.orderId===s.orderId&&row.customerId===s.customerId&&
  row.kind===s.kind&&['VOLUNTARY_TERMINATION','PROVIDER_TERMINATION'].includes(row.kind)&&
  s.orderId===reduction.orderId&&s.customerId===reduction.customerId&&s.customerId===payment.customerId&&
  line.amount===reduction.amount&&line.fundingHash===refs.fundingHash&&line.billId===payment.billId&&
  line.paymentIds.includes(payment.id)&&s.termination.amounts.months[line.month-1].unusedAmount===line.amount);
}
