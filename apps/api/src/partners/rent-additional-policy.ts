import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {rotationUseChargeFen} from '../luxury-blindbox/rotation-pricing';
import type {RentDrive} from './rent-performance-policy';
import {allocateSubscriptionRent,refundSubscriptionRentAllocation} from './subscription-rent-allocation';

type Interval={startAt:number;endAt:number};
type Fee={key:string;paidFen:number;costFen:number;refundFen:number;disputedFen:number};
type Proof={billId:string;receiptHash:string;decisionHash:string;cashFen:number;depositFen:number};
export type SpecialReceipt=Proof&({kind:'DESIGNATION';lines:Fee[]}|{kind:'RETENTION';minutes:number;intervals:Interval[]});

export function additionalSource(value:unknown):asserts value{
 ensure(value,409,'C03_ADDITIONAL_SOURCE','请核对指定换用或留用的实车、确认单、原付款及结算明细');
}
const cents=(x:number)=>Number.isSafeInteger(x)&&x>=0&&x<=2147483647;
const digest=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const iso=(n:number)=>new Date(n).toISOString();

// A retention can have more than one signed interval. Gaps and excess time
// cannot increase the rental base, even if a separate late bill was paid.
export function retainedIntervals(d:RentDrive,terms:Interval[]){
 let prior=d.startAt+720*3600000;
 const rows:Interval[]=[];
 for(const {startAt,endAt} of terms){
  additionalSource(Number.isSafeInteger(startAt)&&Number.isSafeInteger(endAt)&&startAt>=prior&&endAt>startAt);
  if(startAt<d.endAt)rows.push({startAt,endAt:Math.min(endAt,d.endAt)});
  prior=endAt;
 }
 return rows;
}
export function projectAdditional(d:RentDrive,e:SpecialReceipt){
 additionalSource(d.mode==='REVENUE_SHARE'&&d.startAt<d.endAt&&digest(d.digest)&&e.billId&&digest(e.decisionHash)&&
  digest(e.receiptHash)&&cents(e.cashFen)&&cents(e.depositFen)&&cents(e.cashFen+e.depositFen));
 let receivedFen=0,reductionFen=0,serviceFen=0,transportFen=0,minutes:number|null=null;
 let windows:Interval[];
 if(e.kind==='DESIGNATION'){
  additionalSource(d.source==='DESIGNATED'&&!e.depositFen&&e.lines.every(l=>
   ['rent','service','transport'].includes(l.key)&&cents(l.paidFen)&&l.paidFen>0&&cents(l.costFen)&&cents(l.refundFen)&&
   l.disputedFen===0&&l.paidFen===l.costFen+l.refundFen));
  const byKey=new Map(e.lines.map(l=>[l.key,l]));
  const rent=byKey.get('rent'),service=byKey.get('service');
  additionalSource(rent&&service&&byKey.size===e.lines.length&&e.cashFen===e.lines.reduce((n,l)=>n+l.paidFen,0));
  receivedFen=rent.paidFen;reductionFen=rent.refundFen;
  serviceFen=service.paidFen;transportFen=byKey.get('transport')?.paidFen??0;
  windows=[{startAt:d.startAt,endAt:d.endAt}];
 }else{
  additionalSource(e.kind==='RETENTION'&&d.source==='DRAW'&&e.intervals.length);
  windows=retainedIntervals(d,e.intervals);
  const ms=windows.reduce((n,w)=>n+(w.endAt-w.startAt),0);
  additionalSource(ms>0&&canonicalHash(windows)===canonicalHash(e.intervals)&&e.minutes===ms/60000);
  minutes=e.minutes;receivedFen=rotationUseChargeFen(ms);
  additionalSource(receivedFen>0&&receivedFen===e.cashFen+e.depositFen);
 }
 const original=allocateSubscriptionRent({
  allocationId:canonicalHash({bill:e.billId,assignment:d.id,receipt:e.receiptHash}),orderId:d.orderId,
  customerId:d.customerId,sourceLineId:e.billId+'/rent',paymentId:e.receiptHash,
  feeKind:e.kind==='DESIGNATION'?'BLIND_BOX_DESIGNATION':'BLIND_BOX_RETENTION_RENT',
  period:{id:e.billId,startAt:windows[0].startAt,endAt:windows[windows.length-1].endAt},
  receivedAmountFen:receivedFen,targetAssignmentId:d.id,assignments:[d]});
 const row=original.rows[0];
 additionalSource(original.rows.length===1&&row.assignmentId===d.id&&row.amountFen===receivedFen);
 // Use the latest approved cumulative reduction once. A bank refund performs
 // that obligation, it is not a second revision to the rental charge.
 const correction=reductionFen?refundSubscriptionRentAllocation(original,{refundId:e.decisionHash,amountFen:reductionFen,
  priorRefunds:[],targets:[{allocationKey:row.key,amountFen:reductionFen}]}):null;
 const basisFen=receivedFen-reductionFen,partnerReductionFen=correction?-correction.partnerAmountFen:0;
 const partnerFen=row.partnerAmountFen-partnerReductionFen;
 const line={billId:e.billId,receivedFen,cashFen:e.cashFen,depositFen:e.depositFen,serviceFen,transportFen,
  reductionFen,basisFen,partnerReductionFen,partnerFen,platformFen:basisFen-partnerFen,minutes,
  intervals:windows.map(w=>({from:iso(w.startAt),to:iso(w.endAt)}))};
 const sourceHash=canonicalHash({policy:'C03_ADDITIONAL_V1',kind:e.kind,drive:d.digest,agreementVersionId:d.agreementVersionId,
  vehicleId:d.vehicleId,ownerId:d.ownerId,orderId:d.orderId,partnerRateBps:d.partnerRateBps,assignmentId:d.id,
  payment:e.receiptHash,decision:e.decisionHash,line});
 return {...line,sourceHash};
}
