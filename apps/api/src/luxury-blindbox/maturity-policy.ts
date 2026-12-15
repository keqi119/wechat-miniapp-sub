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
export type MaturityAmounts=ReturnType<typeof drawMaturityAmounts>;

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
