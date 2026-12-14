import {useCallback,useRef,useState} from 'react';
import {api,ApiError} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import './pause-review.css';

const status={
 NONE:'尚未申请暂停',REQUESTED:'待安排交接',ARRANGED:'已安排交接',SUBMITTED:'待审核暂停',
 APPROVED:'暂停已生效',DECLINED:'已退回',WITHDRAWN:'客户已撤回',
};
const labels={REQUEST:'客户申请暂停',WITHDRAW:'客户撤回申请',CONFIRM:'客户确认自愿暂停',
 ARRANGE:'确认交接安排',APPROVE:'同意暂停',DECLINE:'退回申请'};
const warnings={
 CHANGED:'申请依据已变化，请重新核实收车、预付款和客户意愿。',
 FUNDS:'预付款或履约保证金待核对，请先核实收款与退款记录。',
 CHECK:'用车段或里程记录待核对，暂不能办理暂停。',
 CLOSED:'本单已到期或不在履行中，请核对结算记录。',
 HANDOVER:'暂未取得可办理暂停的实车交接记录。',
};
type Action='ARRANGE'|'APPROVE'|'DECLINE';
type Intent={revision:number;sourceHash:string;action:Action;reason:string;idempotencyKey:string};
type Snapshot={
 orderId:string;revision:number;sourceHash:string;enabled:boolean;policy:string;
 state:keyof typeof status;actions:Action[];blocked:keyof typeof warnings|null;
 hasReturned:boolean;effectiveAt:number|null;total:number;expiresAt:number;depositFen:number|null;
 consent:string|null;
 preview:null|{used:number;balance:number;paidUnusedMonths:number;monthlyFen:number;paidFen:number;
  consumedRentFen:number;heldRentFen:number;depositReview:boolean;returnedAt:number;
  usedDays:number;monthDays:number;partial:boolean;allowance:number};
 history:{action:keyof typeof labels;at:number;reason:string}[];
};
type Props={orderId:string;write:boolean;onChanged?:()=>void};
const stamp=(ms:number)=>new Date(ms+28800000).toISOString().slice(0,23).replace('T',' ').replace(/\.000$/,'');
const price=(n:number)=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
function checked(s:Snapshot,id:string){
 if(s?.orderId!==id)throw Error('暂停记录与当前订单不一致，请重新读取');
 if(s.policy!=='R4_B08_PAUSE_V1'||!Object.hasOwn(status,s.state)||!Array.isArray(s.history)||
  !Number.isSafeInteger(s.revision)||s.revision<0||!Array.isArray(s.actions)||!/^[a-f0-9]{64}$/.test(s.sourceHash))
  throw Error('暂停记录不完整，请重新读取');
 const p=s.preview;
 if(p&&(!s.hasReturned||s.depositFen===null||![p.returnedAt,p.used,p.balance,p.paidUnusedMonths,p.monthlyFen,
  p.paidFen,p.consumedRentFen,p.heldRentFen,s.depositFen,p.monthDays,p.usedDays,p.allowance,s.expiresAt]
  .every(n=>Number.isSafeInteger(n)&&n>=0)||p.used+p.balance!==s.total||p.used<1||p.usedDays>p.monthDays||
  p.consumedRentFen!==p.used*p.monthlyFen||p.heldRentFen!==p.paidUnusedMonths*p.monthlyFen||
  p.heldRentFen+p.consumedRentFen!==p.paidFen||p.paidUnusedMonths>p.balance))
  throw Error('暂停结算与订阅记录不一致，请重新读取');
 return s;
}
function Summary({s}:{s:Snapshot}){
 const p=s.preview;
 return <>
  <div className="draw-ledger-line"><h4>{status[s.state]}</h4><span>原签 R4 · 服务月计费</span></div>
  {!s.enabled&&<p>当前仅供查看，暂停办理暂未开放。</p>}
  {s.blocked&&<p className="draw-ledger-warning">{warnings[s.blocked]}</p>}
  {p?<><p>{s.effectiveAt!==null?'暂停生效':'实际收车'}　{stamp(s.effectiveAt??p.returnedAt)}（北京时间）</p>
   <div className="pause-figures">
    <div><span>本段{p.partial?'含不足月':''}</span><strong>计 {p.used} 个月</strong></div>
    <div><span>签约 {s.total} 个月</span><strong>剩余 {p.balance} 个月</strong></div>
    <div><span>本段计租</span><strong>{price(p.consumedRentFen)}</strong></div>
    <div><span>已预付未用 · {p.paidUnusedMonths} 个月</span><strong>{price(p.heldRentFen)}</strong></div>
   </div>
   <p>末月实际用车 {p.usedDays} / {p.monthDays} 天，里程额度 {p.allowance.toLocaleString('zh-CN')} 公里。
    订阅有效期至 {stamp(s.expiresAt)}。</p>
   <p>履约保证金 {price(s.depositFen!)}，{p.depositReview?'已达最低付费承诺，退留需另行核对':'未满最低付费承诺，继续保留'}。此处不收款、不退款。</p>
  </>:!s.blocked&&<p>{s.hasReturned?'等待核对收车凭据。':'先安排实车交接。平台收车、客户确认后才能审核暂停。'}</p>}
  {s.consent&&<p className="pause-statement"><b>{['SUBMITTED','APPROVED'].includes(s.state)?'客户已确认':'待客户确认'}</b>　{s.consent}</p>}
 </>;
}
function Decision({s,path,write,onChanged,reload}:{s:Snapshot;path:string;reload:()=>void}&Props){
 const [reason,describe]=useState(''),[agreed,ack]=useState(false);
 const [busy,sending]=useState(false),[error,fail]=useState<unknown>();
 const [pending,hold]=useState<Intent>(),[stale,block]=useState(false);
 const locked=useRef(false);
 const actions=write&&s.enabled?s.actions.filter(a=>
  a==='DECLINE'&&['REQUESTED','ARRANGED','SUBMITTED'].includes(s.state)||
  !s.blocked&&(a==='ARRANGE'&&s.state==='REQUESTED'&&!s.hasReturned||
   a==='APPROVE'&&s.state==='SUBMITTED'&&s.hasReturned&&s.preview&&s.consent)):[];
 async function submit(action:Action){
  if(locked.current||stale||!actions.includes(action)||!reason.trim()||action==='APPROVE'&&!agreed)return;
  const body=pending??{revision:s.revision,sourceHash:s.sourceHash,action,reason:reason.trim(),idempotencyKey:crypto.randomUUID()};
  if(body.action!==action)return;
  locked.current=true;sending(true);fail(undefined);
  try{
   const result=checked(await api.request<Snapshot>(path,{method:'POST',body,permission:'luxury.write'}),s.orderId);
   if(result.revision!==s.revision+1||result.history.at(-1)?.action!==action)throw Error('处理结果待核对，请重新读取');
   hold(undefined);block(true);reload();onChanged?.();
  }catch(e){
   const retry=e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500&&e.code!=='BLIND_BOX_TRANSACTIONS_DISABLED');
   hold(retry?body:undefined);block(!retry);fail(e);
  }finally{locked.current=false;sending(false);}
 }
 const frozen=busy||!!pending||stale;
 return <>
  <Summary s={s}/>
  {s.history.length>0&&<details className="pause-history"><summary>办理记录（{s.history.length}）</summary>
   {s.history.map((entry,i)=><p key={i}><time>{stamp(entry.at)}</time>　{labels[entry.action]}　{entry.reason}</p>)}</details>}
  {actions.length>0&&<div className="pause-form">
   <label>办理说明（客户可见）<textarea rows={2} maxLength={400} value={reason} disabled={frozen}
    onChange={e=>{describe(e.target.value);ack(false);}} placeholder={actions.includes('ARRANGE')?'填写双方约定的交接时间和地点':'说明核对结果或需补充的事项'}/></label>
   {actions.includes('APPROVE')&&<label className="pause-confirm"><input type="checkbox" checked={agreed} disabled={frozen}
    onChange={event=>ack(event.target.checked)}/>已核对客户意愿、实际收车和实收款项。同意后，本段未使用月份不再新增里程额度。</label>}
   {!!error&&<ErrorNotice error={error}/>}
   <div className="pause-buttons">
    {pending?<button type="button" className="button primary" disabled={busy} onClick={()=>submit(pending.action)}>重试原操作</button>:
     actions.map(a=><button key={a} type="button" className={a==='DECLINE'?'button':'button primary'}
      disabled={frozen||!reason.trim()||a==='APPROVE'&&!agreed} onClick={()=>submit(a)}>{labels[a]}</button>)}
    <button type="button" className="button" disabled={busy} onClick={reload}>重新读取</button>
   </div>
  </div>}
  {!actions.length&&<button type="button" className="button" onClick={reload}>刷新暂停记录</button>}
 </>;
}

function Review(props:Props){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(props.orderId)+'/pause';
 const load=useCallback(async(signal?:AbortSignal)=>checked(await api.request<Snapshot>(path,{permission:'luxury.read',signal}),props.orderId),
  [path,props.orderId]);
 const read=useRead(load);
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <p role="status">正在核对收车和预付款…</p>;
 return <Decision {...props} key={read.value.revision} s={read.value} path={path} reload={read.retry}/>;
}
export function PauseReview(props:Props){
 const [open,toggle]=useState(false);
 return <section className="draw-pause">
  <button type="button" className="button" aria-expanded={open} onClick={()=>toggle(!open)}>{open?'收起暂停办理':'查看暂停办理'}</button>
  {open&&<div className="pause-body"><Review {...props} key={props.orderId}/></div>}
 </section>;
}
