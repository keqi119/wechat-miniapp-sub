import {validTermFees,validTermDeposits,type TermMonthlyFees} from './term-pricing.ts';

export type PrepaidSource = {
  schema?:string;
  billingPolicy?:string;
  documentRelease?:string;
  monthlyTermsText?:string;
  snapshotHash?:string;
  firstMonthRentFen?:number;
  termMonthlyFees?:TermMonthlyFees|null;
  termDepositAmounts?:TermMonthlyFees|null;
  requestedMonths?:number;
  months:number;
  minimumTermMonths?:number;
  minimumSegmentMonths?:number;
  validityMonths?:number;
  monthlyFeeAmount:number;
  depositKind?:string;
  depositAmount:number;
};

type PrepaidReview =
  | {ok:false;message:string}
  | {ok:true;months:3|6|12;days:number;firstMonthRentFen:number;depositAmount:number;termsText?:string};

export const monthlyBillingPolicy='MAINCAR_30D_PREPAID_V1';

// Only the frozen billing policy distinguishes monthly payment from older R4 applications.
export function prepaidTerms(source?:PrepaidSource,months=source?.requestedMonths):PrepaidReview|undefined{
  if(source?.billingPolicy==null)return;
  if(source.billingPolicy!==monthlyBillingPolicy||source.schema!=='LUXURY_MAINCAR_SEGMENTED_V1'||(source.minimumSegmentMonths!=null&&source.minimumSegmentMonths!==0))
    return {ok:false,message:'主驾计费版本与合同不匹配，请重新读取申请并核对文书版本。'};
  if((months!==3&&months!==6&&months!==12)||months!==source.months||source.minimumTermMonths!==3||(source.validityMonths!=null&&source.validityMonths!==12))
    return {ok:false,message:'订阅周期或最低付费期限异常，请核对客户选择的 3、6 或 12 个月周期。'};
  const {firstMonthRentFen,monthlyFeeAmount,depositAmount}=source;
  if(!validTermFees(source.termMonthlyFees)||source.termMonthlyFees[months]!==monthlyFeeAmount)
    return {ok:false,message:'锁定月费与客户所选周期不一致，请重新读取申请并核对定价版本。'};
  if(!Number.isSafeInteger(firstMonthRentFen)||firstMonthRentFen!==monthlyFeeAmount||monthlyFeeAmount<=0)
    return {ok:false,message:'首月租金缺失或与锁定月费不符，请重新读取申请并核对报价。'};
  const deposits=source.termDepositAmounts;
  if(!Number.isSafeInteger(depositAmount)||(deposits!=null?
    source.depositKind!=='FIXED'||!validTermDeposits(source.termMonthlyFees,deposits)||depositAmount!==deposits[months]:
    source.depositKind!=='TWO_MONTHS'||depositAmount!==monthlyFeeAmount*2))
    return {ok:false,message:'履约保证金与所选周期的锁定金额不符，请重新读取申请并核对报价。'};
  return {ok:true,months,days:months*30,firstMonthRentFen,depositAmount,termsText:typeof source.monthlyTermsText==='string'?source.monthlyTermsText:undefined};
}

export function reviewedPrepaidTerms(source?:PrepaidSource,plan?:{months?:number;monthlyFeeAmount?:number;depositAmount?:number}){
  const terms=prepaidTerms(source);
  if(terms?.ok&&plan&&(plan.months!==terms.months||plan.monthlyFeeAmount!==terms.firstMonthRentFen||plan.depositAmount!==terms.depositAmount))
    return {ok:false as const,message:'候选方案与申请的订阅周期、月费或保证金不一致，请刷新并重新生成方案。'};
  return terms;
}
