import {canonicalHash} from '../customers/types';
import {monthlyTermMonths,prepaidMonthMs,type MonthlyUsePeriod} from '../luxury-subscription/monthly-policy';
import {overlaps,type RentDrive} from './rent-performance-policy';
import {allocateSubscriptionRent} from './subscription-rent-allocation';
import {monthSource,type BaseRentFunds} from './rent-service-funds';
export {paidBaseRent} from './rent-service-funds';

type Period=Pick<MonthlyUsePeriod,'segmentId'|'deliveredAt'|'returnedAt'>;
type Slot={segmentId:string;start:number;end:number;offset:number;returned:boolean};
export type ServiceSupply={drive:RentDrive;rounding:'LARGEST_REMAINDER'|'AS_SIGNED'|null;partialReceipt:'SOURCE_LINE'|'AS_SIGNED'|null};
type Line={assignmentId:string;vehicleId:string;agreementVersionId:string;ownerId:string;source:RentDrive['source'];
 mode:RentDrive['mode'];partnerRateBps:number|null;from:string;to:string;durationMs:number;digest:string;
 basisFen:number;partnerFen:number;platformFen:number};
export type ServiceMonthState='READY'|'INCOMPLETE'|'HANDOVER'|'FUNDS'|'AGREEMENT'|'PARTIAL';
type MonthInput={orderId:string;customerId:string;subscriptionId:string;month:number;clock:Slot[];funds:BaseRentFunds;supplies:ServiceSupply[]};
const iso=(ms:number)=>new Date(ms).toISOString();
const cumulativeEnd=(s:Slot)=>s.offset+s.end-s.start;
export function segmentClock(rows:readonly Period[],expiry:Date,term:number,asOf:number){
 const max=monthlyTermMonths(term)*prepaidMonthMs;
 let offset=0,prior=0;
 const ids=new Set<string>(),result:Slot[]=[];
 for(const row of rows){
  const start=+row.deliveredAt,end=row.returnedAt?+row.returnedAt:asOf;
  monthSource(row.segmentId&&!ids.has(row.segmentId)&&start>=prior&&end>=start&&end<=asOf&&start<+expiry&&offset<max);
  ids.add(row.segmentId);
  const limit=Math.min(end,+expiry,start+max-offset);
  result.push({segmentId:row.segmentId,start,end:limit,offset,returned:!!row.returnedAt});
  prior=row.returnedAt?end:Infinity;offset+=limit-start;
 }
 return result;
}

export function serviceMonthsTouched(clock:Slot[],v:RentDrive){
 const s=clock.find(x=>x.segmentId===v.segmentId);
 monthSource(s&&s.start<=v.startAt&&v.endAt>v.startAt);
 const start=s.offset+v.startAt-s.start,end=s.offset+Math.min(v.endAt,s.end)-s.start;
 if(end<=start)return [];
 const months:number[]=[];
 for(let n=Math.floor(start/prepaidMonthMs)+1;n<=Math.ceil(end/prepaidMonthMs);n++)months.push(n);
 return months;
}

export function serviceSlots(clock:Slot[],months:number[]){
 return clock.flatMap(s=>months.flatMap(m=>{
  const start=Math.max(s.start,s.start+(m-1)*prepaidMonthMs-s.offset);
  const end=Math.min(s.end,s.start+m*prepaidMonthMs-s.offset);
  return end>start?[{start,end}]:[];
 }));
}

