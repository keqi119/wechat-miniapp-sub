import {useCallback,useRef,useState} from 'react';
import {api,ApiError} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import './draw-pause.css';

type Props={orderId:string;write:boolean;onChanged?:()=>void};
const labels={AVAILABLE:'待客户申请',REQUESTED:'待安排恢复',APPROVED:'已安排',
 CALENDAR_REQUIRED:'工作日历待补充',NO_WINDOW:'有效期内无可预约时间',EXPIRED:'已到期',IN_USE:'已交车',UNAVAILABLE:'暂不可办理'};
const delivery={READY:'待客户免费首抽',DRAWN:'待客户确认车辆',CONFIRMED:'待核对签署与交付'};
type Choice='APPROVE'|'DECLINE'|'CANCEL';
type Input={action:Choice;revision:number;sourceHash:string;idempotencyKey:string;receiver?:string;returnLocation?:string;reason?:string};
type Data={orderId:string;state:keyof typeof labels;asOf:number;requestedAt?:number;plannedAt?:number;endsAt?:number;
 location?:string;receiver?:string;returnLocation?:string;allocationId?:string;allocationStatus?:keyof typeof delivery;
 availableVehicles?:number;scarce?:boolean;earliestResumeAt:number|null;expiresAt:number;reason?:string;
 actions:string[];enabled:boolean;revision:number;sourceHash:string};
const time=(t:number)=>new Date(t+8*3600000).toISOString().slice(0,19).replace('T',' ');
function checked(v:Data,orderId:string){
 if(v?.orderId!==orderId||!Object.hasOwn(labels,v.state)||!Number.isSafeInteger(v.revision)||v.revision<0||
   !/^[a-f0-9]{64}$/.test(v.sourceHash)||!Array.isArray(v.actions)||!v.actions.every(k=>['APPROVE','DECLINE','CANCEL'].includes(k))||
   typeof v.enabled!=='boolean'||!Number.isSafeInteger(v.asOf)||
   ['REQUESTED','APPROVED'].includes(v.state)&&(!v.requestedAt||!v.plannedAt||v.requestedAt>v.asOf||v.plannedAt<=v.requestedAt||
    v.plannedAt>=v.expiresAt||v.earliestResumeAt&&v.plannedAt<v.earliestResumeAt||!v.location?.trim())||
   v.actions.includes('APPROVE')&&(v.state!=='REQUESTED'||!Number.isInteger(v.availableVehicles)||v.availableVehicles!<0)||
   v.state==='APPROVED'&&(!v.allocationId||!v.endsAt||v.endsAt<=v.plannedAt!||v.endsAt>v.expiresAt||
    !v.receiver?.trim()||!v.returnLocation?.trim()||!v.allocationStatus||!Object.hasOwn(delivery,v.allocationStatus)))
  throw Error('预约与原订单或收车凭据不一致，请刷新。');
 return v;
}

