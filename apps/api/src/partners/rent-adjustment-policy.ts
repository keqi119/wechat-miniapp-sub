import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import type {projectAdditional} from './rent-additional-policy';
import {commandFields} from './revenue-types';

const id=z.string().trim().min(1).max(128),digest=z.string().regex(/^[a-f0-9]{64}$/);
export const extraAdjustmentQuery=z.object({lineId:id}).strict();
export const extraAdjustmentInput=z.object({...commandFields,originalLineId:id,accountVersionId:id,
 statementHash:digest,sourceHash:digest}).strict();
export const extraAdjustmentType='C03_ADJUSTMENT';
export function extraAdjustmentKey(lineId:string){
 return canonicalHash({kind:extraAdjustmentType,originalLineId:lineId});
}
type Amounts=ReturnType<typeof projectAdditional>;
type Part={key:string;paidFen:number;refundFen:number;costFen:number};
const cents=(x:number)=>Number.isSafeInteger(x)&&x>=0&&x<=2147483647;
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'C04_ADJUSTMENT_SCOPE','请核对原指定账单、履约区间与累计核减明细');
}
function charges(a:Amounts,lines:Part[]){
 const keyed=new Map(lines.map(l=>[l.key,l]));
 valid(lines.length===keyed.size&&keyed.has('rent')&&keyed.has('service')&&
  lines.every(l=>['rent','service','transport'].includes(l.key)&&cents(l.paidFen)&&cents(l.costFen)&&cents(l.refundFen)&&
   l.paidFen>0&&l.paidFen===l.costFen+l.refundFen));
 valid([a.partnerReductionFen,a.partnerFen,a.platformFen,a.basisFen,a.cashFen].every(cents)&&
  a.receivedFen===keyed.get('rent')!.paidFen&&a.reductionFen===keyed.get('rent')!.refundFen&&a.basisFen===keyed.get('rent')!.costFen&&
  a.serviceFen===keyed.get('service')!.paidFen&&a.transportFen===(keyed.get('transport')?.paidFen??0)&&
  a.cashFen===a.receivedFen+a.serviceFen+a.transportFen&&a.depositFen===0&&a.minutes===null&&
  a.partnerFen+a.platformFen===a.basisFen&&a.partnerReductionFen<=a.reductionFen);
 return {service:keyed.get('service')!.refundFen,transport:keyed.get('transport')?.refundFen??0};
}

// Both allocations already reflect the signed rate and the original rounding.
// Subtract cumulative amounts to avoid allocating the same last cent twice.
export function designationDelta(a:Amounts,b:Amounts,previous:Part[],updated:Part[]){
 const old=charges(a,previous),next=charges(b,updated);
 valid(a.billId&&a.billId===b.billId&&a.cashFen===b.cashFen&&a.receivedFen===b.receivedFen&&
  a.serviceFen===b.serviceFen&&a.transportFen===b.transportFen&&a.intervals.length===1&&
  canonicalHash(a.intervals)===canonicalHash(b.intervals)&&a.partnerFen+a.partnerReductionFen===b.partnerFen+b.partnerReductionFen);
 const deltaFen=b.partnerFen-a.partnerFen,basisDeltaFen=b.basisFen-a.basisFen,platformDeltaFen=b.platformFen-a.platformFen;
 const serviceRefundFen=next.service-old.service,transportRefundFen=next.transport-old.transport;
 valid(serviceRefundFen>=0&&transportRefundFen>=0&&deltaFen<=0&&platformDeltaFen<=0&&basisDeltaFen===deltaFen+platformDeltaFen);
 return {previousFen:a.partnerFen,updatedFen:b.partnerFen,deltaFen,previousBasisFen:a.basisFen,
  updatedBasisFen:b.basisFen,basisDeltaFen,platformDeltaFen,serviceRefundFen,transportRefundFen};
}
