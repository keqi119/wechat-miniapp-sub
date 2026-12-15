import {useCallback,useEffect,useRef,useState} from 'react';
import {DesignationTransfers} from './blind-box-designation-transfers';
import {api,money} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {beijingField,type Custody} from './blind-box-custody-model';
import {DesignationStatements} from './blind-box-designation-settlements';
import {DesignationSigning} from './blind-box-designation-signing';
import {DesignatedPrecheck} from './blind-box-designated';

const statuses={CONFIRMED:'已预付 · 待交接',REQUESTED:'待办理',CANCELLED:'已撤回',DECLINED:'已退回',EXPIRED:'已过期',CLOSED:'已关闭'};
const when=(v:string)=>beijingField(v).slice(0,16).replace('T',' ');
export type Designation={
 id:string;orderId:string;custodyId:string;modelId:string;label:string;year:number;
 settlement?:string;transferStage?:string;paymentReview?:boolean;fromOriginalPool:boolean;revision:number;status:keyof typeof statuses;reason:string|null;
 startsAt:string;endsAt:string;days:number;outboundLocation:string;returnLocation:string;
 offer?:{id:string;revision:number;sourceHash:string;status:'HELD'|'RELEASED'|'EXPIRED'|'CONFIRMED'|'CANCELLED'|'COMPLETED';expiresAt:string;createdAt:string;
  requiresB03:boolean;lessorName:string;transportFen:number;totalFen:number;region:string;distanceMeters:number;canPay:false;
  returnDocument?:'B05';returnKind:'END_SEGMENT'|'ORIGINAL_MODEL'|'PACKAGE_REDRAW';reason?:string};
 locked:boolean;canPay:false;dailyFen:number;designatedFeeFen:number;serviceFeeFen:number;subtotalFen:number;
};
export function verifyDesignation(v:Designation,orderId:string){
 if(v?.orderId!==orderId||!v.id||!v.modelId||!v.custodyId||!v.label||!Number.isInteger(v.year)||!v.outboundLocation||
  !v.returnLocation||typeof v.fromOriginalPool!=='boolean'||!Object.hasOwn(statuses,v.status)||
  !Number.isSafeInteger(v.revision)||v.revision<0||v.canPay!==false||v.locked!==(v.offer?.status==='HELD'||v.offer?.status==='CONFIRMED')||(v.status==='CONFIRMED')!==(v.offer?.status==='CONFIRMED')||
  !Number.isInteger(v.days)||v.days<3||v.days>14||Date.parse(v.endsAt)-Date.parse(v.startsAt)!==v.days*86400000||
  v.dailyFen!==99900||v.serviceFeeFen!==80000||v.designatedFeeFen!==v.dailyFen*v.days||v.subtotalFen!==v.serviceFeeFen+v.designatedFeeFen)
  throw Error('换车申请内容与本单或计费规则不一致，请刷新核对。');
 const o=v.offer;
 if(o&&(!o.id||!/^[0-9a-f]{64}$/.test(o.sourceHash)||!Number.isSafeInteger(o.revision)||o.revision<0||
   !['HELD','EXPIRED','RELEASED','CONFIRMED','CANCELLED','COMPLETED'].includes(o.status)||
   (o.status==='COMPLETED'&&(v.status!=='CLOSED'||v.revision!==2||o.revision!==2))||(o.status==='CANCELLED'&&(v.status!=='CANCELLED'||v.revision!==2||o.revision!==2))||o.canPay!==false||!o.lessorName||typeof o.requiresB03!=='boolean'||
   !(Date.parse(o.expiresAt)>Date.parse(o.createdAt)&&Date.parse(o.expiresAt)<=Date.parse(v.startsAt))||
   (v.locked&&v.status!=='REQUESTED'&&(v.status!=='CONFIRMED'||v.revision!==1||o.revision!==1))||!['END_SEGMENT','ORIGINAL_MODEL','PACKAGE_REDRAW'].includes(o.returnKind)||
   (o.returnDocument!==undefined&&(o.returnDocument!=='B05'||o.returnKind==='END_SEGMENT'))||
   !Number.isSafeInteger(o.distanceMeters)||o.distanceMeters<0||o.distanceMeters>2147483647||
   (o.region!=='INSIDE_OUTER_RING'&&(o.region!=='OUTSIDE_OUTER_RING'||!o.distanceMeters))||
   o.transportFen!==(o.region==='INSIDE_OUTER_RING'?0:Math.floor((o.distanceMeters*750+500)/1000))||
   o.totalFen!==v.subtotalFen+o.transportFen))throw Error('预留信息与当前申请不一致，请刷新核对。');
 return v;
}

