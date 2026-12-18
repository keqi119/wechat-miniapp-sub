import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {ensure} from '../common/errors';
import {monthlyBillingPolicy} from '../luxury-maincar/monthly-version';
const amount=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
export function accidentChargeAmount(assessmentAmount:number,loss:'REPAIRABLE'|'TOTAL_LOSS',responsible:boolean,sameLossRecoveredAmount:number){
 ensure(amount(assessmentAmount)&&assessmentAmount>0&&amount(sameLossRecoveredAmount)&&responsible===true&&['REPAIRABLE','TOTAL_LOSS'].includes(loss),409,'ACCIDENT_SOURCE_REQUIRED','须提供本次有责事故定损及责任依据，正常磨损不计费');
 const grossAmount=Number((BigInt(assessmentAmount)*3000n+5000n)/10000n);ensure(sameLossRecoveredAmount<=grossAmount,409,'ACCIDENT_RECOVERY_LIMIT');
 return {kind:loss==='TOTAL_LOSS'?'REPLACEMENT_LOSS':'ACCELERATED_DEPRECIATION',assessmentAmount,rateBasisPoints:3000,grossAmount,sameLossRecoveredAmount,amount:grossAmount-sameLossRecoveredAmount};
}
export function severeBreachCharge(monthlyFeeAmount:number){ensure(amount(monthlyFeeAmount)&&monthlyFeeAmount>0&&monthlyFeeAmount<=Math.floor(2147483647/2),409,'BREACH_AMOUNT_INVALID');return monthlyFeeAmount*2;}
// Called after subscriptionSource has verified the signed order and its subscription snapshot.
export function isR4BreachOrder(order:any):boolean{
 return hasMainCarBundle(order?.finalPlanSnapshot?.mainCarSnapshot?.documentRelease);
}
export function breachCalculation(order:any,subscription:any){
 const {monthlyFeeAmount,depositRequiredAmount}=subscription;
 if(!isR4BreachOrder(order))return {monthlyFeeAmount,months:2,amount:severeBreachCharge(monthlyFeeAmount)};
 const main=order.finalPlanSnapshot.mainCarSnapshot;
 const {depositAmount,termDepositAmounts,months}=main;
 const matchesSource=termDepositAmounts===undefined
  ?main.depositKind!=='FIXED'&&depositAmount===severeBreachCharge(monthlyFeeAmount)
  :main.billingPolicy===monthlyBillingPolicy&&main.depositKind==='FIXED'&&[3,6,12].includes(months)&&
   months===subscription.availableMonths&&monthlyFeeAmount===main.monthlyFeeAmount&&
   main.termMonthlyFees?.[months]===monthlyFeeAmount&&termDepositAmounts?.[months]===depositAmount;
 ensure(amount(depositAmount)&&depositAmount>0&&depositAmount===depositRequiredAmount&&matchesSource,
  409,'BREACH_DEPOSIT_SOURCE','须核对已签合同中的履约保证金固定金额');
 return {basis:'R4_SIGNED_DEPOSIT',depositAmount,amount:depositAmount};
}
export function claimDuplicateFilter(order:any,kind:string,eventKey:string){
 // The order lock serializes all proposals, including those referring to a different termination.
 return {orderId:order.id,kind,...(kind==='SERIOUS_BREACH'&&isR4BreachOrder(order)?{}:{eventKey})};
}
export function ordinaryBreachElapsed(dueAt:number,at:number){ensure(Number.isSafeInteger(dueAt)&&Number.isSafeInteger(at)&&at>=dueAt,409,'BREACH_TIME_INVALID');return at-dueAt>72*3600000;}
