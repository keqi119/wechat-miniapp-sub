import {useRef,useState} from 'react';
import {api,can,money} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {beijingField,beijingInstant} from './blind-box-custody-model';
import {lateReasons,collections,verifyLate,type LateStatement,type LateResult} from './designation-settlement-model';

type Entry={key:number;kind:keyof typeof lateReasons;startsAt:string;endsAt:string;reason:string;evidenceFileId:string};
const minute=(ms:number)=>Number((ms/60000).toFixed(3));
const stamp=(t:string)=>beijingField(t).slice(0,19).replace('T',' ');
function Facts({v}:{v:LateResult}){
 const billing=v.collection==='AUTHORIZED'&&!v.expired;
 return <>
  <div className="b08-event"><span>剔除 {minute(v.excludedMs)} 分钟</span><span>可归责 {minute(v.attributableMs)} 分钟</span>
   <span>扣除宽限 {minute(v.graceMs)} 分钟</span><strong>计费 {minute(v.billableMs)} 分钟</strong>
   <strong>{v.status==='PREVIEW'?'试算':'已核定'} {money(v.amountFen)}</strong>
   <span>{v.expired?'代收授权到期':collections[v.collection]}{!billing&&!v.billId&&v.amountFen?' · 不生成线上账单':''}</span>
   {v.billId&&can(api.session?.user.permissions??[],'bills.read')&&<a href={'#bills?record='+encodeURIComponent(v.billId)}>查看独立账单 ↗</a>}
  </div>
  <details><summary>查看 {v.spans.length} 个时段</summary>
   {v.spans.map(x=><div key={x.startsAt}>{stamp(x.startsAt)} 至 {stamp(x.endsAt)} · {lateReasons[x.kind]}</div>)}
  </details>
 </>;
}
export function LateReview({value:v,path,write,reload}:{value:LateStatement;path:string;write:boolean;reload:()=>void}){
 const permissions=api.session?.user.permissions??[],editable=write&&can(permissions,'bills.write')&&can(permissions,'files.write');
 const [rows,edit]=useState<Entry[]>([]),[ok,confirm]=useState(false),[busy,wait]=useState(false),[err,fail]=useState<unknown>();
 const [result,set]=useState<LateResult>(),seq=useRef(0),pending=useRef(false);
 const ready=v.status==='FINAL'?v:result;
 function update(next:Entry[]){edit(next);confirm(false);set(undefined);fail(undefined);}
 function change(id:number,data:Partial<Entry>){update(rows.map(x=>x.key===id?{...x,...data}:x));}
 const add=()=>update([...rows,{key:++seq.current,startsAt:beijingField(v.dueAt),endsAt:beijingField(v.returnedAt),
  kind:'UNVERIFIED',reason:'',evidenceFileId:''}]);
 async function submit(final:boolean){
  if(pending.current||!editable||!rows.length||final&&(!ok||!result?.sourceHash))return;
  pending.current=true;wait(true);fail(undefined);
  const session=api.session;
  try{
   const intervals=rows.map(r=>({kind:r.kind,startsAt:beijingInstant(r.startsAt),endsAt:beijingInstant(r.endsAt),
    reason:r.reason.trim(),evidenceFileId:r.evidenceFileId}));
   if(intervals.some(i=>!i.reason||!i.evidenceFileId||i.startsAt>=i.endsAt||i.startsAt<v.dueAt||i.endsAt>v.returnedAt))
    throw Error('请核对每个时段，起止时间须在约定归还与实际收车之间。');
   const body=final?{intervals,confirmed:true,sourceHash:result!.sourceHash}:{intervals};
   const next=verifyLate(await api.request<LateResult>(path+(final?'/late-confirm':'/late-preview'),{method:'POST',permission:'bills.write',body}),v);
   if(session!==api.session)return;
   if(next.status!==(final?'FINAL':'PREVIEW')||final&&next.amountFen!==result!.amountFen)throw Error('请刷新核对本次迟还记录');
   set(next);
   if(final)reload();
  }catch(e){fail(e);set(undefined);}
  finally{confirm(false);wait(false);pending.current=false;}
 }
 const closed=ready?.status==='FINAL';
 return <section className="blind-b08" aria-label="指定车迟还核算">
  <div className="blind-application-line"><strong>指定车迟还 · {closed?'已核定':'待核对'}</strong>
   <span>应还 {stamp(v.dueAt)}　实际收车 {stamp(v.returnedAt)}（北京时间）</span>
   {editable&&!closed&&<button type="button" className="button" disabled={busy||rows.length>=100} onClick={add}>{rows.length?'添加时段':'核对归还时段'}</button>}
  </div>
  <small>{v.authority?v.authority.creditor+' 委托 '+v.authority.agent+' 代收退，上限 '+money(v.authority.limitFen)+'，截止 '+stamp(v.authority.endsAt):
   '本单未另行授权平台代收迟还费，核定结果单列。'}　每 24 小时 1,000 元，扣一次 60 分钟宽限。排除时段优先，未核实时长免计。</small>
  {!closed&&editable&&rows.map(r=><fieldset key={r.key} className="b08-interval" disabled={busy}>
   <label>时段性质<select value={r.kind} onChange={e=>change(r.key,{kind:e.target.value as Entry['kind']})}>
    {Object.entries(lateReasons).map(([k,title])=><option key={k} value={k}>{title}</option>)}</select></label>
   <label>开始<input type="datetime-local" step="any" value={r.startsAt} onChange={e=>change(r.key,{startsAt:e.target.value})}/></label>
   <label>结束<input type="datetime-local" step="any" value={r.endsAt} onChange={e=>change(r.key,{endsAt:e.target.value})}/></label>
   <label>核验说明<input maxLength={500} value={r.reason} onChange={e=>change(r.key,{reason:e.target.value})}/></label>
   <FormFields fields={[{key:'proof',kind:'files',label:'时段凭据',required:true,downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]}
    values={{proof:r.evidenceFileId?[r.evidenceFileId]:[]}} setValues={x=>change(r.key,{evidenceFileId:(x.proof as string[]).at(-1)??''})} disabled={busy}/>
   <button type="button" className="button" onClick={()=>update(rows.filter(x=>x.key!==r.key))}>移除</button>
  </fieldset>)}
  {!editable&&!closed&&<small>请由具备豪车、账单和凭据上传权限的人员办理。</small>}
  {ready&&<Facts v={ready}/>}
  {!!err&&<ErrorNotice error={err}/>}
  {!closed&&editable&&!!rows.length&&<div className="b08-total">
   <button type="button" className="button" disabled={busy||rows.some(r=>!r.reason.trim()||!r.evidenceFileId)} onClick={()=>void submit(false)}>试算迟还费</button>
   {ready&&<><label><input type="checkbox" checked={ok} onChange={e=>confirm(e.target.checked)} disabled={busy}/>已逐项核对交还、减免与授权，未重复收费</label>
    <button type="button" className="button primary" disabled={busy||!ok} onClick={()=>void submit(true)}>
     {ready.collection==='AUTHORIZED'?'确认出账':ready.amountFen?'仅登记核定结果':'确认免收'}</button></>}
  </div>}
 </section>;
}
