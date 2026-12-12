import {calendarDay} from '../service-calendar/rules';
import {DAY_MS,exactKeys,source} from './pricing-types';

/** The caller verifies the published document and freezes this source with the decision. */
export interface WorkingCalendar {
 policyVersion:'WORKING_DAYS_V1';
 sourceId:string;
 sourceHash:string;
 fromDate:string;
 throughDate:string;
 workingDates:readonly string[];
 closedDates:readonly string[];
}
const SHANGHAI_OFFSET=8*3600000;
function dayKey(time:number){return new Date(time+SHANGHAI_OFFSET).toISOString().slice(0,10);}
function validate(calendar:WorkingCalendar){
 exactKeys(calendar,['policyVersion','sourceId','sourceHash','fromDate','throughDate','workingDates','closedDates']);
 if(calendar.policyVersion!=='WORKING_DAYS_V1')throw new Error('WORKING_CALENDAR_POLICY_UNSUPPORTED');
 source(calendar.sourceId,'calendar source');source(calendar.sourceHash,'calendar hash');
 const start=calendarDay(calendar.fromDate),end=calendarDay(calendar.throughDate);
 if(start>end)throw new Error('WORKING_CALENDAR_RANGE_INVALID');
 const sets=[calendar.workingDates,calendar.closedDates].map(dates=>{
  if(!Array.isArray(dates)||new Set(dates).size!==dates.length)throw new Error('WORKING_CALENDAR_DATES_INVALID');
  for(const date of dates){calendarDay(date);if(date<calendar.fromDate||date>calendar.throughDate)throw new Error('WORKING_CALENDAR_DATES_INVALID');}
  return new Set(dates);
 });
 if([...sets[0]].some(date=>sets[1].has(date)))throw new Error('WORKING_CALENDAR_CONFLICT');
 return {working:sets[0],closed:sets[1]};
}
/** Exclude the triggering date; preserve the actual Shanghai time of day. */
export function workingDayDeadline(at:Date,days:number,calendar:WorkingCalendar):Date{
 let cursor=at.getTime();
 if(!Number.isSafeInteger(cursor)||!Number.isInteger(days)||days<1||days>366)throw new Error('WORKING_CALENDAR_INPUT_INVALID');
 const {working,closed}=validate(calendar),first=dayKey(cursor);
 if(first<calendar.fromDate||first>calendar.throughDate)throw new Error('WORKING_CALENDAR_OUT_OF_RANGE');
 for(let remaining=days;remaining>0;){
  cursor+=DAY_MS;const date=dayKey(cursor);
  if(date>calendar.throughDate)throw new Error('WORKING_CALENDAR_OUT_OF_RANGE');
  const weekday=calendarDay(date).getUTCDay();
  if(working.has(date)||!closed.has(date)&&weekday>=1&&weekday<=5)remaining--;
 }
 return new Date(cursor);
}
export function scenarioEarliestStart(requestedAt:Date,scarce:boolean,calendar:WorkingCalendar):Date{
 if(typeof scarce!=='boolean'||!Number.isSafeInteger(requestedAt.getTime()))throw new Error('SCENE_LEAD_TIME_INVALID');
 if(!scarce)return workingDayDeadline(requestedAt,3,calendar);
 return new Date(requestedAt.getTime()+7*DAY_MS);
}
