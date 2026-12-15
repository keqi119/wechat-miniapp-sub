import {useCallback,useRef,useState} from 'react';
import {api,can,ApiError} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import './draw-pause.css';

const labels={NONE:'尚未申请暂停',REQUESTED:'待安排收车',APPROVED:'待实际收车',DECLINED:'已退回',
 WITHDRAWN:'已撤回',PAUSED:'已收车暂停',REVIEW:'交还待核对',UNAVAILABLE:'未在用车'};
type Props={orderId:string;write:boolean;onChanged?:()=>void};
type Data={orderId:string;state:keyof typeof labels;requestedAt:number|null;plannedAt:number|null;
 approvedAt:number|null;location:string;receiver:string;reason:string;enabled:boolean;actions:string[];
 exchangeReturnedAt?:number;effectiveAt:number|null;earliestResumeAt:number|null;revision:number;sourceHash:string};
function time(n:number){return new Date(n+28800000).toISOString().slice(0,19).replace('T',' ');}
function check(v:Data,orderId:string){
 if(v?.orderId!==orderId||!Object.hasOwn(labels,v.state)||!Number.isSafeInteger(v.revision)||v.revision<0||
  !/^[a-f0-9]{64}$/.test(v.sourceHash)||!Array.isArray(v.actions)||
  !v.actions.every(k=>['APPROVE','DECLINE','EXCUSE'].includes(k))||
  ['REQUESTED','APPROVED'].includes(v.state)&&(!v.requestedAt||!v.plannedAt||v.plannedAt-v.requestedAt<72*3600000)||
  v.exchangeReturnedAt!==undefined&&(v.state!=='REVIEW'||!Number.isSafeInteger(v.exchangeReturnedAt)||v.exchangeReturnedAt<=0||v.exchangeReturnedAt>8e15)||
  v.state==='APPROVED'&&(!v.approvedAt||!v.location?.trim()||!v.receiver?.trim())||
  v.state==='PAUSED'&&(!v.effectiveAt||!v.earliestResumeAt||v.earliestResumeAt<v.effectiveAt))
  throw Error('申请时间或归属不一致，请与原单核对。');
 return v;
}
type Choice='APPROVE'|'DECLINE'|'EXCUSE';
type Input={revision:number;sourceHash:string;action:Choice;idempotencyKey:string;
 reason?:string;location?:string;receiver?:string;cause?:string;fileIds?:string[]};
