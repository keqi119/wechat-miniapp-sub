import {gapWindow,type Gap} from './flex-gaps';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {day,periods,shanghaiDay} from '../usage/rules';
import {flexRule,flexMillis,flexTerms} from './flex-policy';
import {isDrawRule} from './draw-release';
import {blindBoxR4RuleVersion} from './r4-documents';
import {serviceBounds,voluntaryKilometers} from './segment-policy';

type Source={id:string;startsAt:Date;endsAt:Date;segmentMonths:number};
type Delivery={deliveryHandoverId:string;deliveredAt:Date};
type Row={drawGaps?:unknown;drawPauseEventId?:string|null;drawPauseAllowanceKm?:number|null;drawPauseAt?:Date|null;status?:string;sequence?:number;pricingSnapshot?:unknown;startDate?:Date;endDate?:Date;effectiveEndDate?:Date};
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_CLOCK_SOURCE','请核对抽卡服务月与本段实际交付、约定时段和用量记录');
}

export function drawClockRows(reservation:Source,deliveryId:string,actual:Date,pricing:{policyVersion:string}){
 const {id,startsAt,endsAt,segmentMonths}=reservation;
 if(pricing.policyVersion===flexRule){
  flexTerms(segmentMonths);
  valid(id&&deliveryId&&actual>=startsAt&&actual<endsAt&&+endsAt===+startsAt+flexMillis.period);
  return [flexClockRow(id,deliveryId,+actual,1,pricing)];
 }
 valid(id&&deliveryId&&pricing.policyVersion===blindBoxR4RuleVersion&&actual>=startsAt&&actual<endsAt&&
  serviceBounds(+startsAt,segmentMonths).at(-1)!.end===+endsAt);
 const anchor=+actual,limit=+endsAt;
 const slots=serviceBounds(anchor,segmentMonths);
 return periods(shanghaiDay(actual),segmentMonths).map(p=>{
  const {month,start,end}=slots[p.sequence-1];
  const drawClock={schema:'ACTUAL_DELIVERY_V1',reservationId:id,deliveryId,anchor,limit,month};
  // A missing month needs operator review. Do not extend a signed vehicle window
  // or create negative usage even if the first handover is severely delayed.
  const until=Math.max(start,Math.min(end,limit));
  return {...p,effectiveEndDate:new Date(shanghaiDay(new Date(until))),pricingSnapshot:{...pricing,drawClock}};
 });
}

// A future month is not opened by the initial payment. A real delivery
// (or a prepaid continuation) provides its own exact instant.
export function flexClockRow(reservationId:string,deliveryId:string,anchor:number,month:number,pricing:{policyVersion:string}){
 valid(reservationId&&deliveryId&&Number.isSafeInteger(anchor)&&anchor>0&&Number.isInteger(month)&&month>0&&month<=12&&pricing.policyVersion===flexRule);
 const limit=anchor+flexMillis.period;
 const drawClock={schema:'PAID_USAGE_30D_V1',reservationId,deliveryId,anchor,limit,month};
 const endDate=new Date(shanghaiDay(new Date(limit)));
 return {sequence:month,startDate:new Date(shanghaiDay(new Date(anchor))),endDate,effectiveEndDate:endDate,pricingSnapshot:{...pricing,drawClock}};
}

export function drawUsageBoundary(p:Row){
 const pricing=p.pricingSnapshot as {policyVersion?:string;drawClock?:any;baseAllowanceKm?:number}|null;
 valid(p.drawGaps==null||pricing?.policyVersion===flexRule&&Object.hasOwn(pricing,'drawClock'));
 const hasPause=p.drawPauseEventId!=null||p.drawPauseAt!=null||p.drawPauseAllowanceKm!=null;
 if(!pricing||!Object.hasOwn(pricing,'drawClock')){
  valid(!hasPause);return null;
 }
 const c=pricing.drawClock;
 if(pricing.policyVersion===flexRule){
  valid(c?.schema==='PAID_USAGE_30D_V1'&&typeof c.deliveryId==='string'&&typeof c.reservationId==='string'&&!hasPause);
  const slot=flexClockRow(c.reservationId,c.deliveryId,c.anchor,c.month,{policyVersion:flexRule});
  const {gaps,until}=gapWindow(p.drawGaps,c.anchor);
  const endDate=new Date(shanghaiDay(new Date(until)));
  valid(p.sequence===slot.sequence&&p.startDate&&+p.startDate===+slot.startDate&&p.endDate&&+p.endDate===+endDate&&
   p.effectiveEndDate&&+p.effectiveEndDate===+endDate&&c.limit===slot.pricingSnapshot.drawClock.limit);
  return {start:c.anchor as number,end:until,nominalEnd:c.limit as number,limited:false,pause:undefined,gaps,
   anchor:c.anchor as number,deliveryId:c.deliveryId as string,reservationId:c.reservationId as string};
 }
 valid(pricing.policyVersion===blindBoxR4RuleVersion&&c?.schema==='ACTUAL_DELIVERY_V1'&&
  typeof c.deliveryId==='string'&&c.deliveryId&&typeof c.reservationId==='string'&&c.reservationId&&
  c.month===p.sequence&&Number.isSafeInteger(c.limit)&&c.limit>c.anchor);
 const slot=serviceBounds(c.anchor,c.month).at(-1)!;
 const end=Math.max(slot.start,Math.min(slot.end,c.limit));
 valid(p.startDate&&day(p.startDate)===shanghaiDay(new Date(slot.start))&&
  p.endDate&&day(p.endDate)===shanghaiDay(new Date(slot.end))&&
  p.effectiveEndDate&&day(p.effectiveEndDate)===shanghaiDay(new Date(end)));
 let pause:{id:string;returnedAt:number;allowance:number}|undefined;
 if(hasPause){
  valid(typeof p.drawPauseEventId==='string'&&p.drawPauseEventId&&p.drawPauseAt instanceof Date&&
   end===slot.end&&+p.drawPauseAt>slot.start&&+p.drawPauseAt<end&&
   (p.status==='READY'||p.status==='SETTLED'));
  const used=(+p.drawPauseAt-slot.start)/86400000;
  valid(Number.isInteger(used)&&Number.isSafeInteger(pricing.baseAllowanceKm)&&
   p.drawPauseAllowanceKm===voluntaryKilometers(pricing.baseAllowanceKm!,used,slot.days));
  pause={id:p.drawPauseEventId,returnedAt:+p.drawPauseAt,allowance:p.drawPauseAllowanceKm};
 }
 return {start:slot.start,end:pause?.returnedAt??end,nominalEnd:slot.end,limited:end<slot.end,...(pause?{pause}:{}),anchor:c.anchor as number,
  deliveryId:c.deliveryId as string,reservationId:c.reservationId as string};
}

