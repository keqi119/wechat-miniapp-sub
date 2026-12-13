import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {fixedRentMonthBounds} from './fixed-rent-window';
import {commandFields} from './revenue-types';
import type {BaseRentFunds} from './rent-service-funds';

const id=z.string().trim().min(1).max(128);
const item=z.object({vehicleId:id,agreementVersionId:id,assignmentId:id,month:z.number().int().min(1).max(12),
 sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type BaseItem=z.infer<typeof item>;
export const baseDraftInput=z.object({...commandFields,accountVersionId:id,items:z.array(item).min(1).max(20)}).strict();
export const baseClaimType='C03_BASE';

// The claim identifies a bill and a supplying vehicle under one signed
// agreement. Its entry point, receipt revision and draft number can all change.
export function baseClaimKey({billId,vehicleId,agreementVersionId}:{billId:string;vehicleId:string;agreementVersionId:string}){
 return canonicalHash({kind:baseClaimType,billId,vehicleId,agreementVersionId});
}

type Posting={state:'CHECK'}|{state:'OPEN'|'ELIGIBLE';month:string};
type Amounts=Pick<BaseRentFunds,'grossFen'|'cashFen'|'depositFen'>;
export function postingMonth(m:Amounts,events:BaseRentFunds['payments'],now:number):Posting{
 const check={state:'CHECK'} as const;
 if(![m.grossFen,m.cashFen,m.depositFen].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647)||
  !m.grossFen||m.cashFen+m.depositFen!==m.grossFen||!events.length||!Number.isFinite(now))return check;
 const seen=new Set<string>();
 let cash=0,applied=0,month='';
 for(const e of events){
  const at=Date.parse(e.occurredAt),key=e.kind+'/'+e.id;
  if(!Number.isSafeInteger(e.amountFen)||e.amountFen<=0||e.amountFen>m.grossFen||!e.id||!e.paymentId||seen.has(key)||
   !/^[a-f0-9]{64}$/.test(e.sourceHash)||!(at>0&&at<=now))return check;
  seen.add(key);
  const actual=new Date(at+28800000).toISOString().slice(0,7);
  // No arbitrary priority between multiple receipt months. A split requires
  // an agreed attribution of the receipts to the underlying periods.
  if(month&&actual!==month)return check;
  month=actual;
  if(e.kind==='CASH')cash+=e.amountFen;
  else if(e.kind==='APPLIED_DEPOSIT')applied+=e.amountFen;
  else return check;
 }
 if(cash!==m.cashFen||applied!==m.depositFen)return check;
 return {state:now>=fixedRentMonthBounds(month).end?'ELIGIBLE':'OPEN',month};
}
