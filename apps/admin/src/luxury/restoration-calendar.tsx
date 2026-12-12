import {GuidanceLink} from '../guidance-link';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,can} from '../core';
import {ErrorNotice} from '../ui';
import {directory} from './workspace';
import type {Document} from './models';
import {CalendarDraftCommand,calendarDraft,restorationCalendarType,type CalendarDocument,type CalendarDraft,type CalendarInput} from './restoration-calendar-model';
import {CalendarDatePicker} from './calendar-date-picker';
import {sessionPendingIntent,subscribePendingIntent,pendingIntentCurrent,intentUiLease,runPendingIntent,releasePendingIntent,resetPendingIntent} from '../session-pending-intents';
type RuleDocument=Document&{content?:string};
function initial(docs:RuleDocument[]):CalendarInput{
 const rows=docs.filter(d=>d.type===restorationCalendarType),last=rows.reduce<RuleDocument|undefined>((a,b)=>!a||b.version>a.version?b:a,undefined);let raw:any={};
 try{raw=JSON.parse(last?.content||'{}');}catch{}
 const c=raw.calendar||{},dates=(v:unknown)=>Array.isArray(v)&&v.every(d=>typeof d==='string')?v:[];
 return{version:String((last?.version??0)+1),title:last?.title||'主驾恢复与场景预约日历',fromDate:c.fromDate||'',throughDate:c.throughDate||'',sourceTitle:c.holidaySource?.title||'',sourceUrl:c.holidaySource?.url||'',holidayDates:dates(c.holidayDates),workingDates:dates(c.workingDates),closedDates:dates(c.closedDates),reviewed:false};
}
export function RestorationCalendarEditor({docs,onSaved,disabled=false}:{docs:RuleDocument[];onSaved:(row:CalendarDocument)=>void;disabled?:boolean}){
 const user=api.session?.user;
 if(!user||!['ADMIN','OPERATIONS'].includes(user.role||'')||!can(user.permissions,'legal-documents.read'))return <p>请由具有协议管理权限的运营人员维护场景预约及主驾恢复日历。</p>;
 return <CalendarWorkspace key={user.id} docs={docs} writable={!disabled&&can(user.permissions,'legal-documents.write')} onSaved={onSaved}/>;
}
function CalendarWorkspace({docs,writable,onSaved}:{docs:RuleDocument[];writable:boolean;onSaved:(row:CalendarDocument)=>void}){
 const [draft,setDraft]=useState(()=>initial(docs)),[error,setError]=useState<unknown>(),[,render]=useState(0),mounted=useRef(false);
 const [intent]=useState(()=>sessionPendingIntent<CalendarDraftCommand,CalendarDraft>('luxury-restoration-calendar',()=>new CalendarDraftCommand()));
 useEffect(()=>{mounted.current=true;const off=subscribePendingIntent(intent,()=>render(n=>n+1));return()=>{mounted.current=false;off();releasePendingIntent(intent);};},[intent]);
 const locked=!writable||intent.busy||intent.command.hasPending||intent.completed;
 const set=<K extends keyof CalendarInput>(key:K,value:CalendarInput[K])=>setDraft(d=>({...d,[key]:value,reviewed:key==='reviewed'?value as boolean:false}));
 async function lookup(body:CalendarDraft){const rows=await directory<CalendarDocument>('/admin/legal-documents','legal-documents.read');return rows.find(d=>d.type===body.type&&d.version===body.version);}
 async function execute(body:CalendarDraft){
  if(!writable||intent.busy||!pendingIntentCurrent(intent))return;const lease=intentUiLease(intent,()=>mounted.current);setError(undefined);
  try{await runPendingIntent(intent,body,async()=>{const row=await intent.command.execute(body,payload=>api.request('/admin/legal-documents',{method:'POST',permission:'legal-documents.write',body:payload}),lookup);if(pendingIntentCurrent(intent))intent.resultId=row.id;if(lease())onSaved(row);});}
  catch(e){if(lease())setError(e);}
 }
 async function save(e:FormEvent){e.preventDefault();if(locked)return;try{await execute(calendarDraft(draft));}catch(e){setError(e);}}
 return <details className="panel luxury-admin-form"><summary>配置预约与主驾恢复日历</summary><p>恢复期限从约定恢复时刻起累计 7×24 小时。国务院公布的放假日期按上海时间整日暂停计时，普通周末照常计入。预约提前量的工作日历单独维护。</p>
 <p>保存会生成新规则草稿，再进入“<GuidanceLink href="#legal-documents">合同模板与协议</GuidanceLink>”由其他人员核对并启用。当前已签约及已确认预约保留其冻结来源。</p>
 {error||intent.error?<ErrorNotice error={error||intent.error}/>:null}
 {intent.completed?<p role="status">第 {intent.snapshot?.version} 版日历草稿已保存并核对。尚未启用，仍需核对。<a className="button" href={'#legal-documents?record='+encodeURIComponent(intent.resultId||'')}>打开草稿，核对并启用</a><button type="button" className="button" onClick={()=>{resetPendingIntent(intent,()=>new CalendarDraftCommand());setDraft(initial(docs));setError(undefined);}}>新建下一版本</button></p>:null}
 {intent.command.hasPending?<p role="status">第 {intent.snapshot?.version} 版保存结果待核对，已保留原内容。<button type="button" className="button" disabled={intent.busy||!writable} onClick={()=>intent.snapshot&&void execute(intent.snapshot)}>按原版本核对并重试</button></p>:null}
 <form onSubmit={save}><fieldset disabled={locked}>
 <div className="luxury-framework-grid"><label>日历标题<input required value={draft.title} maxLength={500} onChange={e=>set('title',e.target.value)}/></label><label>新版本号<input required type="number" min={1} step={1} value={draft.version} onChange={e=>set('version',e.target.value)}/></label><label>覆盖开始日期<input required type="date" value={draft.fromDate} onChange={e=>set('fromDate',e.target.value)}/></label><label>覆盖结束日期<input required type="date" value={draft.throughDate} onChange={e=>set('throughDate',e.target.value)}/></label></div>
 <label>国务院放假通知标题<input required maxLength={500} value={draft.sourceTitle} onChange={e=>set('sourceTitle',e.target.value)}/></label><label>通知官方链接<input required type="url" value={draft.sourceUrl} onChange={e=>set('sourceUrl',e.target.value)}/></label>
 <CalendarDatePicker fromDate={draft.fromDate} throughDate={draft.throughDate} holidayDates={draft.holidayDates} workingDates={draft.workingDates} closedDates={draft.closedDates} disabled={locked} onChange={dates=>setDraft(current=>({...current,...dates,reviewed:false}))}/>
 <label><input type="checkbox" checked={draft.reviewed} onChange={e=>set('reviewed',e.target.checked)}/>我已按国务院通知核对覆盖期间的全部放假和调休日期，含无放假日期的区间。</label>
 <button className="button primary" disabled={!draft.reviewed}>保存日历草稿</button>
 </fieldset></form>
 </details>;
}
