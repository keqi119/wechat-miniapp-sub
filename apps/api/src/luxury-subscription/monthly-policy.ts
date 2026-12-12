import {ensure} from '../common/errors';
import {annualExpiry,isSegmentedOrder} from './rules';

import {monthlyBillingPolicy,monthlyTermMonths} from '../luxury-maincar/monthly-version';
export {monthlyBillingPolicy,monthlyTermMonths};
export const prepaidMonthMs=30*24*60*60*1000;
const minimumPaidMonths=3;

/** Route only by the frozen order. The caller must validate the signed snapshot before changing any records. */
export function isMonthlyMainCar(order:any):boolean{
 return isSegmentedOrder(order)&&order.finalPlanSnapshot.mainCarSnapshot.billingPolicy===monthlyBillingPolicy;
}


/** The caller supplies verified facts in delivery order. Scene transfers stay within the same usage period. */
export type MonthlyUsePeriod={
 segmentId:string;deliveryHandoverId:string;deliveredAt:Date;
 returnHandoverId?:string|null;returnedAt?:Date|null;
 pauseApprovalId?:string|null;pauseApprovedAt?:Date|null;
 providerSettlementId?:string|null;
};
export type MonthlyUseInput={months:number;asOf:Date;periods:readonly MonthlyUsePeriod[]};
export type MonthlyUseStatus='NOT_STARTED'|'ACTIVE'|'PAUSED'|'RETURN_REVIEW'|'EXPIRED'|'EXHAUSTED';

function evidence(ok:unknown):asserts ok{
 ensure(ok,409,'MONTHLY_USE_SOURCE','请核对实车交还凭据、暂停审批以及用车时段的先后顺序');
}
function instant(at:Date){
 evidence(at instanceof Date&&Number.isFinite(+at));
 return +at;
}
function uniqueId(ids:Set<string>,id:string){
 evidence(typeof id==='string'&&id.trim().length&&id===id.trim()&&!ids.has(id));
 ids.add(id);
}

/** Cumulative milliseconds avoid rounding away the balance after several short pauses. */
export function monthlyUseBalance({months:term,asOf,periods}:MonthlyUseInput){
 const months=monthlyTermMonths(term),now=instant(asOf),totalMs=months*prepaidMonthMs;
 const segments=new Set<string>(),handovers=new Set<string>(),approvals=new Set<string>(),resolutions=new Set<string>();
 let usedMs=0,startedAt:Date|null=null,validUntil:Date|null=null;
 let previousEnd:number|null=null,inCustody=false,review=false;
 for(const p of periods){
  const start=instant(p.deliveredAt);
  evidence(!inCustody&&!review&&start<=now&&usedMs<totalMs&&(previousEnd===null||start>=previousEnd));
  uniqueId(segments,p.segmentId);
  uniqueId(handovers,p.deliveryHandoverId);
  if(!startedAt){
   startedAt=new Date(start);
   validUntil=annualExpiry(startedAt);
  }
  evidence(validUntil&&start<+validUntil);
  evidence((p.returnedAt==null)===(p.returnHandoverId==null));
  evidence((p.pauseApprovedAt==null)===(p.pauseApprovalId==null));
  if(p.pauseApprovedAt!=null){
   uniqueId(approvals,p.pauseApprovalId!);
   const approval=instant(p.pauseApprovedAt);
   evidence(approval>=start&&approval<=now);
  }
  const end=p.returnedAt==null?now:instant(p.returnedAt);
  evidence(end>=start&&end<=now);
  usedMs=Math.min(totalMs,usedMs+Math.min(end,+validUntil)-start);
  inCustody=p.returnedAt==null;
  if(p.providerSettlementId!=null){
   evidence(!inCustody);
   uniqueId(resolutions,p.providerSettlementId);
  }
  if(!inCustody){
   uniqueId(handovers,p.returnHandoverId!);
   previousEnd=end;
   // A settled provider return can resume separately from a customer-requested pause.
   review=end<+validUntil&&usedMs<totalMs&&!p.providerSettlementId&&(!p.pauseApprovedAt||+p.pauseApprovedAt>end);
  }
 }
 const expired=validUntil!==null&&now>=+validUntil;
 const expiredMs=expired?totalMs-usedMs:0;
 const remainingMs=totalMs-usedMs-expiredMs;
 const status:MonthlyUseStatus=!startedAt?'NOT_STARTED':review?'RETURN_REVIEW':expired?'EXPIRED':
  remainingMs===0?'EXHAUSTED':inCustody?'ACTIVE':'PAUSED';
 // The right boundary of a returned period belongs to the next period only if use actually continues.
 const startedMonths=status==='ACTIVE'?Math.floor(usedMs/prepaidMonthMs)+1:Math.ceil(usedMs/prepaidMonthMs);
 const currentMonthRemainingMs=Math.min(remainingMs,startedMonths*prepaidMonthMs-usedMs);
 return {months,status,startedAt,validUntil,inCustody,canResume:status==='PAUSED',totalMs,usedMs,remainingMs,
  expiredMs,startedMonths,currentMonthRemainingMs};
}

