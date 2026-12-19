import {ensure} from '../common/errors';
import {flexMillis,flexTerms} from './flex-policy';

const money=(v:number)=>Number.isSafeInteger(v)&&v>=0&&v<=2_147_483_647;
export interface MaturityFacts{
 months:number;monthlyFen:number;paidMonths:number;usedMs:number;
 depositFen:number;depositReceivedFen:number;priorAppliedFen:number;priorReturnedFen:number;priorReservedFen:number;
}

// The three-month promise is a floor for the whole agreement. Do not rebill
// elapsed time or turn unused months of a longer tier into a receivable.
export function drawMaturityAmounts(f:MaturityFacts,excludedFen:number){
 const {months,usedMs,paidMonths,monthlyFen,depositFen,depositReceivedFen,priorAppliedFen,priorReturnedFen,priorReservedFen}=f;
 const minimumFen=flexTerms(months).minimumMonths*monthlyFen,paidRentFen=monthlyFen*paidMonths;
 const availableFen=depositReceivedFen-priorAppliedFen-priorReturnedFen-priorReservedFen;
 const outstandingFen=Math.max(0,minimumFen-paidRentFen);
 ensure([monthlyFen,minimumFen,paidRentFen,depositFen,depositReceivedFen,priorAppliedFen,priorReturnedFen,priorReservedFen,
  availableFen,excludedFen].every(money)&&monthlyFen>0&&depositFen>0&&depositReceivedFen===depositFen&&
  Number.isSafeInteger(usedMs)&&usedMs>0&&paidMonths===Math.ceil(usedMs/flexMillis.period)&&paidMonths<=months,
  409,'DRAW_MATURITY_FUNDS','请先核实已付订阅月、实际交还及保证金收退款');
 ensure(excludedFen<=outstandingFen,409,'DRAW_MATURITY_EXCLUSION','免计金额不能超过尚未履行的最低承诺');
 const chargeFen=outstandingFen-excludedFen,depositUseFen=Math.min(chargeFen,availableFen);
 return {...f,minimumFen,paidRentFen,outstandingFen,availableFen,excludedFen,chargeFen,depositUseFen,
  refundFen:availableFen-depositUseFen,balanceDueFen:chargeFen-depositUseFen,
  expiredMs:months*flexMillis.period-usedMs,paidExpiredMs:paidMonths*flexMillis.period-usedMs};
}
export const exitCauses=['VOLUNTARY_EXIT','PROVIDER_EXIT','STATUTORY_EXIT'] as const;
export type ExitCause=typeof exitCauses[number];
export const isExit=(v:unknown):v is ExitCause=>exitCauses.some(c=>c===v);

// Explicit whole-order cancellation after an actual return. The deposit is
// accounted for separately. Never post the maturity shortfall on top.
type ExitMonth={finalRentFen:number;monthlyKm:number;verifiedKm:number;reviewedKm?:number};
export function voluntaryAllowance(monthlyKm:number,usedMs:number){
 ensure(money(monthlyKm)&&monthlyKm>0&&Number.isSafeInteger(usedMs)&&usedMs>0&&usedMs<flexMillis.period,
  409,'DRAW_EXIT_REVIEW','请核对原签里程及末月实际用车时长');
 const period=BigInt(flexMillis.period);
 return Number((BigInt(monthlyKm)*BigInt(usedMs)+period-1n)/period);
}
export function drawExitAmounts(f:MaturityFacts,cause:ExitCause,review?:ExitMonth){
 const base=drawMaturityAmounts(f,0);
 const voluntary=cause==='VOLUNTARY_EXIT';
 ensure(isExit(cause)&&base.expiredMs>0&&!!review===(base.paidExpiredMs>0),409,'DRAW_EXIT_REVIEW','请核对整体解除原因与末月实际履行费用');
 let lastMonth:{finalRentFen:number;monthlyKm:number;verifiedKm:number;usedMs:number;allowanceKm:number}|undefined;
 if(review){
  const {finalRentFen,monthlyKm,reviewedKm,verifiedKm}=review,usedMs=flexMillis.period-base.paidExpiredMs;
  ensure(money(finalRentFen)&&finalRentFen<=f.monthlyFen&&money(verifiedKm)&&money(monthlyKm)&&monthlyKm>0&&
   (voluntary?reviewedKm===undefined:reviewedKm!==undefined&&money(reviewedKm)&&reviewedKm<=monthlyKm),
   409,'DRAW_EXIT_REVIEW','请按解除确认单核对末月有效租金和里程依据');
  const allowanceKm=voluntary?voluntaryAllowance(monthlyKm,usedMs):reviewedKm!;
  lastMonth={finalRentFen,monthlyKm,verifiedKm,usedMs,allowanceKm};
 }
 const rentRefundFen=lastMonth?f.monthlyFen-lastMonth.finalRentFen:0;
 const validRentFen=base.paidRentFen-rentRefundFen,outstandingFen=Math.max(0,base.minimumFen-validRentFen);
 const chargeFen=voluntary?Math.min(f.monthlyFen,outstandingFen):0;
 return {...base,termination:{cause,endedMs:base.expiredMs,validRentFen,rentRefundFen,...(lastMonth?{lastMonth}:{})},
  expiredMs:0,outstandingFen,excludedFen:outstandingFen,chargeFen,depositUseFen:0,balanceDueFen:chargeFen,refundFen:base.availableFen};
}
export type MaturityAmounts=ReturnType<typeof drawMaturityAmounts>&{termination?:ReturnType<typeof drawExitAmounts>['termination']};

const blockers={TERM:'尚未到期或用完权益',RETURN:'需核对最后一次实际收车',RENEWAL:'续月订单尚待核销',
 ACCOUNT:'其他收付或冲抵尚待核对',FUNDS:'需核对已付租金与实际用车',SUPPLY:'需核实供方原因影响的时段'};
export function maturityReadiness(i:{state:string;received:boolean;openAdvance:boolean;otherPending:boolean;
 unpaidUsedMs:number;unverifiedSupply:boolean}){
 const reasons:(keyof typeof blockers)[]=[];
 if(i.state!=='USED'&&i.state!=='EXPIRED')reasons.push('TERM');
 if(!i.received)reasons.push('RETURN');
 if(i.openAdvance)reasons.push('RENEWAL');
 if(i.otherPending)reasons.push('ACCOUNT');
 if(i.unpaidUsedMs)reasons.push('FUNDS');
 if(i.unverifiedSupply)reasons.push('SUPPLY');
 return reasons;
}
export const maturityBlocker=(k:keyof typeof blockers)=>blockers[k];
