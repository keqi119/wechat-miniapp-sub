import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {ErrorNotice} from './ui';
import {deployment,eventRow,exactTime,localMonth,beijingTime,kinds,matchPreview,previewBody,reasons,yuan,
 restoreInputs,type Correction,type EventRow,type Inputs,type Identity,type Result} from './partner-fixed-rent-model';
import {FixedDraft} from './partner-fixed-draft';
import './partner-fixed-rent.css';

const percent=(n:number,total:number)=>(100*n/total)+'%';
function Output({result}:{result:Result}){
 const {agreement,calculation:r}=result;
 const day=86400000;
 const totals=[
  ['PAYABLE','可计付',r.payableMs],['SUSPENDED','供方停供',r.suspendedMs],['REVIEW','待核',r.reviewMs],
  ['EXCLUDED','不在计付范围',r.daysInMonth*day-r.coveredMs],
 ] as const;
 const byDay=Array.from({length:r.daysInMonth},(_,i)=>r.slices.filter(s=>Number(s.day.slice(-2))===i+1));
 return <div className="fixed-output" aria-live="polite">
  <div className="fixed-sum"><div><span>{r.month}　{r.completeMonth?'整月试算':'月内暂估'}</span>
   <strong>{yuan(r.payableFen)}</strong><small>{agreement.plateNumber}　VIN 尾号 {agreement.vin.slice(-6)}</small></div>
   <div className="fixed-basis">自然月保底 {yuan(r.monthlyAmountFen)}<br/>{r.daysInMonth} 天折算 · 合计四舍五入至分</div></div>
  {!r.completeMonth&&<p>截至北京时间 {beijingTime(r.through)}，本月尚未结束。</p>}
  {!!r.reviewMs&&<p className="fixed-review">{exactTime(r.reviewMs)}待核，暂未计入。按实际时长折算参考差额为 {yuan(r.reviewCeilingFen)}，待双方另行核定。</p>}
  {!r.coveredMs&&<p className="fixed-review">本月没有与有效约定重合的投放时间，请核对交接记录。</p>}
  <div className="fixed-calendar" aria-hidden="true">
   {byDay.map((slices,i)=><div key={i}>{slices.map((s,j)=><i key={j} className={'fixed-'+s.state}
     style={{left:percent((Date.parse(s.startsAt)+8*3600000)%day,day),width:percent(s.durationMs,day)}}/>)}</div>)}
  </div>
  <div className="fixed-scale" aria-hidden="true">{[1,Math.ceil(r.daysInMonth/2),r.daysInMonth].map(d=><span key={d}>{d} 日</span>)}</div>
  <div className="fixed-breakdown">{totals.map(([key,label,ms])=><div key={key}>
   <span><i className={'fixed-'+key}/>{label}</span><strong>{exactTime(ms)}</strong></div>)}</div>
  {!!r.vacantMs&&<p>其中排单空置 {exactTime(r.vacantMs)}，已计入可计付时间。</p>}
  <small>有效授权　{beijingTime(agreement.startsAt)} 至 {beijingTime(agreement.endsAt)} 前</small>
  {r.slices.length>0&&<details><summary><span>逐日明细</span><small>　北京时间 · 截止时刻不计入</small></summary>
   <ol className="fixed-days">{byDay.map((parts,i)=>parts.length?<li key={i}>
    <strong>{parts[0].day.slice(5,7)} 月 {parts[0].day.slice(8)} 日</strong>
    <div>{parts.map((s,j)=><div className="fixed-part" key={j}>
     <span><i className={'fixed-'+s.state}/>{reasons[s.reason]}</span>
     <span>{beijingTime(s.startsAt).slice(11)} – {beijingTime(s.endsAt).startsWith(s.day)?beijingTime(s.endsAt).slice(11):'24:00:00'}</span>
     <small>{[s.deploymentId,...s.sourceIds].join(' · ')}</small>
    </div>)}</div></li>:null)}</ol>
  </details>}
 </div>;
}
function blank():Inputs{return {month:localMonth(Date.now()),deployments:[deployment()],events:[]};}