function Arrangement({s,path,write,onChanged,refresh}:{s:Data;path:string;refresh:()=>void}&Props){
 const [receiver,who]=useState(''),[location,where]=useState(''),[reason,why]=useState('');
 const [cause,select]=useState('SUPPLIER'),[files,attach]=useState<string[]>([]);
 const [pending,save]=useState<Input>(),[busy,sending]=useState(false),[error,fail]=useState<unknown>();
 const [stale,block]=useState(false),locked=useRef(false);
 const allowed=(k:string)=>write&&s.enabled&&s.actions.includes(k);
 const permissions=api.session?.user.permissions??[];
 const approve=s.state==='REQUESTED'&&allowed('APPROVE');
 const decline=s.state==='REQUESTED'&&allowed('DECLINE');
 const excuse=s.state==='REVIEW'&&allowed('EXCUSE')&&can(permissions,'files.write');
 const frozen=busy||!!pending||stale;
 async function submit(action:Choice){
  if(locked.current||stale||pending&&pending.action!==action||!allowed(action))return;
  const body=pending??{revision:s.revision,sourceHash:s.sourceHash,action,idempotencyKey:crypto.randomUUID(),
   ...(action==='APPROVE'?{location:location.trim(),receiver:receiver.trim()}:{reason:reason.trim()}),
   ...(action==='EXCUSE'?{cause,fileIds:files}:{})};
  locked.current=true;sending(true);fail(undefined);
  try{
   const result=check(await api.request<Data>(path,{method:'POST',body,permission:'luxury.write'}),s.orderId);
   if(result.revision!==s.revision+1||result.state!==({APPROVE:'APPROVED',DECLINE:'DECLINED',EXCUSE:'PAUSED'} as const)[action])
    throw Error('处理结果有变化，请刷新暂停记录。');
   save(undefined);block(true);refresh();onChanged?.();
  }catch(e){
   const retry=e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500&&e.code!=='BLIND_BOX_TRANSACTIONS_DISABLED');
   save(retry?body:undefined);block(!retry);fail(e);
  }finally{locked.current=false;sending(false);}
 }
 return <section className="draw-flex-pause">
  <div className="draw-ledger-line"><h4>暂停用车</h4><strong>{s.exchangeReturnedAt?'指定车已收回':labels[s.state]}</strong>
  </div>
  {s.requestedAt&&s.plannedAt&&<div className="flex-appointments">
   <div>申请时间（北京）<b>{time(s.requestedAt)}</b></div>
   <div>计划交还（北京）<b>{time(s.plannedAt)}</b></div>
  </div>}
  {s.location&&s.receiver&&<p>交还地点　{s.location}　·　接收方　{s.receiver}</p>}
  {s.reason&&<p>退回说明　{s.reason}</p>}
  {s.state==='PAUSED'&&s.effectiveAt&&<p>实际收车 {time(s.effectiveAt)}。未用时长和本期里程余额已保留。</p>}
  {['REQUESTED','APPROVED'].includes(s.state)&&<p>确认安排后仍正常计时。请在实车交接中登记收车，核对后以实际收车时间暂停。无需先抽车，不收暂停费。</p>}
  {approve&&<div className="flex-appointments">
   <label>交还地点<input value={location} maxLength={120} onChange={e=>where(e.target.value)} disabled={frozen}/></label>
   <label>接收服务点或人员<input value={receiver} maxLength={80} onChange={e=>who(e.target.value)} disabled={frozen}/></label>
   <button type="button" className="button primary" disabled={frozen||!receiver.trim()||!location.trim()} onClick={()=>submit('APPROVE')}>确认收车安排</button>
  </div>}
  {decline&&<details><summary>无法按时接收</summary>
   <label>退回说明<input value={reason} disabled={frozen} maxLength={320} onChange={e=>why(e.target.value)}/></label>
   <button type="button" className="button" disabled={frozen||!reason.trim()} onClick={()=>submit('DECLINE')}>退回申请</button>
  </details>}
  {s.state==='REVIEW'&&(s.exchangeReturnedAt?
   <p>收车时间 {time(s.exchangeReturnedAt)}。正常返程请继续办理交车。仅供方原因中断用车或无法按约接收时，在下方核对凭证。</p>:
   <p>已实际收车，尚未满足自主暂停条件。请先核对交还原因及实车凭证。</p>)}
  {excuse&&<details><summary>核对非客户原因交还</summary>
   {s.exchangeReturnedAt&&<p>确认后将以实际收车时间暂停订阅，同时释放尚未交付的返程车。已发生的换车费用另行核算。</p>}
    <label>交还原因<select value={cause} disabled={frozen} onChange={e=>select(e.target.value)}>
    <option value="SUPPLIER">供方中断服务或车辆安全原因</option>
    <option value="REFUSED_RETURN">供方无法按约接收</option>
   </select></label>
   <label>情况说明<input maxLength={320} value={reason} disabled={frozen} onChange={e=>why(e.target.value)}/></label>
   <FormFields fields={[{key:'proof',kind:'files',label:'交还原因凭证',required:true,
    downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]} values={{proof:files}}
    setValues={v=>attach(v.proof as string[])} disabled={frozen}/>
   <p>按已核实的交还记录办理，无须等待 7 天。另需核对的停供或拒收期间请保留单独凭证。</p>
   <button type="button" className="button" disabled={frozen||!reason.trim()||!files.length||files.length>6} onClick={()=>submit('EXCUSE')}>确认交还原因并暂停</button>
  </details>}
  {!!error&&<ErrorNotice error={error} retry={refresh}/>}
  {pending&&<button type="button" className="button" disabled={busy} onClick={()=>submit(pending.action)}>重试原操作</button>}
 </section>;
}
export function DrawPause(props:Props){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(props.orderId)+'/flex-pause';
 const load=useCallback(async(signal?:AbortSignal)=>check(await api.request<Data>(path,{signal,permission:'luxury.read'}),props.orderId),[path,props.orderId]);
 const read=useRead(load);
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <p role="status">正在核对暂停申请…</p>;
 return <Arrangement {...props} key={read.value.revision} s={read.value} path={path} refresh={read.retry}/>;
}