type Disclosure={
 returnWindow?:{code:'B05';startsAt:string;endsAt:string};returnKind:'END_SEGMENT'|'ORIGINAL_MODEL'|'PACKAGE_REDRAW';
 orderId:string;designationId:string;offerId:string;offerHash:string;offerRevision:number;expiresAt:string;totalFen:number;
 model:string;year:number;plate:string;vin:string;condition:string;lessorName:string;requiresB03:boolean;
 policies:{insurer:string;files:unknown[]}[];checkedAt:string;receiptAt:string|null;presentedAt:string|null;fingerprint:string;
};
function SigningFacts({path,request:v,write}:{path:string;request:Designation;write:boolean}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const o=v.offer;
  if(!v.locked||!o)throw Error('请刷新预留状态。');
  const url=path+'/designations/'+encodeURIComponent(v.id)+'/offers/'+encodeURIComponent(o.id)+'/disclosure';
  const d=await api.request<Disclosure>(url,{signal,permission:'luxury.read'});
  if(d.orderId!==v.orderId||d.designationId!==v.id||d.offerId!==o.id||d.offerHash!==o.sourceHash||d.offerRevision!==o.revision||
    d.returnKind!==o.returnKind||d.returnWindow?.code!==o.returnDocument||
    (d.returnWindow!==undefined&&(!d.returnWindow||d.returnWindow.startsAt!==v.endsAt||
     !(Date.parse(d.returnWindow.endsAt)>Date.parse(v.endsAt)&&Date.parse(d.returnWindow.endsAt)-Date.parse(v.endsAt)<=720*3600000)))||
    d.expiresAt!==o.expiresAt||d.totalFen!==o.totalFen||d.lessorName!==o.lessorName||d.requiresB03!==o.requiresB03||
    d.model!==v.label||d.year!==v.year||!d.vin||!d.plate||!d.condition||!Array.isArray(d.policies)||!d.policies.length||
    !d.policies.every(p=>p.files?.length)||!/^[0-9a-f]{64}$/.test(d.fingerprint)||!(Date.parse(d.checkedAt)<Date.parse(o.expiresAt))||
    (d.receiptAt&&(!d.presentedAt||!(Date.parse(d.receiptAt)>=Date.parse(d.presentedAt)&&Date.parse(d.receiptAt)<=Date.parse(d.checkedAt)))))
   throw Error('签前资料与当前预留不一致，请刷新本单。');
  return d;
 },[path,v]);
 const read=useRead(load),d=read.value;
 return <div aria-label="实车与查收情况" role="region">
  {read.error?<ErrorNotice error={read.error}/>:d?<div className="blind-application-route">
   <span><strong>{d.plate}</strong>　{d.vin}</span>
   <span>车况　{d.condition}</span>
   {d.returnWindow&&<span>返程供车　{when(d.returnWindow.startsAt)} 至 {when(d.returnWindow.endsAt)} · 付款前签 B05</span>}
   <span>保单 {d.policies.length} 份 · 附件 {d.policies.reduce((n,p)=>n+p.files.length,0)} 份</span>
   <span>{d.presentedAt?'首次展示 '+when(d.presentedAt):'客户尚未查看'}</span>
   <span>{d.receiptAt?'客户已查收 '+when(d.receiptAt):'待客户确认查收'}</span>
   <span>核对时间 {when(d.checkedAt)}</span>
  </div>:<span role="status">正在核对车源及本车保单…</span>}
  {(!!read.error||!!d)&&<button type="button" className="text-button" onClick={read.retry}>刷新查收状态</button>}
  {d?.receiptAt&&v.offer&&<DesignationSigning key={d.fingerprint} url={path+'/designations/'+encodeURIComponent(v.id)+'/offers/'+encodeURIComponent(v.offer.id)+'/signing'}
   write={write} request={v} fingerprint={d.fingerprint} receiptAt={d.receiptAt}/>}
 </div>;
}