function amount(value:number){
 ensure(Number.isSafeInteger(value)&&value>=0&&value<=2147483647,409,'MONTHLY_AMOUNT','请核对月租、实收、减免及保证金金额');
 return value;
}
function minimumAmount(fee:number){
 ensure(amount(fee)>0,409,'MONTHLY_AMOUNT','签约主驾月费须大于零');
 return amount(fee*minimumPaidMonths);
}

export type MonthlyPaymentInput=MonthlyUseInput&{monthlyFeeAmount:number;paidSequences:readonly number[]};
/** Only net funded monthly rent belongs in paidSequences. A pause never creates a new bill by itself. */
export function monthlyPaymentPlan(input:MonthlyPaymentInput){
 const use=monthlyUseBalance(input),paid=[...input.paidSequences].sort((a,b)=>a-b);
 minimumAmount(input.monthlyFeeAmount);
 ensure(paid.length<=use.months&&paid.every((sequence,i)=>sequence===i+1),
  409,'MONTHLY_RENT_SOURCE','实收租金期次不连续、重复或超出订阅周期，请核对到账及退款记录');
 const prepaidRemainingMs=Math.min(use.remainingMs,Math.max(0,paid.length*prepaidMonthMs-use.usedMs));
 const open=use.remainingMs>0&&use.status!=='RETURN_REVIEW'&&paid.length<use.months;
 const requiredSequence=open&&!prepaidRemainingMs?paid.length+1:null;
 const requiredAmount=requiredSequence===null?0:input.monthlyFeeAmount;
 // Locate the original prepayment boundary even if already overdue. At an exact pause boundary
 // the next month becomes due only on resuming, never during the intervening idle time.
 let nextDueAt:Date|null=null;
 if(open&&use.status==='ACTIVE'&&use.validUntil){
  let coveredMs=paid.length*prepaidMonthMs;
  for(const {deliveredAt,returnedAt} of input.periods){
   const dueAt=+deliveredAt+coveredMs;
   if(!returnedAt||dueAt<+returnedAt){
    if(dueAt<+use.validUntil)nextDueAt=new Date(dueAt);
    break;
   }
   coveredMs-=+returnedAt-+deliveredAt;
  }
 }
 return {requiredSequence,requiredAmount,nextDueAt,prepaidRemainingMs};
}

export type MonthlyMaturityInput={
 months:number;monthlyFeeAmount:number;paidRentAmount:number;existingRentDebtAmount:number;
 commitmentCreditAmount?:number;depositAvailableAmount:number;otherDebtAmount?:number;
};

/** Amounts only. The settlement workflow verifies maturity, actual return, outstanding debts and prior execution. */
export function monthlyMaturitySettlement(i:MonthlyMaturityInput){
 const months=monthlyTermMonths(i.months),minimum=minimumAmount(i.monthlyFeeAmount);
 const paid=amount(i.paidRentAmount),credits=amount(i.commitmentCreditAmount??0);
 const rentDebt=amount(i.existingRentDebtAmount),other=amount(i.otherDebtAmount??0),deposit=amount(i.depositAvailableAmount);
 ensure(paid+credits+rentDebt<=months*i.monthlyFeeAmount,409,'MONTHLY_RENT_SOURCE','月租实收、历史欠租与减免合计超出订阅周期');
 const minimumShortfallAmount=Math.max(0,minimum-paid-credits);
 const chargeAmount=Math.max(0,minimumShortfallAmount-rentDebt);
 const existingDebtAmount=amount(rentDebt+other),totalDebtAmount=amount(existingDebtAmount+chargeAmount);
 const depositAppliedAmount=Math.min(totalDebtAmount,deposit);
 return {minimumShortfallAmount,chargeAmount,existingDebtAmount,totalDebtAmount,depositAppliedAmount,
  additionalPaymentAmount:totalDebtAmount-depositAppliedAmount,refundAmount:deposit-depositAppliedAmount};
}
