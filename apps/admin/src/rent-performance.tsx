import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {SceneRent} from './scene-rent';
import {AdditionalRent} from './additional-rent';
import {ServiceRent} from './service-rent';
import {ErrorNotice} from './ui';
import {beijingTime,exactTime,localMonth,type Identity} from './partner-fixed-rent-model';
import './rent-performance.css';

const sourceText={MAIN:'主驾',SCENE:'场景换出',RESTORE:'换回主驾',DRAW:'抽卡配车',DESIGNATED:'付费指定'};
type Drive={canReviewScene?:boolean;canReviewBase?:boolean;canReviewAdditional?:boolean;
 source:keyof typeof sourceText;orderId:string;assignmentId:string;receiptId:string;deliveryId:string;returnId:string;
 durationMs:number;from:string;to:string;deliveredAt:string;returnedAt:string;digest:string;
};
type Report=Identity&{month:string;asOf:string;confirmedMs:number;pendingCount:number;open:number;conflicts:number;
 number:string;version:string;plateNumber:string;entries:Drive[]};
const count=(v:number)=>Number.isSafeInteger(v)&&v>=0;
function checked(r:Report,i:Identity,month:string){
 const issue=new Error('履约归属、交接时段或合计有变化，请重新查询。');
 if(!r||r.ownerId!==i.ownerId||r.vehicleId!==i.vehicleId||r.vin!==i.vin||r.agreementVersionId!==i.agreementVersionId||
  r.month!==month||![r.confirmedMs,r.pendingCount,r.open,r.conflicts].every(count)||r.open+r.conflicts>r.pendingCount||
  !Array.isArray(r.entries)||!Number.isFinite(Date.parse(r.asOf)))throw issue;
 const seen=new Set<string>(),handovers=new Set<string>(),receipts=new Set<string>();
 let ms=0,last=0;
 const start=Date.parse(month+'-01T00:00:00+08:00');
 const [year,mon]=month.split('-').map(Number);
 const end=Date.UTC(year,mon,1)-8*3600000;
 for(const v of r.entries){
  const a=Date.parse(v.deliveredAt),b=Date.parse(v.returnedAt),from=Date.parse(v.from),to=Date.parse(v.to);
  if(!Object.hasOwn(sourceText,v.source)||!v.orderId||!v.assignmentId||!v.deliveryId||!v.returnId||!v.receiptId||
   seen.has(v.assignmentId)||receipts.has(v.receiptId)||v.returnId===v.deliveryId||handovers.has(v.returnId)||handovers.has(v.deliveryId)||!(/^[a-f0-9]{64}$/).test(v.digest)||from<last||!(from<to&&b<=Date.parse(r.asOf))||
   Math.max(a,start)!==from||Math.min(b,end)!==to||v.durationMs!==to-from)throw issue;
  seen.add(v.assignmentId);handovers.add(v.deliveryId);handovers.add(v.returnId);receipts.add(v.receiptId);
  last=to;ms+=v.durationMs;
 }
 if(ms!==r.confirmedMs)throw issue;
 return r;
}
function Result({r,rate}:{r:Report;rate:number}){
 const waiting=r.pendingCount-r.open-r.conflicts;
 return <div className="rent-result" aria-live="polite">
  <div className="rent-head">
   <div><small>{r.month}　·　{r.plateNumber}</small><strong>{exactTime(r.confirmedMs)}</strong><span>本月已核履约时长</span></div>
   <div><small>{r.number}　·　{r.version}</small><strong>{r.entries.length} 次</strong><span>已核交还</span></div>
   <div><small>未计入合计</small><strong>{r.pendingCount} 次</strong><span>待核交接</span></div>
  </div>
  {r.pendingCount>0&&<p className="rent-warning">{['未归还 '+r.open,'时段冲突 '+r.conflicts,'凭证待核 '+waiting].join('　·　')}<br/>
   请先核对实际收车时间和凭证。未交还或存在争议的记录暂不计入。</p>}
  {!r.entries.length&&<p className="rent-none">{r.pendingCount?'该月尚无已核实的交还记录。':'该月没有实车交接记录。'}</p>}
  {r.entries.map(d=><details key={d.assignmentId} className="rent-trip">
   <summary><span className="rent-summary"><span><strong>{sourceText[d.source]}</strong> 　{d.orderId}</span>
    <span>{beijingTime(d.from)} 至 {beijingTime(d.to)}</span><b>{exactTime(d.durationMs)}</b></span></summary>
   <dl>{[['实际交付',beijingTime(d.deliveredAt)],['实际收车',beijingTime(d.returnedAt)],['交付单',d.deliveryId],
    ['交还单',d.returnId],['收车凭证',d.receiptId],['实车分配记录',d.assignmentId],['核验摘要',d.digest]].map(([label,value])=>
     <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
   {d.canReviewBase===true&&<ServiceRent identity={{ownerId:r.ownerId,vehicleId:r.vehicleId,vin:r.vin,
    agreementVersionId:r.agreementVersionId,partnerRateBps:rate}} focus={d}/>}
   {d.canReviewScene===true&&d.source==='SCENE'&&<SceneRent identity={{ownerId:r.ownerId,vehicleId:r.vehicleId,vin:r.vin,
    agreementVersionId:r.agreementVersionId,partnerRateBps:rate}} focus={d}/>}
   {d.canReviewAdditional===true&&['DRAW','DESIGNATED'].includes(d.source)&&
    <AdditionalRent identity={{ownerId:r.ownerId,vehicleId:r.vehicleId,vin:r.vin,
     agreementVersionId:r.agreementVersionId,partnerRateBps:rate}} focus={d}/>}
  </details>)}
  <p className="rent-notes">核对至 {beijingTime(r.asOf)}。上方时段只列本月内的部分，展开可核对完整交接记录。收入分成另按服务月和实际收款核算。</p>
 </div>;
}
export function RentPerformance({identity,rate}:{identity:Identity;rate:number}){
 const [open,setOpen]=useState(false),[month,setMonth]=useState(()=>localMonth(Date.now()));
 const [busy,setBusy]=useState(false),[error,fail]=useState<unknown>(),[data,show]=useState<Report>();
 const active=useRef<AbortController|null>(null);
 const reset=()=>{active.current?.abort();active.current=null;setBusy(false);fail(undefined);show(undefined);};
 useEffect(()=>{
  const clear=()=>{reset();setOpen(false);};
  window.addEventListener('admin-session-change',clear);
  return ()=>{window.removeEventListener('admin-session-change',clear);active.current?.abort();active.current=null;};
 },[]);
 const query=async()=>{
  if(active.current)return;
  const request=new AbortController();active.current=request;setBusy(true);show(undefined);fail(undefined);
  try{
   if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))throw new Error('请选择履约月份。');
   const {ownerId,agreementVersionId,vehicleId}=identity;
   const params=new URLSearchParams({month,agreementVersionId,vehicleId});
   const r=await api.request<Report>('/admin/partners/'+encodeURIComponent(ownerId)+'/rent-performance?'+params,
    {permission:'partners.write',signal:request.signal});
   if(active.current===request)show(checked(r,identity,month));
  }catch(e){if(active.current===request)fail(e);}
  finally{if(active.current===request){active.current=null;setBusy(false);}}
 };
 return <div className="fixed-block">
  <button type="button" className="fixed-open" aria-expanded={open} onClick={()=>{reset();setOpen(!open);}}>{open?'收起履约':'核对履约'}</button>
  {open&&<section className="rent-performance" aria-label="实车履约核对">
   <header><div><h4>实车履约核对</h4><span>按北京时间统计，跨月用车按月拆分。</span></div>
    <div><label>履约月份<input type="month" value={month} onChange={e=>{reset();setMonth(e.target.value);}}/></label>
     <button type="button" disabled={busy} onClick={query}>{busy?'正在核对…':'查询交接'}</button></div></header>
   {!!error&&<ErrorNotice error={error}/>}
   {data&&<Result r={data} rate={rate}/>}
  </section>}
 </div>;
}
