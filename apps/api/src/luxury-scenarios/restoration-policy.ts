import {calendarDay} from '../service-calendar/rules';
import {DAY_MS,exactKeys,instant,source} from './pricing-types';

export interface HolidayCalendar{policyVersion:'STATE_COUNCIL_HOLIDAYS_V1';sourceId:string;sourceHash:string;sourceTitle:string;sourceUrl:string;fromDate:string;throughDate:string;holidayDates:readonly string[]}
const OFFSET=8*3600000;
const day=(at:number)=>new Date(at+OFFSET).toISOString().slice(0,10);
export function validateHolidayCalendar(c:HolidayCalendar){
 exactKeys(c,['policyVersion','sourceId','sourceHash','sourceTitle','sourceUrl','fromDate','throughDate','holidayDates']);
 if(c.policyVersion!=='STATE_COUNCIL_HOLIDAYS_V1')throw new TypeError('HOLIDAY_POLICY_REQUIRED');
 for(const k of ['sourceId','sourceHash','sourceTitle'] as const)source(c[k],k);
 const url=new URL(c.sourceUrl);if(url.protocol!=='https:'||!(url.hostname==='gov.cn'||url.hostname.endsWith('.gov.cn'))||url.username||url.password)throw new TypeError('HOLIDAY_OFFICIAL_SOURCE_REQUIRED');
 if(calendarDay(c.fromDate)>calendarDay(c.throughDate)||!Array.isArray(c.holidayDates)||new Set(c.holidayDates).size!==c.holidayDates.length)throw new TypeError('HOLIDAY_CALENDAR_INVALID');
 for(const date of c.holidayDates){calendarDay(date);if(date<c.fromDate||date>c.throughDate)throw new TypeError('HOLIDAY_CALENDAR_INVALID');}
 return new Set(c.holidayDates);
}
/** Seven exact 24-hour periods; the published Shanghai holiday intervals consume zero time. */
export function restorationDeadline(at:number,calendar:HolidayCalendar,stopAt=Infinity){
 instant(at,'restoration start');const holidays=validateHolidayCalendar(calendar);let cursor=at,remaining=7*DAY_MS;
 for(let steps=0;steps<3700;steps++){
  if(cursor>=stopAt)return stopAt;
  const key=day(cursor);if(key<calendar.fromDate||key>calendar.throughDate)throw new RangeError('HOLIDAY_CALENDAR_OUT_OF_RANGE');
  const next=Date.parse(key+'T00:00:00+08:00')+DAY_MS,until=Math.min(next,stopAt),duration=until-cursor;
  if(!holidays.has(key)){if(remaining<=duration)return cursor+remaining;remaining-=duration;}
  cursor=until;
 }
 throw new RangeError('HOLIDAY_CALENDAR_TOO_LONG');
}
export function restorationExitEligible(f:{policyVersion:string;holidayCalendar?:HolidayCalendar;asOf:number;serviceEndAt:number},continuousStart:number|null,previousEnd:number,stopped:boolean){
 if(stopped||continuousStart===null||previousEnd!==f.asOf)return false;
 if(f.policyVersion==='LUXURY_SCENE_V1')return f.asOf-continuousStart>=3*DAY_MS;
 if(f.policyVersion!=='LUXURY_SCENE_V2'||!f.holidayCalendar)throw new TypeError('HOLIDAY_POLICY_REQUIRED');
 const deadline=restorationDeadline(continuousStart,f.holidayCalendar,f.serviceEndAt);
 return deadline<f.serviceEndAt&&f.asOf>=deadline;
}
