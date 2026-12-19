import {canonicalHash} from '../customers/types';
import {roundedFen} from '../luxury-scenarios/pricing-types';
import {monthlyTermMonths,prepaidMonthMs,type MonthlyUsePeriod} from '../luxury-subscription/monthly-policy';
import {overlaps,type RentDrive} from './rent-performance-policy';
import {allocateSubscriptionRent} from './subscription-rent-allocation';
import {monthSource,type BaseRentFunds} from './rent-service-funds';
export {paidBaseRent} from './rent-service-funds';

type Period=Pick<MonthlyUsePeriod,'segmentId'|'deliveredAt'|'returnedAt'>;
type Slot={segmentId:string;start:number;end:number;offset:number;returned:boolean;periodMs?:number};
export type ServiceSupply={drive:RentDrive;rounding:'LARGEST_REMAINDER'|'AS_SIGNED'|null;partialReceipt:'SOURCE_LINE'|'AS_SIGNED'|null};
type Line={assignmentId:string;vehicleId:string;agreementVersionId:string;ownerId:string;source:RentDrive['source'];
 mode:RentDrive['mode'];partnerRateBps:number|null;from:string;to:string;durationMs:number;digest:string;
 basisFen:number;partnerFen:number;platformFen:number};
export type ServiceMonthState='READY'|'INCOMPLETE'|'HANDOVER'|'FUNDS'|'AGREEMENT'|'PARTIAL';
export type DrawTerminal={line?:undefined;kind:'EXIT'|'EXPIRED';usedMs:number;returnedFen:number;postHash:string;proofHash:string};
export type MainTerminal=Omit<DrawTerminal,'line'>&{line:'MAINCAR'};
type TerminalBreakdown={line?:'MAINCAR'}&Pick<DrawTerminal,'kind'|'postHash'|'returnedFen'>&{
 netFen:number;eligibleFen:number|null;excludedFen:number|null;
};
type MonthInput={orderId:string;customerId:string;subscriptionId:string;month:number;clock:Slot[];funds:BaseRentFunds;supplies:ServiceSupply[];terminal?:DrawTerminal|MainTerminal};
const iso=(ms:number)=>new Date(ms).toISOString();
const cumulativeEnd=(s:Slot)=>s.offset+s.end-s.start;
export function segmentClock(rows:readonly Period[],expiry:Date,term:number,asOf:number){
 return elapsedClock(rows,expiry,monthlyTermMonths(term),prepaidMonthMs,asOf);
}