/** A date-only R4 snapshot is still readable. Do not guess a midnight handover. */
export function needsDrawClock(p:Row & {account?:{policyVersion?:string}}){
 const pricing=p.pricingSnapshot as {policyVersion?:string}|null;
 return (isDrawRule(pricing?.policyVersion)||isDrawRule(p.account?.policyVersion))
  &&!drawUsageBoundary(p);
}

export function canRecordDrawBoundary(p:Row,at:Date){
 const b=drawUsageBoundary(p);
 return b?!b.pause&&b.start<b.end&&+at>=b.end&&shanghaiDay(at)===shanghaiDay(new Date(b.end)):!needsDrawClock(p);
}

export function drawSlotSource(rows:Row[],s:Source,h:Delivery,pricing:{policyVersion:string}){
 valid(rows.length===s.segmentMonths);
 const legacy=!drawUsageBoundary(rows[0]);
 const expected=legacy?periods(shanghaiDay(s.startsAt),s.segmentMonths).map(p=>({...p,pricingSnapshot:pricing})):
  drawClockRows(s,h.deliveryHandoverId,h.deliveredAt,pricing);
 for(const [i,p] of rows.entries()){
  const e=expected[i];
  const b=drawUsageBoundary(p);
  if(b?.pause)valid(!legacy&&rows.slice(i+1).every(later=>later.status==='CANCELLED'));
  valid(p.sequence===e.sequence&&p.startDate&&+p.startDate===+e.startDate&&p.endDate&&+p.endDate===+e.endDate&&
   p.effectiveEndDate&&+p.effectiveEndDate===+e.effectiveEndDate&&
   canonicalHash(p.pricingSnapshot)===canonicalHash(e.pricingSnapshot));
 }
 return {anchor:legacy?+s.startsAt:+h.deliveredAt,legacy};
}

type Reading={assignmentId?:string;status:string;startAt:Date;endAt:Date|null;endReadingKm:number|null;readingId?:string|null};
export function drawReceiptReady(p:Row,rows:Reading[],required:'READY'|'FROZEN'='READY',through?:number){
 const b=drawUsageBoundary(p);
 if(!b||b.limited||!rows.length)return false;
 if(through!==undefined&&(!('gaps' in b)||!Number.isSafeInteger(through)||through<=b.start||through>=b.end||
   !rows.at(-1)?.endAt||+rows.at(-1)!.endAt! !== through))return false;
 const end=through??b.end;
 const gaps:Gap[]='gaps' in b&&b.gaps?b.gaps:[];
 let cursor=b.start,used=0,prior:string|undefined;
 for(const r of rows){
  const gap=gaps[used];
  if(gap&&gap.from===cursor){
   if(gap.out!==prior||gap.back!==r.assignmentId)return false;
   cursor=gap.to;used++;
  }
  prior=r.assignmentId;
  if(r.status!==required||!Number.isSafeInteger(r.endReadingKm)||r.endReadingKm!<0||+r.startAt!==cursor)return false;
  // An independently approved boundary reading closes a through-going car.
  const stop=r.endAt?+r.endAt:r.readingId?b.end:NaN;
  if(!Number.isSafeInteger(stop)||stop<=cursor||stop>end)return false;
  cursor=stop;
 }
 return cursor===end&&used===gaps.length;
}
