import {useEffect,useRef,useState} from 'react';
import '../checkbox-row.css';
import {api,ApiError,date} from '../core';
import {endpoint} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {LuxuryCommand} from '../luxury-command';
import {pendingIntentCurrent,releasePendingIntent,resetPendingIntent,runPendingIntent,sessionPendingIntent,subscribePendingIntent} from '../session-pending-intents';
import {ReadState} from './workspace';
import {useDocument} from './scene-workspace';
import {pendingEvents,receiptFilePath,receiptReviewRights,reviewPayload,type ReceiptEvent,type ReceiptView} from './receipt-review-model';

type Props={changeId:string;bookingPath:string;leg:string;locked:boolean;updated:()=>void};
type Body=ReturnType<typeof reviewPayload>;
export function SceneReceiptReview(props:Props){
 const [open,setOpen]=useState(false);
 if(!props.changeId||!receiptReviewRights(api.session?.user).read)return null;
 return <section><button className="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{props.leg}收车更正复核</button>{open&&<ReviewPanel {...props}/>}</section>;
}
function ReviewPanel({changeId,bookingPath,locked,updated,leg}:Props){
 const path='/admin/order-changes/'+encodeURIComponent(changeId)+'/receipts',read=useDocument<ReceiptView>(path,'order-changes.read');
 const makeIntent=()=>sessionPendingIntent<LuxuryCommand,Body>('scene-receipt-review:'+changeId,()=>new LuxuryCommand());
 const [intent,setIntent]=useState(makeIntent),mounted=useRef(false),[,draw]=useState(0);
 const [id,select]=useState(''),[error,setError]=useState<unknown>(),[denied,setDenied]=useState(false),[reading,setReading]=useState(false);
 useEffect(()=>{
  mounted.current=true;const off=subscribePendingIntent(intent,()=>draw(v=>v+1));
  return()=>{mounted.current=false;off();releasePendingIntent(intent);};
 },[intent]);
 // A retained command may finish after a panel was closed. Reopen against both fresh sources.
 useEffect(()=>{
  if(intent.completed&&pendingIntentCurrent(intent)){
   resetPendingIntent(intent,()=>new LuxuryCommand());
   updated();
  }
 },[intent,intent.completed,updated]);
 async function refreshSources(){
  const [receipts,booking]=await Promise.all([api.request<ReceiptView>(path,{permission:'order-changes.read'}),api.request<{outboundChangeId?:string;returnChangeId?:string}>(bookingPath,{permission:'luxury.read'})]);
  if(receipts.changeId!==changeId||![booking.outboundChangeId,booking.returnChangeId].includes(changeId))throw Error('收车变更与预约来源不一致，请重新核对');
 }
 async function send(body:Body){
  if(locked||intent.busy||!pendingIntentCurrent(intent)||!receiptReviewRights(api.session?.user).write)return;
  setError(undefined);
  try{
   await runPendingIntent(intent,body,()=>intent.command.execute(path+'/review',body,(url,opts)=>api.request(url,{...opts,permission:'order-changes.write'}),refreshSources));
  }catch(e){
   if(!mounted.current||api.session!==intent.session)return;
   if(e instanceof ApiError&&[401,403].includes(e.status)){select('');setDenied(true);}
   setError(e);
  }
 }
 async function recover(){
  if(reading)return;setReading(true);
  try{
   await refreshSources();
   if(!mounted.current||api.session!==intent.session)return;
   if(pendingIntentCurrent(intent))resetPendingIntent(intent,()=>new LuxuryCommand());
   setIntent(makeIntent());select('');setError(undefined);setDenied(false);updated();
  }catch(e){if(mounted.current)setError(e);}finally{if(mounted.current)setReading(false);}
 }
 const phase=intent.command.phase,blocked=locked||denied||reading||intent.busy||intent.completed||phase!=='idle',v=read.value;
 const events=v?pendingEvents(v,changeId):[],e=events.find(r=>r.id===id),old=v?.events.find(r=>r.id===v.currentEventId);
 return <div>{error||intent.error?<ErrorNotice error={error||intent.error}/>:null}
 {denied||phase==='conflict'?<button className="button" disabled={reading} onClick={()=>void recover()}>重新读取收车与预约来源</button>:intent.snapshot&&['unknown','readback'].includes(phase)&&<button className="button" disabled={intent.busy} onClick={()=>void send(intent.snapshot!)}>{phase==='unknown'?'按原内容重试复核':'仅重新读取复核结果'}</button>}
 {!v?<ReadState {...read}/>:!events.length?<p>本程暂无可复核的收车更正。</p>:<><label>{leg}待复核事件<select disabled={blocked} value={id} onChange={ev=>select(ev.target.value)}><option value="">选择待复核事件</option>{events.map(r=><option key={r.id} value={r.id}>版本 {r.revision} · {date(r.receivedAt)} · {r.id}</option>)}</select></label>
 {e&&<Decision key={e.id+':'+e.factHash} event={e} previous={old} view={v} locked={blocked} submit={send}/>}</>}
 {!!v?.financialReviewSourceIds.length&&<p>另有 {v.financialReviewSourceIds.length} 项已复核来源待财务核对。</p>}</div>;
}
function Evidence({event}:{event:ReceiptEvent}){
 return <ul>{event.evidence.map(f=><li key={f.fileId}><a href={endpoint(receiptFilePath(event.changeId,event,f.fileId))} target="_blank" rel="noreferrer">查看事件原件 {f.fileId}</a> · {f.size} 字节 · SHA-256 {f.sha256}</li>)}</ul>;
}
function Decision({event:e,previous,view,locked,submit}:{event:ReceiptEvent;previous?:ReceiptEvent;view:ReceiptView;locked:boolean;submit:(v:Body)=>Promise<void>}){
 const [decision,setDecision]=useState(''),[reason,setReason]=useState(''),[refs,setRefs]=useState<string[]>([]),[error,setError]=useState<unknown>();
 const user=api.session?.user;
 return <section><h4>收车事实对照</h4>{previous&&<><p>当前生效版本 {previous.revision} · {date(previous.receivedAt)} · {previous.readingKm} 公里</p><Evidence event={previous}/></>}
 <p>提议版本 {e.revision} · {date(e.receivedAt)} · {e.readingKm} 公里</p><p>更正原因 {e.correctionReason||'—'}</p><p>事件摘要 {e.factHash}</p><Evidence event={e}/>
 {e.createdBy===user?.id?<p>此更正由你提出，请交其他有权限的员工复核。</p>:receiptReviewRights(user).write&&<form className="scene-form" onSubmit={async ev=>{ev.preventDefault();if(locked)return;try{await submit(reviewPayload(view,e.changeId,e.id,user,decision,reason,refs));}catch(err){setError(err);}}}>
 <fieldset disabled={locked}><legend>独立复核</legend><label>复核决定<select required value={decision} onChange={ev=>{setDecision(ev.target.value);setRefs([]);}}><option value="">请选择</option><option value="APPROVE">批准更正</option><option value="REJECT">驳回更正</option></select></label>
 {decision==='REJECT'&&e.resolvableEvidenceRequests?.map(r=><label className="checkbox-row" key={r.eventId}><input type="checkbox" checked={refs.includes(r.eventId)} onChange={ev=>setRefs(ev.target.checked?[...refs,r.eventId]:refs.filter(id=>id!==r.eventId))}/><span>同时关闭补证请求 · 版本 {r.revision} · {r.reason} · {r.eventId}（复核 {r.reviewId}）</span></label>)}
 <label>复核说明<textarea required maxLength={2000} value={reason} onChange={ev=>setReason(ev.target.value)}/></label>{error?<ErrorNotice error={error}/>:null}
 <button className="button primary" disabled={!reason.trim()||!decision}>提交收车更正复核</button></fieldset></form>}</section>;
}