function Pending({path,request:v,row,write,reload}:{path:string;request:Designation;row?:Custody;write:boolean;reload:()=>void}){
 const [mode,show]=useState<'check'|'release'|'decline'|'facts'|null>(null),[reason,change]=useState(''),[error,fail]=useState<unknown>();
 const [busy,setBusy]=useState(false),guard=useRef(false);
 const canCheck=row&&!row.returnedAt&&Date.parse(row.deliveredAt)<=Date.now()&&Date.now()<Date.parse(v.startsAt);
 const o=v.offer,releasing=mode==='release';
 useEffect(()=>{
  if(!v.locked||!o)return;
  const ms=Date.parse(o.expiresAt)-Date.now();
  if(ms<=0)return;
  const timer=window.setTimeout(reload,Math.min(ms+200,2147483000));
  return ()=>window.clearTimeout(timer);
 },[v.locked,o,reload]);
 async function decide(){
  if(guard.current||!write||!reason.trim())return;
  guard.current=true;setBusy(true);fail(undefined);
  try{
   const url=path+'/designations/'+encodeURIComponent(v.id);
   const task=releasing&&o?{suffix:'/offers/'+encodeURIComponent(o.id)+'/release',body:{revision:o.revision,sourceHash:o.sourceHash,reason:reason.trim()}}:
    {suffix:'/decline',body:{revision:v.revision,reason:reason.trim()}};
   const result=await api.request<Designation>(url+task.suffix,{method:'POST',permission:'luxury.write',body:task.body});
   if(verifyDesignation(result,v.orderId).id!==v.id||(releasing?
    result.offer?.id!==o?.id||result.locked||result.status!=='REQUESTED':result.status!=='DECLINED'||result.revision!==v.revision+1))
    throw Error('处理结果待核对，请刷新本单。');
   reload();
  }catch(e){fail(e);}finally{guard.current=false;setBusy(false);}
 }
 return <>
  <div className="blind-application-line">
   <strong>指定换车 · {v.locked?'车源已预留':o?.status==='EXPIRED'?'预留已过期':o?.status==='RELEASED'?'预留已释放':'待办理'}</strong>
   <span>{v.label} · {v.year} 款 · {v.fromOriginalPool?'原套餐':'跨套餐'}</span>
   <span>{when(v.startsAt)} 至 {when(v.endsAt)} · {v.days} 天</span>
   {v.locked&&o?<span>合计 {money(o.totalFen)} · 预留至 {when(o.expiresAt)}</span>:<span>预估 {money(v.subtotalFen)}，运输另计</span>}
   <div>
    {v.locked&&<button type="button" className="button" disabled={busy} aria-expanded={mode==='facts'} onClick={()=>{show(mode==='facts'?null:'facts');fail(undefined);}}>{mode==='facts'?'收起签前资料':'核对签前资料'}</button>}
    {v.locked&&write&&<button className="button" type="button" disabled={busy} onClick={()=>{show('release');change('');fail(undefined);}}>释放预留</button>}
    {canCheck&&!v.locked&&<button type="button" className="button" disabled={busy} aria-expanded={mode==='check'} onClick={()=>{show(mode==='check'?null:'check');fail(undefined);}}>办理申请</button>}
    {write&&<button type="button" className="text-button" disabled={busy} onClick={()=>{show(mode==='decline'?null:'decline');change('');fail(undefined);}}>无法安排</button>}
   </div>
  </div>
  <div className="blind-application-route"><span>换出　{v.outboundLocation}</span><span>归还　{v.returnLocation}</span>
   <span>指定费 {money(v.designatedFeeFen)} ＋ 服务费 {money(v.serviceFeeFen)}{v.locked&&o?' ＋ 运输费 '+money(o.transportFen):' · 未锁车'}</span></div>
  {o&&<div className="blind-application-route">{v.locked?<><span>{o.lessorName} · {o.requiresB03?'跨出租方，需另办 B03':'同一出租方'}</span>
    <span>{o.region==='INSIDE_OUTER_RING'?'上海外环内':'上海外环外'} · 单程 {o.distanceMeters} 米</span>
    <span>{o.returnKind==='END_SEGMENT'?'本段结束直接交还':o.returnKind==='ORIGINAL_MODEL'?'返程优先原车型，不保证同一辆车':'返程预留套餐车源，待免费抽取'}</span>
    <span>预约未确认 · 签署进度见签前资料</span></>:<span>{o.reason||'请重新核对两程车源及费用'}</span>}</div>}
  {v.locked&&mode==='facts'&&<SigningFacts path={path} request={v} write={write}/>}
  {!canCheck&&<p role="status">当前车辆已交还或换出时间已过，请刷新本单核对。</p>}
  {mode==='check'&&row&&canCheck&&<DesignatedPrecheck row={row} path={path} request={v} reload={write?reload:undefined} close={()=>show(null)}/>}
  {(mode==='decline'||releasing&&o&&v.locked)&&write&&<form className="blind-application-line" onSubmit={e=>{e.preventDefault();void decide();}}>
   <label>告知客户的原因<input required disabled={busy} value={reason} maxLength={240} onChange={e=>change(e.target.value)}/></label>
   <button type="submit" className="button" disabled={busy||!reason.trim()}>{releasing?'确认释放':'确认退回'}</button>
   <button type="button" className="text-button" disabled={busy} onClick={()=>{show(null);fail(undefined);}}>取消</button>
  </form>}
  {error!=null&&<ErrorNotice error={error}/>}
 </>;
}