export function FixedRentPreview({identity,monthlyAmountFen,correction}:{identity:Identity;monthlyAmountFen:number;correction?:Correction}){
 const [open,setOpen]=useState(false),[draft,setDraft]=useState(()=>correction?restoreInputs(correction.facts):blank());
 const [busy,pending]=useState(false),[error,fail]=useState<unknown>(),[result,show]=useState<Result>();
 const request=useRef<AbortController|null>(null);
 const invalidate=()=>{request.current?.abort();request.current=null;pending(false);show(undefined);fail(undefined);};
 useEffect(()=>{
  const clear=()=>{invalidate();setDraft(blank());setOpen(false);};
  window.addEventListener('admin-session-change',clear);
  return ()=>{window.removeEventListener('admin-session-change',clear);request.current?.abort();request.current=null;};
 },[]);
 const update=(fields:Partial<Inputs>)=>{invalidate();setDraft({...draft,...fields});};
 const run=async()=>{
  if(request.current)return;
  const next=new AbortController();request.current=next;
  fail(undefined);pending(true);show(undefined);
  try{
   const data=await api.request<Result>('/admin/partners/'+encodeURIComponent(identity.ownerId)+'/fixed-rent/preview',
    {method:'POST',body:previewBody(identity,draft),permission:'partners.write',signal:next.signal});
   if(request.current===next)show(matchPreview(data,identity,draft.month,monthlyAmountFen));
  }catch(e){if(request.current===next)fail(e);}
  finally{if(request.current===next){request.current=null;pending(false);}}
 };
 const field=(label:string,value:string,onChange:(v:string)=>void,type='text',hint?:string)=><label>
  <span>{label}</span><input type={type} value={value} step={type==='datetime-local'?1:undefined} placeholder={hint}
    maxLength={label==='事由'?500:128} onChange={e=>onChange(e.target.value)}/></label>;
 return <div className="fixed-block">
  <button type="button" className="fixed-open" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'收起试算':correction?'按新事实更正':'试算保底租金'}</button>
  {open&&<section className="fixed-preview" aria-label="固定保底试算">
   <header><div><h4>{correction?draft.month+' · 更正试算':'固定保底试算'}</h4><small>北京时间 · 按实际投放填写，结束时刻不计入。</small></div>
    {correction?<small>上次核定　{yuan(correction.previousFen)}</small>:field('对账月份',draft.month,month=>update({month}),'month')}</header>
   {draft.deployments.map((row,index)=>{
    const change=(key:keyof typeof row)=>(v:string)=>update({deployments:draft.deployments.map((x,i)=>i===index?{...x,[key]:v,
     ...(key==='endsAt'&&!v?{exitRef:''}:{})}:x)});
    return <div className="fixed-group" key={index}>
     <div className="fixed-heading"><b>实际投放 {index+1}</b>
      {draft.deployments.length>1&&<button type="button" onClick={()=>update({deployments:draft.deployments.filter((_,i)=>i!==index)})}>移除投放 {index+1}</button>}</div>
     <div className="fixed-grid">
      {field('投放交接编号',row.id,change('id'),'text','对应实际交接记录')}
      {field('实际投放时刻',row.startsAt,change('startsAt'),'datetime-local')}
      {field('退出时刻（未退出留空）',row.endsAt,change('endsAt'),'datetime-local')}
      {row.endsAt&&field('退出交接编号',row.exitRef,change('exitRef'))}
     </div>
    </div>;
   })}
   {draft.events.map((row,index)=>{
    const change=(key:keyof EventRow)=>(v:string)=>update({events:draft.events.map((x,i)=>i===index?{...x,[key]:v,
     ...(key==='kind'?{decisionRef:'',...(v==='VACANT'?{noticeRef:'',restoredRef:''}:{})}:{}),
     ...(key==='endsAt'&&!v?{restoredRef:''}:{})}:x)});
    return <div className="fixed-group" key={index}>
     <div className="fixed-heading"><b>停供或空置 {index+1}</b>
      <button type="button" onClick={()=>update({events:draft.events.filter((_,i)=>i!==index)})}>移除记录 {index+1}</button></div>
     <div className="fixed-grid">
      <label><span>处理方式</span><select aria-label="处理方式" value={row.kind} onChange={e=>change('kind')(e.target.value)}>
       {Object.entries(kinds).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>
      {field('开始时刻',row.startsAt,change('startsAt'),'datetime-local')}
      {field(row.kind==='VACANT'?'空置结束时刻':'恢复时刻',row.endsAt,change('endsAt'),'datetime-local')}
      {field('记录编号',row.id,change('id'))}
      {field('事由',row.reason,change('reason'))}
      {field('事实凭证',row.evidenceRef,change('evidenceRef'))}
      {row.kind!=='VACANT'&&field('通知到达凭证',row.noticeRef,change('noticeRef'))}
      {['SUPPLIER','PAYABLE'].includes(row.kind)&&field('责任认定依据',row.decisionRef,change('decisionRef'))}
      {row.kind!=='VACANT'&&row.endsAt&&field('恢复凭证',row.restoredRef,change('restoredRef'))}
     </div>
    </div>;
   })}
   <div className="fixed-links">
    <button type="button" disabled={draft.events.length>=150} onClick={()=>update({events:[...draft.events,eventRow()]})}>添加停供或空置</button>
    <button type="button" disabled={draft.deployments.length>=64} onClick={()=>update({deployments:[...draft.deployments,deployment()]})}>添加投放记录</button>
   </div>
   <div className="fixed-actions"><small>可供车辆空置仍计租。试算不保存资料，不生成应付单。</small>
    <button type="button" onClick={run} disabled={busy}>{busy?'正在核对约定…':correction?'重算本月差额':'查看试算结果'}</button></div>
   {!!error&&<ErrorNotice error={error}/>}
   {result&&<><Output result={result}/><FixedDraft key={result.digest} result={result} identity={identity} draft={draft} correction={correction}/></>}
  </section>}
 </div>;
}
