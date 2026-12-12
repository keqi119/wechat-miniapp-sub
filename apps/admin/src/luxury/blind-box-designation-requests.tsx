import {useCallback,useRef,useState} from 'react';
import {api,money} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {beijingField,type Custody} from './blind-box-custody-model';
import {DesignatedPrecheck} from './blind-box-designated';

const statuses={REQUESTED:'待办理',CANCELLED:'已撤回',DECLINED:'已退回',EXPIRED:'已过期',CLOSED:'已关闭'};
const when=(v:string)=>beijingField(v).slice(0,16).replace('T',' ');
export type Designation={
 id:string;orderId:string;custodyId:string;modelId:string;label:string;year:number;
 fromOriginalPool:boolean;revision:number;status:keyof typeof statuses;reason:string|null;
 startsAt:string;endsAt:string;days:number;outboundLocation:string;returnLocation:string;
 locked:false;canPay:false;dailyFen:number;designatedFeeFen:number;serviceFeeFen:number;subtotalFen:number;
};
function verify(v:Designation,orderId:string){
 if(v?.orderId!==orderId||!v.id||!v.modelId||!v.custodyId||!v.label||!Number.isInteger(v.year)||!v.outboundLocation||
  !v.returnLocation||typeof v.fromOriginalPool!=='boolean'||!Object.hasOwn(statuses,v.status)||
  !Number.isSafeInteger(v.revision)||v.revision<0||v.canPay!==false||v.locked!==false||
  !Number.isInteger(v.days)||v.days<3||v.days>14||Date.parse(v.endsAt)-Date.parse(v.startsAt)!==v.days*86400000||
  v.dailyFen!==99900||v.serviceFeeFen!==80000||v.designatedFeeFen!==v.dailyFen*v.days||v.subtotalFen!==v.serviceFeeFen+v.designatedFeeFen)
  throw Error('换车申请内容与本单或计费规则不一致，请刷新核对。');
 return v;
}

function Pending({path,request:v,row,write,reload}:{path:string;request:Designation;row?:Custody;write:boolean;reload:()=>void}){
 const [mode,show]=useState<'check'|'decline'|null>(null),[reason,change]=useState(''),[error,fail]=useState<unknown>();
 const [busy,setBusy]=useState(false),guard=useRef(false);
 const canCheck=row&&!row.returnedAt&&Date.parse(row.deliveredAt)<=Date.now()&&Date.now()<Date.parse(v.startsAt);
 async function decline(){
  if(guard.current||!write||!reason.trim())return;
  guard.current=true;setBusy(true);fail(undefined);
  try{
   const result=await api.request<Designation>(path+'/designations/'+encodeURIComponent(v.id)+'/decline',{
    method:'POST',permission:'luxury.write',body:{revision:v.revision,reason:reason.trim()}});
   if(verify(result,v.orderId).id!==v.id||result.status!=='DECLINED'||result.revision!==v.revision+1)throw Error('退回结果待核对，请刷新本单。');
   reload();
  }catch(e){fail(e);}finally{guard.current=false;setBusy(false);}
 }
 return <>
  <div className="blind-application-line">
   <strong>指定换车 · 待办理</strong>
   <span>{v.label} · {v.year} 款 · {v.fromOriginalPool?'原套餐':'跨套餐'}</span>
   <span>{when(v.startsAt)} 至 {when(v.endsAt)} · {v.days} 天</span>
   <span>预估 {money(v.subtotalFen)}，运输另计</span>
   <div>
    {canCheck&&<button type="button" className="button" disabled={busy} aria-expanded={mode==='check'} onClick={()=>{show(mode==='check'?null:'check');fail(undefined);}}>办理申请</button>}
    {write&&<button type="button" className="text-button" disabled={busy} onClick={()=>{show(mode==='decline'?null:'decline');fail(undefined);}}>无法安排</button>}
   </div>
  </div>
  <div className="blind-application-route"><span>换出　{v.outboundLocation}</span><span>归还　{v.returnLocation}</span>
   <span>指定费 {money(v.designatedFeeFen)} ＋ 服务费 {money(v.serviceFeeFen)} · 未锁车</span></div>
  {!canCheck&&<p role="status">当前车辆已交还或换出时间已过，请刷新本单核对。</p>}
  {mode==='check'&&row&&canCheck&&<DesignatedPrecheck row={row} path={path} request={v} close={()=>show(null)}/>}
  {mode==='decline'&&write&&<form className="blind-application-line" onSubmit={e=>{e.preventDefault();void decline();}}>
   <label>告知客户的原因<input required disabled={busy} value={reason} maxLength={240} onChange={e=>change(e.target.value)}/></label>
   <button type="submit" className="button" disabled={busy||!reason.trim()}>确认退回</button>
   <button type="button" className="text-button" disabled={busy} onClick={()=>{show(null);fail(undefined);}}>取消</button>
  </form>}
  {error!=null&&<ErrorNotice error={error}/>}
 </>;
}

export function DesignationRequests({orderId,path,rows,write,refreshKey}:{orderId:string;path:string;rows:Custody[];write:boolean;refreshKey:number}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<{orderId:string;items:Designation[]}>(path+'/designations',{signal,permission:'luxury.read'});
  if(result.orderId!==orderId||!Array.isArray(result.items))throw Error('未取得本单指定换车申请，请刷新。');
  const items=result.items.map(row=>verify(row,orderId));
  if(items.filter(r=>r.status==='REQUESTED').length>1)throw Error('本单待处理申请有冲突，请刷新核对。');
  return items;
 },[orderId,path,refreshKey]);
 const read=useRead(load);
 if(read.error)return <div className="blind-application"><ErrorNotice error={read.error}/><button type="button" className="text-button" onClick={read.retry}>重读指定换车申请</button></div>;
 if(!read.value?.length)return null;
 const pending=read.value.find(r=>r.status==='REQUESTED'),prior=read.value.filter(r=>r!==pending);
 return <section className="blind-application" aria-label="客户指定换车申请">
  {pending&&<Pending key={pending.id+'-'+pending.revision} path={path} request={pending} row={rows.find(c=>c.id===pending.custodyId&&c.orderId===orderId)} write={write} reload={read.retry}/>}
  {!!prior.length&&<details><summary>历史指定换车申请 · {prior.length} 笔　最近{statuses[prior[0].status]}</summary>
   {prior.map(v=><div key={v.id} className="blind-application-route"><span>{v.label} · {v.year} 款</span><span>{when(v.startsAt)} · {v.days} 天</span>
    <span>{statuses[v.status]}　{v.reason}</span></div>)}</details>}
 </section>;
}