export function DesignationRequests({orderId,path,rows,write,refreshKey,onTransfer}:{orderId:string;path:string;rows:Custody[];write:boolean;refreshKey:number;onTransfer:()=>void}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<{orderId:string;items:Designation[]}>(path+'/designations',{signal,permission:'luxury.read'});
  if(result.orderId!==orderId||!Array.isArray(result.items))throw Error('未取得本单指定换车申请，请刷新。');
  const items=result.items.map(row=>verifyDesignation(row,orderId));
  if(items.filter(r=>r.status==='REQUESTED'||r.status==='CONFIRMED').length>1)throw Error('本单待处理申请有冲突，请刷新核对。');
  return items;
 },[orderId,path,refreshKey]);
 const read=useRead(load);
 if(read.error)return <div className="blind-application"><ErrorNotice error={read.error}/><button type="button" className="text-button" onClick={read.retry}>重读指定换车申请</button></div>;
 if(!read.value?.length)return null;
 const pending=read.value.find(r=>r.status==='REQUESTED'),booked=read.value.find(r=>r.status==='CONFIRMED');
 const prior=read.value.filter(r=>r!==pending&&r!==booked);
 return <section className="blind-application" aria-label="客户指定换车申请">
  {read.value.some(v=>v.paymentReview===true)&&<div role="alert">有换车款到账待核对。请按本订单的支付记录核对原预留和流水，处理前请勿再次收款或据此交车。</div>}
  {booked&&booked.offer&&<div>
   <div className="blind-application-line"><strong>指定换车 · 已预付 {money(booked.offer.totalFen)}</strong>
    <span>{booked.label} · {booked.year} 款 · {booked.days} 天</span><span>{booked.offer.lessorName}</span>
    <button type="button" className="text-button" onClick={read.retry}>刷新交接状态</button></div>
   <div className="blind-application-route"><span>换出　{when(booked.startsAt)} · {booked.outboundLocation}</span>
    <span>交还　{when(booked.endsAt)} · {booked.returnLocation}</span>
    <span>{booked.offer.returnKind==='END_SEGMENT'?'段末直接归还':booked.offer.returnKind==='ORIGINAL_MODEL'?'返程优先原车型，不保证同一辆车':'已预留套餐车源，返程时优先核对原车型'}</span>
   </div>
   <DesignationTransfers key={booked.id} path={path} id={booked.id} orderId={orderId} write={write} refresh={onTransfer} revision={refreshKey}/>
  </div>}
  {pending&&<Pending key={[pending.id,pending.revision,pending.offer?.id,pending.offer?.status].join('-')} path={path} request={pending} row={rows.find(c=>c.id===pending.custodyId&&c.orderId===orderId)} write={write} reload={read.retry}/>}
  {read.value.filter(r=>r.settlement&&(!prior.includes(r)||r.paymentReview||r.settlement!=='APPROVE')).map(r=>
   <DesignationStatements key={r.id+'-'+r.transferStage} started={!!r.transferStage} returned={['RETURN_DUE','RESTORED','RETURNED','PAUSED'].includes(r.transferStage||'')} path={path} id={r.id} orderId={orderId} write={write} label={r.label+' · '+when(r.startsAt)}
    reload={read.retry} attention={!!r.paymentReview||['REQUEST','ASSESS','OPINION','REVISE'].includes(r.settlement!)}/>)}
  {!!prior.length&&<details><summary>历史指定换车申请 · {prior.length} 笔　最近{prior[0].offer?.status==='CANCELLED'?'已取消':statuses[prior[0].status]}</summary>
   {prior.map(v=><div key={v.id} className="blind-application-route"><span>{v.label} · {v.year} 款</span><span>{when(v.startsAt)} · {v.days} 天</span>
    <span>{v.offer?.status==='CANCELLED'?'已取消':statuses[v.status]}　{v.reason}</span>
    {v.offer?.status==='COMPLETED'&&<DesignationTransfers key={v.id} path={path} id={v.id} orderId={orderId} write={false}
     refresh={read.retry} revision={refreshKey} history/>}
    {v.settlement==='APPROVE'&&!v.paymentReview&&<DesignationStatements returned={!!v.transferStage} path={path} id={v.id} orderId={orderId} write={write}
     reload={read.retry} label="已核定" attention={false}/>}</div>)}</details>}
 </section>;
}
