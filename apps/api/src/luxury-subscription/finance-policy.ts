import {ensure} from '../common/errors';
export type SubscriptionSettlementKind='MATURITY'|'VOLUNTARY_TERMINATION'|'PROVIDER_TERMINATION'|'MINIMUM_FULFILLED'|'CUSTOMER_BREACH';
export function subscriptionSettlementAmounts(i:{kind:SubscriptionSettlementKind;monthlyFeeAmount:number;minimumPaidMonths:number;paidRentAmount:number;commitmentCreditAmount?:number;remainingUnperformedRentAmount:number;depositAvailableAmount:number;priorTerminal:boolean;breachChargeAmount?:number;signedDepositAmount?:number}){
 for(const v of [i.monthlyFeeAmount,i.minimumPaidMonths,i.paidRentAmount,i.commitmentCreditAmount??0,i.remainingUnperformedRentAmount,i.depositAvailableAmount])ensure(Number.isSafeInteger(v)&&v>=0&&v<=2147483647,409,'SEGMENTED_AMOUNT_INVALID');
 ensure(i.monthlyFeeAmount>0&&i.minimumPaidMonths===3&&!i.priorTerminal,409,'SUBSCRIPTION_ALREADY_SETTLED','同一剩余承诺不能重复结算');
 const minimum=BigInt(i.monthlyFeeAmount)*BigInt(i.minimumPaidMonths);ensure(minimum<=2147483647n,409,'SEGMENTED_AMOUNT_OVERFLOW');
 const minimumShortfallAmount=Math.max(0,Number(minimum)-i.paidRentAmount-(i.commitmentCreditAmount??0));
 ensure(['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED','CUSTOMER_BREACH'].includes(i.kind),409,'SUBSCRIPTION_SETTLEMENT_KIND');
 if(i.kind==='CUSTOMER_BREACH'){
  const limit=i.signedDepositAmount===undefined?i.monthlyFeeAmount*2:i.signedDepositAmount;
  ensure(Number.isSafeInteger(limit)&&limit>0&&limit<=2147483647&&Number.isSafeInteger(i.breachChargeAmount)&&
   i.breachChargeAmount!>=0&&i.breachChargeAmount!<=limit,409,'BREACH_CLAIM_REQUIRED');
 }
 const compensationAmount=i.kind==='CUSTOMER_BREACH'?i.breachChargeAmount!:i.kind==='VOLUNTARY_TERMINATION'?Math.min(i.monthlyFeeAmount,i.remainingUnperformedRentAmount):0;
 const chargeAmount=i.kind==='MATURITY'?minimumShortfallAmount:compensationAmount;
 const depositAppliedAmount=Math.min(chargeAmount,i.depositAvailableAmount);
 return {minimumShortfallAmount,compensationAmount,chargeAmount,depositAppliedAmount,additionalPaymentAmount:chargeAmount-depositAppliedAmount,refundAmount:i.depositAvailableAmount-depositAppliedAmount,refundWorkingDays:7};
}
