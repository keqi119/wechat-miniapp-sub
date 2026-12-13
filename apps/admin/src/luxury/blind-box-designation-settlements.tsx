import {useCallback,useEffect,useRef,useState} from 'react';
import {api,can,money} from '../core';
import {endpoint,FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {LateReview} from './blind-box-designation-late';
import {beijingField} from './blind-box-custody-model';
import {usageProposal,performanceCauses,type UsageForm,actions,assessment,blankCost,causes,kinds,stages,verifySettlement,type Cost,type Form,type Proposed,type Statement} from './designation-settlement-model';
const when=(t:string)=>beijingField(t).slice(0,16).replace('T',' ');
const payLink=(id:string)=>'#payments?record='+encodeURIComponent(id);
const allowed=(p:string)=>can(api.session?.user.permissions??[],p);
type Run=(url:string,body:object,permission?:string)=>Promise<void>;
function useAction(refresh:()=>void){
 const active=useRef(true),lock=useRef(false),receipt=useRef({hash:'',id:''});
 const [busy,setBusy]=useState(false),[error,fail]=useState<unknown>();
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const send:Run=async(url,body,permission='luxury.write')=>{
  if(lock.current||!allowed(permission))return;
  lock.current=true;setBusy(true);fail(undefined);
  const session=api.session;
  try{
   const hash=JSON.stringify([url,body]);
   if(receipt.current.hash!==hash)receipt.current={hash,id:crypto.randomUUID()};
   const saved=await api.request<{id:string}>(url,{permission,method:'POST',body:{...body,idempotencyKey:receipt.current.id}});
   if(!saved?.id)throw Error('请刷新核对本次办理结果。');
   if(active.current&&session===api.session)refresh();
  }catch(e){if(active.current&&session===api.session)fail(e);}
  finally{lock.current=false;if(active.current)setBusy(false);}
 };
 return {send,busy,error,fail};
}
function Proof({title,id,change,disabled}:{title:string;id:string;change:(id:string)=>void;disabled:boolean}){
 return <FormFields fields={[{key:'file',kind:'files',label:title,required:true,downloadAllowed:allowed('files.read'),uploadFields:{purpose:'evidence'}}]}
  values={{file:id?[id]:[]}} setValues={v=>change((v.file as string[]).at(-1)??'')} disabled={disabled}/>;
}
function Figures({row,proof}:{row:Statement;proof:string}){
 const link=(id:string,title:string)=><a href={endpoint(proof+'/evidence/'+encodeURIComponent(id))} target="_blank" rel="noopener noreferrer">{title} ↗</a>;
 const p=row.performance;
 const show=(a:Proposed)=>a.usage?<div>
  <div className="blind-application-line"><b>{causes[a.cause]}</b>
   <span>{a.usage.days!==null?'计费 '+a.usage.days+' 天 · ':''}应收 {money(a.costFen)}</span><span>应退 {money(a.refundFen)}</span>
   {a.usage.transportEvidenceId&&link(a.usage.transportEvidenceId,'运输凭证')}
   {a.usage.adjustmentEvidenceId&&link(a.usage.adjustmentEvidenceId,'调整依据')}</div>
  <div className="blind-application-route">{a.lines.map((l,i)=><span key={l.key}>{row.lines[i].label}　应收 {money(l.costFen)}　退 {money(l.refundFen)}</span>)}</div>
 </div>:<>
  <div className="blind-application-line"><span>{causes[a.cause]}</span><span>实际净成本 {money(a.costFen)}　含争议 {money(a.disputedFen)}</span>
   <span>应退测算 {money(a.refundFen)}</span>{link(a.basisId,'办理依据')}</div>
  {a.costs.map(c=><div className="blind-application-route" key={c.evidenceId}>
   <span>{row.lines.find(l=>l.key===c.line)?.label} · {kinds[c.kind]}　{c.detail}</span>
   <span>发生 {money(c.incurredFen)}　已避免 {money(c.avoidedFen)}　已退回 {money(c.returnedFen)}</span>
   <span>净额 {money(c.netFen)}　含争议 {money(c.disputedFen)}</span>{link(c.evidenceId,'费用凭证')}</div>)}
 </>;
 return <>
  <div className="blind-application-line"><strong>{row.stage==='BOOKED'&&row.transferStarted?(p?'已归还 · 待结算':'交接中'):stages[row.stage]}</strong><span>{when(row.paidAt)}　实收 {money(row.amountFen)}</span>
   <span>核定应退 {money(row.authorizedFen)}</span><span>退款中 {money(row.pendingFen)}</span><span>已退 {money(row.refundedFen)}</span>
   {row.reviewRequired&&<small>收款待核对，不得据此交车</small>}</div>
  <div className="blind-application-route">{row.lines.map(l=><span key={l.key}>{l.label} {money(l.amountFen)}　退款方 {l.refundPayer}
   {l.refundAgent!=='无'?' · 代退 '+l.refundAgent:''}</span>)}</div>
  {p&&<div className="blind-application-line">
   <a href={'#handovers?record='+encodeURIComponent(p.deliveryId)}>实交 {when(p.deliveredAt)} ↗</a>
   <a href={'#handovers?record='+encodeURIComponent(p.returnId)}>实还 {when(p.returnedAt)} ↗</a>
   <span>原订 {p.reservedDays} 天　{p.early?'提前归还':'已到约定归还时间'} · 这里只结算预付款</span>
  </div>}
  {row.assessment&&show(row.assessment)}
  {!!row.events.length&&<><div className="blind-application-line"><b>{actions[row.events.at(-1)!.kind]}</b><span>{row.events.at(-1)!.note}</span></div>
   <details><summary>查看办理记录与历次依据 · {row.events.length}</summary>
    {[...row.events].reverse().map(e=><div key={e.revision}><div className="blind-application-line"><span>{when(e.at)}</span>
     <b>{actions[e.kind]}</b><span>{e.note}</span></div>{e.assessment&&show(e.assessment)}</div>)}</details></>}
  {row.obligations.map(o=><div key={o.id} className="blind-application-line"><span>应退 {money(o.amountFen)}　已退 {money(o.refundedFen)}</span>
   <span>{o.dueAt?'应退期限 '+when(o.dueAt):'确认后 7 个工作日内，待核工作日历'}</span>
   {o.refundIds.map((id,i)=><a key={id} href={'#refunds?record='+encodeURIComponent(id)}>查看退款{ o.refundIds.length>1?' '+(i+1):'' }进度 ↗</a>)}</div>)}
 </>;
}

const fields=[['actual','实际发生'],['saved','已避免'],['returned','已退回'],['disputed','其中争议']] as const;
function PrepareUsage({row,send,busy,fail}:{row:Statement;send:Run;busy:boolean;fail:(e:unknown)=>void}){
 const [open,toggle]=useState(false),p=row.performance!;
 const [f,set]=useState<UsageForm>({cause:p.early?'':'ORDINARY',reason:'',confirmed:false,rent:'',service:'',
  transport:p.transportCapFen?'':'0',transportId:'',adjustmentId:''});
 const patch=(change:Partial<UsageForm>)=>set(prev=>({...prev,confirmed:false,...change}));
 if(!open)return <button type="button" className="text-button" onClick={()=>toggle(true)}>{row.assessment?'更正或补退':'按交还记录结算'}</button>;
 const relief=f.cause==='SUPPLIER_ADJUSTMENT'||f.cause==='LEGAL_ADJUSTMENT';
 const proof=Number(f.transport)>0,needsFile=proof||relief;
 const permitted=!needsFile||allowed('files.write');
 let preview='';
 try{preview=money(usageProposal(row,{...f,confirmed:true}).refund);}catch{/* validate on submit */}
 const submit=()=>{try{void send('assessment',usageProposal(row,f).body);}catch(e){fail(e);}};
 return <fieldset className="designation-mini" disabled={busy}>
  <div className="blind-application-line">
   <label>结算情形<select value={f.cause} onChange={e=>patch({cause:e.target.value as UsageForm['cause']})}>
    {p.early&&<option value="">请选择提前归还原因</option>}
    {Object.entries(performanceCauses).filter(([k])=>k!==(p.early?'ORDINARY':'CUSTOMER_EARLY')).map(([k,v])=>
     <option value={k} key={k}>{v}</option>)}</select></label>
   {relief?<>{([['rent','调整后租金'],['service','调整后服务费']] as const).map(([k,title])=><label key={k}>{title}（元）
    <input inputMode="decimal" className="figure" value={f[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}</>:
    f.cause&&<span>租金 {p.days} 天 × ¥999 = {money(p.rentFen)}　整次服务费 {money(p.serviceFen)}</span>}
   {p.transportCapFen>0?<label>已履行运输（元，最高 {money(p.transportCapFen)}）
    <input className="figure" inputMode="decimal" placeholder="未履行填 0" value={f.transport} onChange={e=>patch({transport:e.target.value})}/></label>:
    <span>无运输费</span>}
   <label className="flex-note">核定说明<input placeholder="说明事实及依据，客户可见" maxLength={240} value={f.reason} onChange={e=>patch({reason:e.target.value})}/></label>
  </div>
  {f.cause==='CUSTOMER_EARLY'&&<small>自愿提前还车按实际占用时间向上取整，最少 3 天，最高原订天数。</small>}
  {!permitted?<small>涉及运输或减免，请由具备凭证上传权限的人员办理。</small>:<>
   {proof&&<Proof title="实际运输凭证" id={f.transportId} change={transportId=>patch({transportId})} disabled={busy}/>}
   {relief&&<Proof title="减免依据" id={f.adjustmentId} change={adjustmentId=>patch({adjustmentId})} disabled={busy}/>}
  </>}
  <div className="blind-application-line">
   <label><input type="checkbox" checked={f.confirmed} onChange={e=>patch({confirmed:e.target.checked})}/>已核对实际交还和费用，所附凭证已脱敏，可供客户查阅。</label>
   {preview&&<strong>合计应退 {preview}</strong>}
   <button type="button" className="button primary" disabled={!permitted||!f.confirmed||!f.cause||busy} onClick={submit}>提交复核</button>
   <button type="button" className="text-button" onClick={()=>toggle(false)}>收起</button>
  </div>
 </fieldset>;
}
function Prepare({row,send,busy,fail}:{row:Statement;send:Run;busy:boolean;fail:(e:unknown)=>void}){
 const [open,toggle]=useState(false);
 const [form,set]=useState<Form>({cause:row.unapplied?'UNAPPLIED':row.assessment?.cause??(row.stage==='REQUESTED'?'CUSTOMER':'SUPPLIER'),
  reason:'',costs:[],basisId:'',confirmed:false});
 const costKeys=useRef<string[]>([]);
 const patch=(change:Partial<Form>)=>set(v=>({...v,confirmed:false,...change}));
 const adjust=(i:number,d:Partial<Cost>)=>set(v=>({...v,costs:v.costs.map((c,n)=>n===i?{...c,...d}:c),confirmed:false}));
 if(!open)return <button type="button" className="text-button" onClick={()=>toggle(true)}>{row.assessment?'更正或补退':row.unapplied?'核实未用于预约':'办理交车前取消'}</button>;
 const label=row.assessment?'提交更正复核':row.unapplied?'提交全额退回复核':'取消预约并提交复核';
 let preview='';
 try{preview=money(assessment(row,{...form,confirmed:true}).refund);}catch{/* inline validation on submit */}
 return <fieldset className="designation-mini" disabled={busy}>
  <div className="blind-application-line">
   {row.unapplied?<b>此笔收款未用于确认预约，全部应退</b>:<label>取消原因
    <select value={form.cause} disabled={!!form.costs.length} onChange={e=>patch({cause:e.target.value as Form['cause']})}>
     <option value="CUSTOMER">客户原因</option><option value="SUPPLIER">供方原因</option></select></label>}
   <label className="flex-note">办理依据<input value={form.reason} maxLength={240} placeholder="核实经过或客户提出取消的依据，客户可见" onChange={e=>patch({reason:e.target.value})}/></label>
   {form.cause==='CUSTOMER'&&<button className="text-button" type="button" disabled={form.costs.length>=20}
    onClick={()=>{costKeys.current.push(crypto.randomUUID());patch({costs:[...form.costs,blankCost(row.lines[0].key)]});}}>＋ 实际净成本</button>}
  </div>
  <Proof title="取消或未履行凭证" id={form.basisId} change={basisId=>patch({basisId})} disabled={busy}/>
  {form.costs.map((c,i)=>{const key=costKeys.current[i];return <div key={key} className="cost-entry">
   <div className="blind-application-line">
    <label>原费用<select value={c.line} onChange={e=>adjust(i,{line:e.target.value})}>
     {row.lines.map(l=><option key={l.key} value={l.key}>{l.label}</option>)}</select></label>
    <label>凭证类型<select value={c.kind} onChange={e=>adjust(i,{kind:e.target.value as Cost['kind']})}>
     {Object.entries(kinds).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>
    {fields.map(([k,t])=><label key={k}>{t}（元）<input className="figure" inputMode="decimal" value={c[k]} onChange={e=>adjust(i,{[k]:e.target.value})}/></label>)}
    <label className="flex-note">事由<input maxLength={240} value={c.detail} onChange={e=>adjust(i,{detail:e.target.value})}/></label>
    <button type="button" className="text-button" onClick={()=>{costKeys.current.splice(i,1);patch({costs:form.costs.filter((_,n)=>i!==n)});}}>移除</button>
   </div>
   <Proof title="独立成本凭证" id={c.evidenceId} change={id=>{const n=costKeys.current.indexOf(key);if(n>=0)adjust(n,{evidenceId:id});}} disabled={busy}/>
  </div>;})}
  <div className="blind-application-line">
   <label><input type="checkbox" checked={form.confirmed} onChange={e=>patch({confirmed:e.target.checked})}/>
    已核实本次未交车，扣除项均为无法避免的净成本。凭证已脱敏，可向客户展示。</label>
   {preview&&<strong>应退 {preview}</strong>}
   <button type="button" className="button primary" disabled={!form.confirmed||busy} onClick={()=>{
    try{void send('assessment',assessment(row,form).body);}catch(e){fail(e);}
   }}>{label}</button>
   <button type="button" className="text-button" onClick={()=>toggle(false)}>收起</button>
  </div>
  <small>{row.unapplied?'不更改其他已确认预约。':row.assessment?'补退仅按与原核定的差额追加。':'提交时释放本次已预付的去程和返程车辆，不影响原订阅。退款另行复核。'}</small>
 </fieldset>;
}

function Decision({row,path,send,disabled,finance=false}:{row:Statement;path:string;send:Run;disabled:boolean;finance?:boolean}){
 const [note,update]=useState('');
 if(!row.canReview||!row.assessment)return null;
 const apply=(decision:string)=>send(path+'/review',{decision,revision:row.revision,sourceHash:row.assessment!.sourceHash,note:note.trim()},
  finance?'payments.write':'luxury.write');
 return <div className="blind-application-line">
  <label className="flex-note">独立复核意见<input disabled={disabled} value={note} onChange={e=>update(e.target.value)} placeholder="核对费用凭据和客户意见，结论客户可见" maxLength={240}/></label>
  <button type="button" className="button" disabled={disabled||!note.trim()} onClick={()=>apply('REVISE')}>退回更正</button>
  <button type="button" className="button primary" disabled={disabled||!note.trim()} onClick={()=>apply('APPROVE')}>确认应退 {money(row.assessment.refundFen)}</button>
 </div>;
}
function Operations({row,path,write,reload}:{row:Statement;path:string;write:boolean;reload:()=>void}){
 const {send,busy,error,fail}=useAction(reload),permitted=write&&allowed('luxury.write');
 return <div className="designation-signing designation-statement">
  <Figures row={row} proof={path}/>
  {row.late&&<LateReview key={row.paymentId+row.late.status+row.late.returnedAt} value={row.late} path={path} write={permitted} reload={reload}/>}
  <div className="blind-application-line">
   {row.canAssess&&permitted&&row.performance&&<PrepareUsage row={row} send={(_,b)=>send(path+'/assessment',b)} busy={busy} fail={fail}/>}
   {row.canAssess&&permitted&&!row.performance&&allowed('files.write')&&<Prepare row={row} send={(_,b)=>send(path+'/assessment',b)} busy={busy} fail={fail}/>}
   {row.canAssess&&permitted&&!row.performance&&!allowed('files.write')&&<small>需有凭据上传权限才能核实未交车。</small>}
   {allowed('payments.read')&&<a href={payLink(row.paymentId)}>付款详情与办理退款 ↗</a>}
  </div>
  {row.canReview&&<small>待另一名有财务权限的人员在付款详情复核。核定金额后再按原付款申请退款。</small>}
  {permitted&&allowed('bills.write')&&['ADMIN','FINANCE'].includes(api.session?.user.role||'')&&<Decision row={row} path={path} send={send} disabled={busy}/>}
  {!!error&&<ErrorNotice error={error}/>}
 </div>;
}
function ReadStatements({orderId,id,path,write,reload}:{orderId:string;id:string;path:string;write:boolean;reload:()=>void}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const r=await api.request<{orderId:string;designationId:string;items:Statement[]}>(path,{permission:'luxury.read',signal});
  if(r.orderId!==orderId||r.designationId!==id||!r.items?.length||new Set(r.items.map(v=>v.paymentId)).size!==r.items.length)
   throw Error('未取得本次预约的结算明细。');
  return r.items.map(v=>verifySettlement(v));
 },[path,orderId,id]);
 const read=useRead(load);
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <span role="status">正在读取收退款及依据…</span>;
 return <>{read.value.map(r=><Operations key={r.paymentId+'-'+r.revision} row={r} path={path+'/'+encodeURIComponent(r.paymentId)} write={write} reload={reload}/>)}
  <button type="button" className="text-button" onClick={read.retry}>刷新结算记录</button></>;
}
export function DesignationStatements({orderId,id,label,path,write,reload,attention,started=false,returned=false}:{
 orderId:string;id:string;label:string;path:string;write:boolean;reload:()=>void;attention:boolean;started?:boolean;returned?:boolean;
}){
 const [open,toggle]=useState(false);
 return <div className="designation-signing">
  <button type="button" className="text-button" aria-expanded={open} onClick={()=>toggle(!open)}>
   {attention?'待核对 · ':''}{label} · {open?'收起结算':returned?'交还结算与退款':started?'查看预付款':'取消预约与结算记录'}</button>
  {open&&<ReadStatements orderId={orderId} id={id} path={path+'/designations/'+encodeURIComponent(id)+'/settlements'} write={write} reload={reload}/>}
 </div>;
}

export function PaymentSettlement({value,paymentId,path,revision,records,refresh,disabled}:{
 value:Statement;paymentId:string;path:string;revision:number;records:Record<string,any>[];refresh:()=>void;disabled:boolean;
}){
 const {send,busy,error}=useAction(refresh),[proof,upload]=useState(''),[note,change]=useState('');
 let row;
 try{row=verifySettlement(value,paymentId);}catch(e){return <ErrorNotice error={e}/>;}
 const waiting=disabled||busy,open=records.some(r=>r.status==='SUBMITTED');
 return <div className="designation-signing designation-statement">
  <h3>指定换车 · {row.performance?'交还结算':row.transferStarted?'预付款':'交车前结算'}</h3>
  <Figures row={row} proof={path+'/designation'}/>
  {allowed('payments.write')&&<Decision row={row} path={path+'/designation'} finance send={send} disabled={waiting}/>}
  {row.obligations.filter(o=>o.availableFen>0).map(o=>{
   const authorization=records.find(r=>{
    const a=r.paymentSnapshot?.refundAuthorization;
    return r.resolution==='REFUND_ONLY'&&r.status==='APPROVED'&&!r.usedRefundId&&a?.obligationId===o.id&&
     a.method==='WECHAT_ORIGINAL'&&a.amount===o.availableFen&&a.approvedPaymentRevision===revision;
   });
   if(row.reviewRequired&&!authorization)return open?<small key={o.id}>请先完成下方异常收款核对复核。</small>:
    <fieldset className="designation-mini" key={o.id} disabled={waiting||!allowed('files.write')||!allowed('payments.write')}>
     <Proof title="本次收款核对依据" id={proof} change={upload} disabled={waiting}/>
     <div className="blind-application-line">
      <label className="flex-note">核对说明<input maxLength={200} value={note} onChange={e=>change(e.target.value)}/></label>
      <button type="button" className="button" disabled={!proof||!note.trim()} onClick={()=>send(path,{revision,
       resolution:'REFUND_ONLY',obligationId:o.id,refundAmount:o.availableFen,refundMethod:'WECHAT_ORIGINAL',note:note.trim(),evidenceFileIds:[proof]},'payments.write')}>
       提交原路退款授权复核 · {money(o.availableFen)}</button>
     </div>
    </fieldset>;
   return <button key={o.id} type="button" className="button" disabled={waiting||!allowed('refunds.write')} onClick={()=>send('/admin/refunds',
    {paymentId,obligationId:o.id,amount:o.availableFen,reason:row.performance?'指定换车交还结算 · 核定差额':'指定换车交车前结算 · 核定应退金额'},'refunds.write')}>
    申请原路退款 {money(o.availableFen)}</button>;
  })}
  {row.pendingFen>0&&<small>已申请的部分请点击上方退款进度，核对审批和到账情况。</small>}
  {!!error&&<ErrorNotice error={error}/>}
 </div>;
}
