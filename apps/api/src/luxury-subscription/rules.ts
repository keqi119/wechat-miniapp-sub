import {ensure} from '../common/errors';
import {calendarDay,servicePeriods} from '../service-calendar/rules';
import {dueWorkingDay} from '../billing/working-days';
import {shanghaiDay} from '../usage/rules';

export const segmentedSchema='LUXURY_MAINCAR_SEGMENTED_V1';
export const isSegmentedOrder=(order:any)=>order?.businessKind==='LUXURY_MAINCAR'&&order?.finalPlanSnapshot?.mainCarSnapshot?.schema===segmentedSchema;
export const activeSegmentStates=['REQUESTED','CONFIRMED','CANCEL_REQUESTED','ACTIVE'];
export const dayValue=(value:Date|string)=>value instanceof Date?value.toISOString().slice(0,10):value.slice(0,10);
export const startAt=(day:string)=>new Date(calendarDay(day).getTime()-8*3600000);
export function segmentCalendar(start:string,months:number){
 ensure(Number.isSafeInteger(months)&&months>=1&&months<=12,400,'SEGMENT_MONTHS','每次启用须预约1至12个完整服务月');
 calendarDay(start);return servicePeriods({firstStartDay:start,anchorDay:Number(start.slice(-2)),ruleVersion:'V31'},1,months);
}
export function annualExpiry(effectiveAt:Date){
 ensure(Number.isFinite(+effectiveAt),409,'CONTRACT_EFFECTIVE_DATE','合同生效时间无效');
 const local=new Date(+effectiveAt+8*3600000),day=shanghaiDay(effectiveAt),end=servicePeriods({firstStartDay:day,anchorDay:local.getUTCDate(),ruleVersion:'V31'},1,12).at(-1)!.endDayExclusive;
 return new Date(+startAt(end)+local.getUTCHours()*3600000+local.getUTCMinutes()*60000+local.getUTCSeconds()*1000+local.getUTCMilliseconds());
}
export function segmentCapacity(availableMonths:number,segments:any[]){
 ensure(Number.isSafeInteger(availableMonths)&&availableMonths>=3&&availableMonths<=12,409,'SUBSCRIPTION_DURATION','全年可用时长来源无效');
 let usedMonths=0,reservedMonths=0;
 for(const row of segments){if(row.status==='RETURNED'){ensure(Number.isInteger(row.chargedMonths)&&row.chargedMonths>=0&&row.chargedMonths<=row.months,409,'SEGMENT_DURATION','已用时长来源无效');usedMonths+=row.chargedMonths;}else if(activeSegmentStates.includes(row.status)){ensure(Number.isInteger(row.months)&&row.months>=1,409,'SEGMENT_DURATION','预约时长来源无效');reservedMonths+=row.months;}}
 ensure(usedMonths+reservedMonths<=availableMonths,409,'SUBSCRIPTION_DURATION','累计用车与预订时长超过资格额度');
 return {usedMonths,reservedMonths,remainingMonths:availableMonths-usedMonths-reservedMonths};
}
export function earliestSegmentDay(now:Date,scarce:boolean){
 if(scarce)return new Date(+calendarDay(shanghaiDay(now))+7*86400000).toISOString().slice(0,10);
 const due=dueWorkingDay(now,3);ensure(due.status==='CALCULATED'&&due.dueAt,409,'CALENDAR_REQUIRED','缺少预约期间的正式工作日历，请运营补齐后办理');return shanghaiDay(new Date(due.dueAt));
}
export function validateSegmentReservation(subscription:any,segments:any[],start:string,months:number,now:Date,scarce=false){
 ensure(['ACTIVE','PAUSED','FULFILLED'].includes(subscription.status)&&!subscription.closedAt&&+subscription.validUntil>+now,409,'SUBSCRIPTION_CLOSED','订阅资格已结束');
 const rows=segmentCalendar(start,months),end=rows.at(-1)!.endDayExclusive;
 ensure(start>=earliestSegmentDay(now,scarce),400,'SEGMENT_NOTICE','普通车型须提前3个工作日，已列明稀缺车型须提前7个自然日预约');
 ensure(+startAt(start)>=+subscription.contractEffectiveAt&&+startAt(end)<=+subscription.validUntil,400,'SUBSCRIPTION_VALIDITY','全部用车须在合同生效后的12个月内完成');
 ensure(segmentCapacity(subscription.availableMonths,segments).remainingMonths>=months,409,'SUBSCRIPTION_DURATION','剩余可用时长不足');
 ensure(!segments.some(row=>activeSegmentStates.includes(row.status)&&dayValue(row.startDate)<end&&dayValue(row.endDate)>start),409,'SEGMENT_OVERLAP','与已有用车或预约时段重叠');
 // One future reservation at a time makes cancellation, assignment and finance unambiguous.
 ensure(!segments.some(row=>['REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(row.status)),409,'SEGMENT_REQUEST_PENDING','请先完成或取消已有启用预约');
 return rows;
}
export function chargedServiceMonths(rows:ReturnType<typeof segmentCalendar>,returnedAt:Date){
 ensure(rows.length>0&&Number.isFinite(+returnedAt)&&+returnedAt>=+startAt(rows[0].startDay),409,'SEGMENT_RETURN_TIME','还车时间早于本段开始');
 return Math.max(1,rows.filter(row=>+startAt(row.startDay)<+returnedAt).length);
}
