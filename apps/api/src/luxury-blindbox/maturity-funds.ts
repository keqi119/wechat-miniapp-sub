import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {drawExitAmounts,drawMaturityAmounts,type MaturityAmounts} from './maturity-policy';

type Payment={paymentId:string;billId:string;amount:number;applied:number;returned:number;reserved:number;available:number};
export type MaturityPart={paymentId:string;billId:string;applyFen:number;refundFen:number};
const money=(v:number)=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647;

// Follow the order of payments on the confirmed statement. Each remaining
// cent can either cover the shortfall or be returned to its original payer.
export function splitDrawMaturityFunds(a:MaturityAmounts,rows:Payment[]):MaturityPart[]{
 const valid=(v:boolean)=>ensure(v,409,'DRAW_MATURITY_FUNDS','保证金与已确认的收款、冲抵或待退明细不一致');
 const {months,monthlyFen,paidMonths,usedMs,depositFen,depositReceivedFen,priorAppliedFen,priorReturnedFen,priorReservedFen}=a;
 const facts={months,monthlyFen,paidMonths,usedMs,depositFen,depositReceivedFen,priorAppliedFen,priorReturnedFen,priorReservedFen};
 const m=a.termination?.lastMonth;
 const verified=a.termination?drawExitAmounts(facts,a.termination.cause,m?{finalRentFen:m.finalRentFen,monthlyKm:m.monthlyKm,
  verifiedKm:m.verifiedKm,...(a.termination.cause==='VOLUNTARY_EXIT'?{}:{reviewedKm:m.allowanceKm})}:undefined)
  :drawMaturityAmounts(facts,a.excludedFen);
 valid(canonicalHash(a)===canonicalHash(verified));
 const sum=(field:'amount'|'applied'|'returned'|'reserved'|'available')=>rows.reduce((n,r)=>n+r[field],0);
 valid(rows.length>0&&sum('amount')===depositReceivedFen&&sum('applied')===priorAppliedFen&&
  sum('returned')===priorReturnedFen&&sum('reserved')===priorReservedFen&&sum('available')===a.availableFen);
 let due=a.depositUseFen;
 const seen=new Set<string>(),parts:MaturityPart[]=[];
 for(const r of rows){
  const {paymentId,billId,amount,applied,returned,reserved,available}=r;
  valid(!!paymentId&&!!billId&&!seen.has(paymentId)&&billId===rows[0].billId&&amount>0&&
   [amount,applied,returned,reserved,available].every(money)&&amount===available+applied+returned+reserved);
  seen.add(paymentId);
  if(!available)continue;
  const applyFen=Math.min(due,available);
  parts.push({paymentId,billId,applyFen,refundFen:available-applyFen});
  due-=applyFen;
 }
 valid(due===0&&parts.reduce((n,p)=>n+p.refundFen,0)===a.refundFen);
 return parts;
}
