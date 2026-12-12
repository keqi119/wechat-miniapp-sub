import {ApiError} from '../core.ts';

export const restorationCalendarType='luxury-scene-scheduling-v1';
export type CalendarInput={version:string;title:string;fromDate:string;throughDate:string;sourceTitle:string;sourceUrl:string;holidayDates:string[];workingDates:string[];closedDates:string[];reviewed:boolean};
export type CalendarDraft={type:string;version:number;title:string;content:string};
export type CalendarDocument=CalendarDraft&{id:string;status:string;confirmedBy?:string|null;confirmedAt?:string|null};
function date(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw Error('请填写有效的完整日期');return value;}
export function calendarDraft(input:CalendarInput):CalendarDraft{
 const fromDate=date(input.fromDate),throughDate=date(input.throughDate);
 if(fromDate>throughDate)throw Error('覆盖结束日期不能早于开始日期');
 if(!/^\d+$/.test(input.version)||!Number.isSafeInteger(Number(input.version))||Number(input.version)<1||Number(input.version)>2147483647)throw Error('版本号须为有效正整数');
 if(!input.title.trim()||input.title.trim().length>500||!input.sourceTitle.trim()||input.sourceTitle.trim().length>500)throw Error('请填写日历标题和国务院通知标题（各限500字）');
 const url=new URL(input.sourceUrl.trim());if(url.protocol!=='https:'||!(url.hostname==='gov.cn'||url.hostname.endsWith('.gov.cn'))||url.username||url.password)throw Error('请输入国务院通知的政府网站 HTTPS 链接');
 if(!input.reviewed)throw Error('请逐项核对覆盖期间的放假日期及调休安排');
 const read=(values:string[],label:string)=>{if(new Set(values).size!==values.length)throw Error(label+'有重复日期');return values.map(v=>{date(v);if(v<fromDate||v>throughDate)throw Error(label+'超出日历覆盖区间');return v;}).sort();};
 const holidayDates=read(input.holidayDates,'法定放假日期'),workingDates=read(input.workingDates,'补班日期'),closedDates=read(input.closedDates,'工作日休息日期');
 if(workingDates.some(d=>closedDates.includes(d)||holidayDates.includes(d)))throw Error('补班日期不能同时属于放假或工作日休息日期');
 return{type:restorationCalendarType,version:Number(input.version),title:input.title.trim(),content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V3',calendar:{fromDate,throughDate,workingDates,closedDates,holidayDates,holidaySource:{title:input.sourceTitle.trim(),url:url.toString()}}})};
}

/** The legal-document API has a unique (type, version); retain it after an uncertain result. */
export class CalendarDraftCommand{
 phase:'idle'|'unknown'|'readback'|'conflict'='idle';private pending?:CalendarDraft;private epoch=0;private running=false;
 get hasPending(){return !!this.pending;}
 dispose(){this.epoch++;this.pending=undefined;this.phase='idle';}
 async execute(body:CalendarDraft,post:(body:CalendarDraft)=>Promise<unknown>,read:(body:CalendarDraft)=>Promise<CalendarDocument|undefined>):Promise<CalendarDocument>{
  if(this.running)throw Error('正在保存，请稍候');this.running=true;const epoch=this.epoch;
  const current=()=>{if(epoch!==this.epoch)throw new ApiError('登录或权限已变化，请重新核对原版本',0,'SESSION_CHANGED');};
  this.pending??=structuredClone(body);const pin=this.pending;
  const verify=(row:CalendarDocument|undefined)=>{current();if(!row)return;if(!row.id||row.type!==pin.type||row.version!==pin.version||row.title!==pin.title||row.content!==pin.content){this.pending=undefined;this.phase='conflict';throw new ApiError('该版本已存在其他内容，请重新读取日历版本后新建',409,'CALENDAR_VERSION_CONFLICT');}this.pending=undefined;this.phase='idle';return row;};
  try{
   const existing=verify(await read(pin));if(existing)return existing;
   this.phase='unknown';
   try{await post(pin);current();this.phase='readback';}
   catch(error){current();const found=verify(await read(pin));if(found)return found;if(error instanceof ApiError&&error.status>=400&&error.status<500&&![408,429].includes(error.status)){this.pending=undefined;this.phase=error.status===409?'conflict':'idle';}throw error;}
   const saved=verify(await read(pin));if(!saved)throw Error('保存结果尚未读回，请按原版本核对结果');return saved;
  }catch(error){if(this.pending&&this.phase==='idle')this.phase='unknown';throw error;}
  finally{this.running=false;}
 }
}
