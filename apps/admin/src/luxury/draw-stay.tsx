import {useCallback,useRef,useState} from 'react';
import {api,ApiError,money} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import './draw-pause.css';

type Props={orderId:string;custodyId:string;write:boolean;onChanged?:()=>void};
type Action='OFFER'|'DECLINE';
type Input={action:Action;revision:number;sourceHash:string;idempotencyKey:string;handoverLocation?:string;reason?:string};
type Data={orderId:string;custodyId:string;state:string;vin:string;startsAt:number;endsAt:number;estimatedFen:number;
 dailyFen:number;actions:Action[];enabled:boolean;revision:number;sourceHash:string};
const time=(t:number)=>new Date(t+8*3600000).toISOString().slice(0,t%1000?23:19).replace('T',' ');

function checked(v:Data,orderId:string,custodyId:string){
 if(v?.orderId!==orderId||v.custodyId!==custodyId||!Number.isSafeInteger(v.revision)||v.revision<1||
   !/^[a-f0-9]{64}$/.test(v.sourceHash)||!Array.isArray(v.actions)||typeof v.enabled!=='boolean'||
   !v.actions.every(a=>a==='OFFER'||a==='DECLINE'))throw Error('留用记录与当前订单不一致，请刷新。');
 if(v.state==='REQUESTED'&&(!v.vin||!Number.isSafeInteger(v.startsAt)||!Number.isSafeInteger(v.endsAt)||
   v.startsAt<=0||v.startsAt>=v.endsAt||v.endsAt>8e15||v.dailyFen!==99900||
   !Number.isSafeInteger(v.estimatedFen)||v.estimatedFen<0||
   v.estimatedFen!==Math.round((v.endsAt-v.startsAt)*v.dailyFen/86400000)))throw Error('留用费用或期间发生变化，请重新核对。');
 return v;
}

function Issue({s,write,refresh,path,onChanged}:{s:Data;refresh:()=>void;path:string}&Props){
 const [location,to]=useState(''),[reason,why]=useState('');
 const [busy,sending]=useState(false),[retry,save]=useState<Input>(),[stale,block]=useState(false),[error,fail]=useState<unknown>();
 const lock=useRef(false);
 const allowed=(action:Action)=>s.enabled&&write&&s.state==='REQUESTED'&&s.actions.includes(action);
 const disabled=busy||!!retry||stale;
 async function submit(action:Action){
  if(stale||lock.current||!allowed(action)||retry&&retry.action!==action)return;
  const body:Input=retry??{action,sourceHash:s.sourceHash,revision:s.revision,idempotencyKey:crypto.randomUUID(),
   ...(action==='OFFER'?{handoverLocation:location.trim()}:{reason:reason.trim()})};
  lock.current=true;sending(true);fail(undefined);
  try{
   const result=checked(await api.request<Data>(path,{method:'POST',permission:'luxury.write',body}),s.orderId,s.custodyId);
   if(result.revision!==s.revision+1||result.state!==(action==='OFFER'?'OFFERED':'DECLINED'))throw Error('留用状态已变化，请刷新。');
   save(undefined);block(true);refresh();onChanged?.();
  }catch(e){
   const repeat=e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500&&e.code!=='BLIND_BOX_TRANSACTIONS_DISABLED');
   save(repeat?body:undefined);block(!repeat);fail(e);
  }finally{lock.current=false;sending(false);}
 }
 if(s.state!=='REQUESTED')return <p role="status">{s.state==='OFFERED'?'已发送报价，等待客户确认。':
  s.state==='DECLINED'?'已退回申请。':'本次申请状态已变化，请刷新实车记录。'}</p>;
 return <section className="draw-flex-pause draw-stay">
  <div className="draw-ledger-line"><h4>原车留用申请</h4><strong>待处理</strong></div>
  <div className="flex-appointments">
   <div>在用车辆 VIN<b>{s.vin}</b></div>
   <div>开始（北京）<b>{time(s.startsAt)}</b></div><div>结束（北京）<b>{time(s.endsAt)}</b></div>
   <div>预计留用费<b>{money(s.estimatedFen)}</b></div>
  </div>
  <p>另按 999 元／日折算实际分钟。各方签署后生效，实际交还后结算。</p>
  {allowed('OFFER')&&<div className="flex-appointments">
   <label>期满交还地点<input disabled={disabled} value={location} onChange={e=>to(e.target.value)} maxLength={200}/></label>
   <button className="button primary" type="button" disabled={disabled||location.trim().length<2}
    onClick={()=>submit('OFFER')}>核验并发送报价</button>
  </div>}
  {allowed('DECLINE')&&<details>
   <summary>无法安排留用</summary>
   <label>向客户说明原因<input disabled={disabled} value={reason} onChange={e=>why(e.target.value)} maxLength={320}/></label>
   <button type="button" className="button" disabled={disabled||!reason.trim()} onClick={()=>submit('DECLINE')}>退回申请</button>
  </details>}
  {error!=null&&<ErrorNotice error={error}/>}
  {retry&&<button type="button" className="button" disabled={busy} onClick={()=>submit(retry.action)}>核对上次操作</button>}
  {stale&&<button type="button" className="button" onClick={refresh}>刷新留用申请</button>}
 </section>;
}

export function DrawStay(props:Props){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(props.orderId)+'/flex-stay';
 const read=useRead(useCallback(async(signal?:AbortSignal)=>checked(await api.request<Data>(path,{signal,permission:'luxury.read'}),
  props.orderId,props.custodyId),[props.orderId,props.custodyId,path]));
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <p role="status">正在核对原车留用申请…</p>;
 return <Issue {...props} path={path} refresh={read.retry} s={read.value} key={props.orderId+read.value.sourceHash+read.value.revision}/>;
}