// The contract supplies its own term, expiry and duration. Only the arithmetic
// over already verified, half-open delivery intervals is shared.
export function elapsedClock(rows:readonly Period[],expiry:Date,term:number,periodMs:number,asOf:number){
 const max=term*periodMs;
 monthSource(Number.isSafeInteger(max)&&max>0&&Number.isSafeInteger(term)&&term>=1&&term<=12&&
  Number.isSafeInteger(periodMs)&&periodMs>0&&Number.isSafeInteger(+expiry)&&Number.isSafeInteger(asOf));
 let offset=0,prior=0;
 const ids=new Set<string>(),result:Slot[]=[];
 for(const row of rows){
  const start=+row.deliveredAt,end=row.returnedAt?+row.returnedAt:asOf;
  monthSource(row.segmentId&&!ids.has(row.segmentId)&&start>=prior&&end>=start&&end<=asOf&&start<+expiry&&offset<max);
  ids.add(row.segmentId);
  const limit=Math.min(end,+expiry,start+max-offset);
  result.push({segmentId:row.segmentId,start,end:limit,offset,periodMs,returned:!!row.returnedAt});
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
 const duration=s.periodMs??prepaidMonthMs;
 for(let n=Math.floor(start/duration)+1;n<=Math.ceil(end/duration);n++)months.push(n);
 return months;
}

export function serviceSlots(clock:Slot[],months:number[]){
 return clock.flatMap(s=>months.flatMap(m=>{
  const duration=s.periodMs??prepaidMonthMs;
  const start=Math.max(s.start,s.start+(m-1)*duration-s.offset);
  const end=Math.min(s.end,s.start+m*duration-s.offset);
  return end>start?[{start,end}]:[];
 }));
}

// Map actual custody to a cumulative service clock. Never display these offsets
// as wall-clock dates. The verified original interval remains on every row.
type CalendarPeriod={offset:number;basis:{rule:'R4_DRAW_CALENDAR';from:string;to:string;billingMs:number}};
export function projectServiceMonth({orderId,customerId,subscriptionId,month,clock,funds,supplies,terminal}:MonthInput,calendar?:CalendarPeriod){
 monthSource(orderId&&customerId&&subscriptionId&&Number.isInteger(month)&&month>=1&&month<=12);
 const duration=calendar?.basis.billingMs??clock[0]?.periodMs??prepaidMonthMs,start=calendar?.offset??(month-1)*duration,end=start+duration;
 monthSource(Number.isSafeInteger(duration)&&duration>0&&Number.isSafeInteger(start)&&start>=0);
 const elapsed=clock.length?cumulativeEnd(clock[clock.length-1]):0;
 const slots=clock.filter(s=>s.offset<end&&cumulativeEnd(s)>start);
 const summary={month,billId:funds.billId,billSequence:funds.billSequence,grossFen:funds.grossFen,
  cashFen:funds.cashFen,depositFen:funds.depositFen,usedMs:Math.max(0,Math.min(end,elapsed)-start)};
 // A short service month is final only after the verified handback,
 // customer confirmation, cash reconciliation and order closure.
 const net=funds.cashFen-(terminal?.returnedFen??0);
 if(terminal){
  monthSource(!calendar&&duration===prepaidMonthMs&&clock.every(s=>s.returned)&&
   (terminal.kind==='EXIT'||terminal.kind==='EXPIRED'&&terminal.returnedFen===0)&&
   [terminal.postHash,terminal.proofHash].every(d=>/^[a-f0-9]{64}$/.test(d))&&
   Number.isSafeInteger(terminal.usedMs)&&terminal.usedMs>0&&terminal.usedMs<duration&&
   elapsed===start+terminal.usedMs&&Number.isSafeInteger(terminal.returnedFen)&&terminal.returnedFen>=0&&
   terminal.returnedFen<=funds.grossFen);
  monthSource(terminal.line===undefined||terminal.line==='MAINCAR');
  if(terminal.line==='MAINCAR'&&terminal.kind==='EXIT')monthSource(terminal.returnedFen===
   roundedFen(BigInt(funds.grossFen)*BigInt(duration-terminal.usedMs),BigInt(duration)));
 }
 function outcome(state:ServiceMonthState,coveredMs:number,lines:Line[]=[]){
  const extra:{terminal?:TerminalBreakdown}={};
  if(terminal&&funds.verified){
   const eligibleFen=state==='READY'?lines.reduce((n,l)=>n+l.basisFen,0):null;
   monthSource(net>=0&&(eligibleFen===null||net>=eligibleFen));
   extra.terminal={...(terminal.line?{line:terminal.line}:{}),kind:terminal.kind,postHash:terminal.postHash,returnedFen:terminal.returnedFen,netFen:net,
    eligibleFen,excludedFen:eligibleFen===null?null:net-eligibleFen};
  }
  const data={...summary,...extra,state,coveredMs,lines};
  return {...data,sourceHash:canonicalHash({schema:calendar?'DRAW_SERVICE_MONTH_C03_V1':'SERVICE_MONTH_C03_V1',...(calendar?{period:calendar.basis}:{}),subscriptionId,orderId,customerId,
   data,payments:funds.payments,...(terminal?{terminalProof:terminal.proofHash}:{})})};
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
 if(!terminal&&elapsed<end)return outcome('INCOMPLETE',covered);
 if(terminal){
  const sources=terminal.line==='MAINCAR'?['MAIN','SCENE','RESTORE']:['DRAW','DESIGNATED'];
  monthSource(selected.every(s=>sources.includes(s.projected.source)));
 }
 if(covered!==(terminal?.usedMs??duration))return outcome('HANDOVER',covered);
 if(!funds.verified||terminal&&(funds.depositFen||funds.cashFen!==funds.grossFen))return outcome('FUNDS',covered);
 const paid=funds.cashFen+funds.depositFen;
 if(selected.some(r=>r.projected.mode==='REVENUE_SHARE'&&r.supply.rounding!=='LARGEST_REMAINDER'))
  return outcome('AGREEMENT',covered);
 if(paid!==funds.grossFen&&(selected.length!==1||selected[0].supply.partialReceipt!=='SOURCE_LINE'))
  return outcome('PARTIAL',covered);
 const allocate=(amount:number,to:number)=>allocateSubscriptionRent({allocationId:canonicalHash({subscriptionId,billId:funds.billId,month}),
  customerId,orderId,feeKind:'BASE_RENT',paymentId:canonicalHash(funds.payments),sourceLineId:funds.billId,
  receivedAmountFen:amount,period:{id:subscriptionId+'/'+month,startAt:start,endAt:to},assignments:selected.map(x=>x.projected)});
 // Distribute the original receipt over the signed period, including a
 // separate unserved interval. Never prorate a net refund a second time.
 let result=allocate(paid,end);
 // A main-car exit already fixed the refund to the exact rounded unused
 // share above. A separate largest-remainder pass across all cars plus
 // the unused time can differ by one fen. Settle that difference against
 // the verified net over the served interval, without new cash or credit.
 if(terminal?.line==='MAINCAR'&&terminal.kind==='EXIT'){
  if(net!==paid-result.unallocatedAmountFen)result=allocate(net,elapsed);
 }else if(terminal&&net<paid-result.unallocatedAmountFen){
  if(!net||selected.length!==1||selected[0].supply.partialReceipt!=='SOURCE_LINE')return outcome('PARTIAL',covered);
  result=allocate(net,elapsed);
 }
 const rows=result.rows.filter(r=>r.classification==='VEHICLE');
 monthSource(rows.length===selected.length&&(terminal||!result.unallocatedAmountFen));
 const lines:Line[]=rows.map((row,i)=>{
  const {left,right,supply:{drive:d}}=selected[i];
  monthSource(d.id===row.assignmentId&&row.durationMs===right-left);
  return {assignmentId:d.id,ownerId:d.ownerId,vehicleId:d.vehicleId,agreementVersionId:d.agreementVersionId,
   mode:d.mode,source:d.source,digest:d.digest,partnerRateBps:d.partnerRateBps,from:iso(left),to:iso(right),
   durationMs:row.durationMs,basisFen:row.amountFen,partnerFen:row.partnerAmountFen,platformFen:row.platformAmountFen};
 });
 return outcome('READY',covered,lines);
}
