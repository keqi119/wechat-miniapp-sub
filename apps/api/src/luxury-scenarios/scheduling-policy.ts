import {z} from 'zod';
import {hash} from '../common/data';
import {ensure,fail} from '../common/errors';
import {calendarDay} from '../service-calendar/rules';
import {scenarioEarliestStart,type WorkingCalendar} from './business-calendar';
import {DAY_MS,type ReturnDisposition} from './pricing-types';
import type {Reason} from './types';
import {isCurrentLuxuryCommercialPolicy} from '../luxury-maincar/segmented-policy';
import {canonicalHash} from '../customers/types';
import {validateHolidayCalendar,restorationDeadline,type HolidayCalendar} from './restoration-policy';

export const schedulingType='luxury-scene-scheduling-v1';
/** Lead time belongs to the accepted start, independently of the return time. */
export function amendmentLeadRequestedAt(requestedAt:Date,currentStartAt:Date,newStartAt:Date,acceptedLeadAt:Date|null,now:Date){
 const source=+newStartAt===+currentStartAt?acceptedLeadAt??requestedAt:now;
 ensure([requestedAt,currentStartAt,newStartAt,source,now].every(d=>d instanceof Date&&Number.isFinite(+d))&&source<=newStartAt,409,'SCENE_LEAD_TIME','预约提前量来源无效');
 return new Date(source);
}
const date=z.string().refine(v=>{try{calendarDay(v);return true;}catch{return false;}});
const working=z.object({fromDate:date,throughDate:date,workingDates:z.array(date),closedDates:z.array(date)}).strict();
const holidays=working.extend({holidayDates:z.array(date),holidaySource:z.object({title:z.string().trim().min(1),url:z.string().url()}).strict()});
const scheme=z.discriminatedUnion('schema',[
 z.object({schema:z.literal('LUXURY_SCENE_SCHEDULING_V1'),scarcityByOfferVersion:z.record(z.string().min(1),z.boolean()),calendar:working}).strict(),
 z.object({schema:z.literal('LUXURY_SCENE_SCHEDULING_V2'),scarcityByOfferVersion:z.record(z.string().min(1),z.boolean()),calendar:holidays}).strict(),
 z.object({schema:z.literal('LUXURY_SCENE_SCHEDULING_V3'),calendar:holidays}).strict()
]);
/** V2 calendars may be prepared before offer versions are selected; only drafts use this entry point. */
export function validateSchedulingDraftContent(content:string){return validateSchedulingData(content,true);}
export function validateSchedulingContent(content:string){return validateSchedulingData(content,false);}
function validateSchedulingData(content:string,allowUnscopedDraft:boolean){
 let json:unknown;try{json=JSON.parse(content);}catch{}
 const p=scheme.safeParse(json);
 ensure(p.success&&(p.data.schema==='LUXURY_SCENE_SCHEDULING_V3'||Object.keys(p.data.scarcityByOfferVersion).length>0||allowUnscopedDraft&&p.data.schema==='LUXURY_SCENE_SCHEDULING_V2'),409,'SCENE_SCHEDULING_SOURCE','请核对工作日历和排期规则版本');
 const c=p.data.calendar,dates=[...c.workingDates,...c.closedDates];
 ensure(c.fromDate<=c.throughDate&&new Set(dates).size===dates.length&&dates.every(d=>d>=c.fromDate&&d<=c.throughDate),409,'SCENE_SCHEDULING_SOURCE','工作日历范围或调休日期无效');
 if(p.data.schema!=='LUXURY_SCENE_SCHEDULING_V1'){
  const c=p.data.calendar;
  try{validateHolidayCalendar({policyVersion:'STATE_COUNCIL_HOLIDAYS_V1',sourceId:'validation',sourceHash:hash(content),sourceTitle:c.holidaySource.title,sourceUrl:c.holidaySource.url,fromDate:c.fromDate,throughDate:c.throughDate,holidayDates:c.holidayDates});}catch{fail(409,'SCENE_HOLIDAY_SOURCE','须填写国务院公布的完整放假日期、官方来源及覆盖区间');}
  if(p.data.schema==='LUXURY_SCENE_SCHEDULING_V3')ensure(!c.workingDates.some(day=>c.holidayDates.includes(day)),409,'SCENE_HOLIDAY_SOURCE','补班日期与法定放假冲突');
 }
 return p.data;
}
export function parseSchedulingSource(doc:any,offerId:string,source?:any,historical=false){
 return schedulingProjection(doc,offerId,source,historical);
}
/** New reservations read scarcity from the published target price. Historical quote proofs retain their original source. */
export function parseLiveSchedulingSource(doc:any,scene:{offerVersionId:string;scarceVehicle?:boolean;segmentedPolicy?:{scarceVehicle?:boolean}},source:any=scene,historical=false){
 return schedulingProjection(doc,scene.offerVersionId,source,historical,scene.segmentedPolicy?.scarceVehicle??scene.scarceVehicle);
}
function schedulingProjection(doc:any,offerId:string,source:any,historical:boolean,priceScarce?:boolean){
 ensure(doc?.type===schedulingType&&(doc.status==='PUBLISHED'||historical&&doc.status==='RETIRED')&&doc.confirmedBy&&doc.confirmedAt&&doc.publishedAt>=doc.confirmedAt&&doc.version>0,409,'SCENE_SCHEDULING_SOURCE','排期规则须经审核发布');
 const data=validateSchedulingContent(doc.content);
 const scarcityFromPrice=typeof priceScarce==='boolean';
 const oldMap=data.schema==='LUXURY_SCENE_SCHEDULING_V3'?{}:data.scarcityByOfferVersion;
 const scarce=scarcityFromPrice?priceScarce:Object.hasOwn(oldMap,offerId)?oldMap[offerId]:undefined;
 ensure(typeof scarce==='boolean',409,'SCENE_SCHEDULING_SOURCE','车型定价缺少稀缺或常规类型');
 const {fromDate,throughDate,workingDates,closedDates}=data.calendar;
 const nonWorking=data.schema==='LUXURY_SCENE_SCHEDULING_V3'?[...new Set([...closedDates,...data.calendar.holidayDates])].sort():closedDates;
 const calendar:WorkingCalendar={policyVersion:'WORKING_DAYS_V1',sourceId:doc.id,sourceHash:hash(doc.content),fromDate,throughDate,workingDates,closedDates:nonWorking};
 const c=data.schema!=='LUXURY_SCENE_SCHEDULING_V1'?data.calendar:null;
 const holidayCalendar:HolidayCalendar|undefined=c?{policyVersion:'STATE_COUNCIL_HOLIDAYS_V1',sourceId:doc.id,sourceHash:calendar.sourceHash,sourceTitle:c.holidaySource.title,sourceUrl:c.holidaySource.url,fromDate:c.fromDate,throughDate:c.throughDate,holidayDates:c.holidayDates}:undefined;
 ensure(!isCurrentLuxuryCommercialPolicy(source)||holidayCalendar,409,'SCENE_HOLIDAY_SOURCE','新版恢复规则须配置经核定的国务院放假日历');
 return {documentId:doc.id,version:doc.version,contentHash:calendar.sourceHash,scarce,calendar,...(scarcityFromPrice?{scarcitySource:'MODEL_PRICING' as const}:{}),...(holidayCalendar?{holidayCalendar}:{})};
}
export async function schedulingSource(tx:any,scene:Parameters<typeof parseLiveSchedulingSource>[1],source?:any){
 const docs=await tx.legalDocument.findMany({where:{type:schedulingType,status:'PUBLISHED'},take:2});
 ensure(docs.length===1,409,'SCENE_SCHEDULING_SOURCE','须有唯一有效排期规则');
 return parseLiveSchedulingSource(docs[0],scene,source);
}
export function requireRestorationCalendar(source:any,policy:ReturnType<typeof parseSchedulingSource>|null,restoreAt:number,serviceEndAt:number){
 if(!isCurrentLuxuryCommercialPolicy(source))return;
 ensure(policy?.holidayCalendar,409,'SCENE_HOLIDAY_SOURCE','恢复期限所需放假日历尚未核定');
 if(restoreAt>=serviceEndAt)return;
 try{restorationDeadline(restoreAt,policy.holidayCalendar,serviceEndAt);}catch{fail(409,'SCENE_HOLIDAY_SOURCE','国务院放假日历未覆盖本次恢复期限，请补全并复核');}
}
export async function frozenRestorationCalendar(tx:any,source:any,quote:any){
 if(!isCurrentLuxuryCommercialPolicy(source))return undefined;
 ensure(isCurrentLuxuryCommercialPolicy(quote)&&quote.rule?.policyVersion==='LUXURY_SCENE_V2',409,'SCENE_HOLIDAY_SOURCE','报价恢复规则与主驾合同不符');
 const expected=await frozenSchedulingSource(tx,source,quote);
 return expected.holidayCalendar!;
}
export async function frozenSchedulingSource(tx:any,source:any,quote:any,scene?:Parameters<typeof parseLiveSchedulingSource>[1]&{snapshotHash:string}){
 const ref=quote.scheduling,doc=await tx.legalDocument.findUnique({where:{id:ref?.documentId??''}});
 let resolved=scene;
 if(ref?.scarcitySource==='MODEL_PRICING'&&!resolved){
  const row=await tx.mainCarOfferVersion.findUnique({where:{id:quote.sceneOfferVersionId}});
  const {assertMainCarSnapshot}=await import('../luxury-maincar/policy');
  const snapshot=assertMainCarSnapshot(row?.snapshot);
  resolved=snapshot;
 }
 if(ref?.scarcitySource==='MODEL_PRICING')ensure(resolved?.offerVersionId===quote.sceneOfferVersionId&&resolved?.snapshotHash===quote.sceneSnapshotHash,409,'SCENE_SCHEDULING_SOURCE','排期冻结的车型定价已变化');
 const expected=ref?.scarcitySource==='MODEL_PRICING'&&resolved?parseLiveSchedulingSource(doc,resolved,source,true):parseSchedulingSource(doc,quote.sceneOfferVersionId,source,true);
 ensure(canonicalHash(ref)===canonicalHash(expected),409,'SCENE_HOLIDAY_SOURCE','报价冻结的放假日历来源已变化');
 return expected;
}
export function checkWindow(reason:Reason,requested:Date,start:Date,end:Date,serviceEnd:Date,policy:ReturnType<typeof parseSchedulingSource>|null,serviceScope?:'SEGMENT'):ReturnDisposition{
 ensure(start>=requested&&end>start&&end<=serviceEnd,409,'SCENE_WINDOW_INVALID','换用计划须在有效订阅期内');
 if(reason==='CUSTOMER_SCENE'){
  const days=(+end-+start)/DAY_MS;
  ensure(Number.isInteger(days)&&days>=3&&days<=14,400,'SCENE_DURATION','请预约3至14个完整24小时');
  ensure(policy,409,'SCENE_SCHEDULING_SOURCE','缺少排期依据');
  let earliest:Date;try{earliest=scenarioEarliestStart(requested,policy.scarce,policy.calendar);}catch{fail(409,'SCENE_SCHEDULING_SOURCE','工作日历未覆盖预约提前量');}
  ensure(start>=earliest,409,'SCENE_LEAD_TIME','不满足该车型的预约提前量');
 }
 return +end===+serviceEnd?serviceScope==='SEGMENT'?'END_SEGMENT':'END_SUBSCRIPTION':'RESTORE_MAINCAR';
}