// Map actual custody to a cumulative service clock. Never display these offsets
// as wall-clock dates. The verified original interval remains on every row.
type CalendarPeriod={offset:number;basis:{rule:'R4_DRAW_CALENDAR';from:string;to:string;billingMs:number}};
export function projectServiceMonth({orderId,customerId,subscriptionId,month,clock,funds,supplies}:MonthInput,calendar?:CalendarPeriod){
 monthSource(orderId&&customerId&&subscriptionId&&Number.isInteger(month)&&month>=1&&month<=12);
 const duration=calendar?.basis.billingMs??prepaidMonthMs,start=calendar?.offset??(month-1)*duration,end=start+duration;
 monthSource(Number.isSafeInteger(duration)&&duration>0&&Number.isSafeInteger(start)&&start>=0);
 const elapsed=clock.length?cumulativeEnd(clock[clock.length-1]):0;
 const slots=clock.filter(s=>s.offset<end&&cumulativeEnd(s)>start);
 const summary={month,billId:funds.billId,billSequence:funds.billSequence,grossFen:funds.grossFen,
  cashFen:funds.cashFen,depositFen:funds.depositFen,usedMs:Math.max(0,Math.min(end,elapsed)-start)};
 function outcome(state:ServiceMonthState,coveredMs:number,lines:Line[]=[]){
  const data={...summary,state,coveredMs,lines};
  return {...data,sourceHash:canonicalHash({schema:calendar?'DRAW_SERVICE_MONTH_C03_V1':'SERVICE_MONTH_C03_V1',...(calendar?{period:calendar.basis}:{}),subscriptionId,orderId,customerId,
   data,payments:funds.payments})};
 }
 monthSource(!overlaps(supplies.map(x=>x.drive)).size);
 const selected=supplies.flatMap(supply=>{
  const v=supply.drive;
  monthSource(v.orderId===orderId&&v.customerId===customerId&&v.endAt>v.startAt);
  const slot=clock.find(s=>s.segmentId===v.segmentId);
  monthSource(slot&&v.startAt>=slot.start);
  if(!slots.includes(slot))return [];
  const left=Math.max(v.startAt,slot.start+start-slot.offset),right=Math.min(v.endAt,slot.end,slot.start+end-slot.offset);
  if(left>=right)return [];
  return [{supply,left,right,projected:{...v,startAt:slot.offset+left-slot.start,endAt:slot.offset+right-slot.start}}];
 }).sort((a,b)=>a.left-b.left);
 const covered=selected.reduce((n,r)=>n+r.right-r.left,0);
 if(elapsed<end)return outcome('INCOMPLETE',covered);
 if(covered!==duration)return outcome('HANDOVER',covered);
 if(!funds.verified)return outcome('FUNDS',covered);
 const paid=funds.cashFen+funds.depositFen;
 if(selected.some(r=>r.projected.mode==='REVENUE_SHARE'&&r.supply.rounding!=='LARGEST_REMAINDER'))
  return outcome('AGREEMENT',covered);
 if(paid!==funds.grossFen&&(selected.length!==1||selected[0].supply.partialReceipt!=='SOURCE_LINE'))
  return outcome('PARTIAL',covered);
 const result=allocateSubscriptionRent({allocationId:canonicalHash({subscriptionId,billId:funds.billId,month}),
  customerId,orderId,feeKind:'BASE_RENT',paymentId:canonicalHash(funds.payments),sourceLineId:funds.billId,
  receivedAmountFen:paid,period:{id:subscriptionId+'/'+month,startAt:start,endAt:end},assignments:selected.map(x=>x.projected)});
 monthSource(result.rows.length===selected.length&&!result.unallocatedAmountFen);
 const lines:Line[]=result.rows.map((row,i)=>{
  const {left,right,supply:{drive:d}}=selected[i];
  monthSource(d.id===row.assignmentId&&row.durationMs===right-left);
  return {assignmentId:d.id,ownerId:d.ownerId,vehicleId:d.vehicleId,agreementVersionId:d.agreementVersionId,
   mode:d.mode,source:d.source,digest:d.digest,partnerRateBps:d.partnerRateBps,from:iso(left),to:iso(right),
   durationMs:row.durationMs,basisFen:row.amountFen,partnerFen:row.partnerAmountFen,platformFen:row.platformAmountFen};
 });
 return outcome('READY',covered,lines);
}