function Arrange({s,write,refresh,path,onChanged}:{s:Data;refresh:()=>void;path:string}&Props){
 const [point,to]=useState(''),[receiver,who]=useState(''),[reason,why]=useState('');
 const [busy,sending]=useState(false),[retry,save]=useState<Input>(),[stale,block]=useState(false),[error,fail]=useState<unknown>();
 const lock=useRef(false);
 const allowed=(action:Choice)=>s.enabled&&write&&s.actions.includes(action);
 const accept=s.state==='REQUESTED'&&allowed('APPROVE');
 const other:Choice|null=s.state==='REQUESTED'&&allowed('DECLINE')?'DECLINE':
  s.state==='APPROVED'&&s.allocationStatus!=='CONFIRMED'&&allowed('CANCEL')?'CANCEL':null;
 const disabled=busy||!!retry||stale;
 async function submit(action:Choice){
  if(stale||lock.current||!allowed(action)||retry&&retry.action!==action)return;
  const body:Input=retry??{action,sourceHash:s.sourceHash,revision:s.revision,idempotencyKey:crypto.randomUUID(),
   ...(action==='APPROVE'?{receiver:receiver.trim(),returnLocation:point.trim()}:{reason:reason.trim()})};
  lock.current=true;sending(true);fail(undefined);
  try{
   const result=checked(await api.request<Data>(path,{method:'POST',permission:'luxury.write',body}),s.orderId);
   if(result.revision!==s.revision+1||(action==='APPROVE'?result.state!=='APPROVED':['REQUESTED','APPROVED'].includes(result.state)))
    throw Error('请重新读取本次预约的审核状态。');
   save(undefined);block(true);refresh();onChanged?.();
  }catch(e){
   const repeat=e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500&&e.code!=='BLIND_BOX_TRANSACTIONS_DISABLED');
   save(repeat?body:undefined);block(!repeat);fail(e);
  }finally{lock.current=false;sending(false);}
 }
 return <section className="draw-flex-pause draw-resume">
  <div className="draw-ledger-line"><h4>恢复用车</h4>
   <strong>{s.allocationStatus?(s.endsAt!<=s.asOf?'档期已过，需重新核对':delivery[s.allocationStatus]):labels[s.state]}</strong>
  </div>
  {s.plannedAt&&<div className="flex-appointments">
   <div>计划交车（北京）<b>{time(s.plannedAt)}</b></div><div>交车地点<b>{s.location}</b></div>
   {s.availableVehicles!=null&&<div>可用实车<b>{s.availableVehicles} 台</b></div>}
   {s.endsAt&&<div>本次实车安排至（北京）<b>{time(s.endsAt)}</b></div>}
  </div>}
  {s.receiver&&<p>交接方　{s.receiver}　·　交还地点　{s.returnLocation}</p>}
  {s.reason&&<p>上次处理说明　{s.reason}</p>}
  {s.state==='CALENDAR_REQUIRED'&&<p>请在排期日历核对并发布覆盖预约日期的工作日历。</p>}
  {s.state==='REQUESTED'&&<p>{s.scarce?'客户申请核对稀缺档期，不能保证抽中指定车型。':''}
   {s.availableVehicles===0?'暂无覆盖本次档期的可用车。请核对库存、保险和合作有效期。':
    s.plannedAt!<s.asOf?'原定交车时间已过，请退回并与客户重新预约。':
    '确认后预留原签套餐内一台可用实车，客户可免费首抽。正式交车前继续暂停计时。'}</p>}
  {accept&&<div className="flex-appointments">
   <label>交接服务点或人员<input maxLength={80} value={receiver} onChange={e=>who(e.target.value)} disabled={disabled}/></label>
   <label>计划交还地点<input maxLength={120} value={point} onChange={e=>to(e.target.value)} disabled={disabled}/></label>
   <button className="button primary" type="button" onClick={()=>submit('APPROVE')}
    disabled={disabled||!s.availableVehicles||!receiver.trim()||!point.trim()}>确认安排并预留实车</button>
  </div>}
  {s.state==='APPROVED'&&<p>恢复时先用已付余额，沿用本月里程。实际交车后再计时。</p>}
  {other&&<details>
   <summary>{other==='CANCEL'?'取消本次预约':'无法按期交车'}</summary>
   {other==='CANCEL'&&<p>只释放本次预约的实车。订阅仍暂停，不自动收费。</p>}
   <label>处理说明<input maxLength={320} disabled={disabled} value={reason} onChange={e=>why(e.target.value)}/></label>
   <button type="button" className="button" disabled={disabled||!reason.trim()} onClick={()=>submit(other)}>
    {other==='CANCEL'?'确认取消预约':'退回恢复申请'}</button>
  </details>}
  {!!error&&<ErrorNotice error={error} retry={refresh}/>}
  {retry&&<button type="button" className="button" disabled={busy} onClick={()=>submit(retry.action)}>重试原操作</button>}
 </section>;
}
export function DrawResume(props:Props){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(props.orderId)+'/flex-resume';
 const read=useRead(useCallback(async(signal?:AbortSignal)=>checked(await api.request<Data>(path,{signal,permission:'luxury.read'}),
  props.orderId),[props.orderId,path]));
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <p role="status">正在核对恢复预约…</p>;
 return <Arrange {...props} path={path} refresh={read.retry} s={read.value} key={props.orderId+read.value.sourceHash+read.value.revision}/>;
}
