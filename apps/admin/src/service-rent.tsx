import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {ErrorNotice} from './ui';
import {beijingTime,exactTime,yuan,type Identity} from './partner-fixed-rent-model';
import './service-rent.css';

const reasons={
 READY:'试算完成',
 INCOMPLETE:'本服务月尚未用满 30 天，暂停期间保留已用时长。',
 HANDOVER:'尚有未核实的交接，请在实际收车并核对凭证后重试。',
 FUNDS:'请核对原账单收款、冲减、退款及实际核销情况。',
 AGREEMENT:'签署附件另有尾差约定，请按原件核定。',
 PARTIAL:'仅部分到账，需核对原费用行、适用时段和分配约定。',
};
type Line={assignmentId:string;ownerId:string;agreementVersionId:string;vehicleId:string;mode:string;partnerRateBps:number;
 from:string;to:string;durationMs:number;basisFen:number;partnerFen:number;platformFen:number;digest:string};
type Month={month:number;state:keyof typeof reasons;billId:string;billSequence:number;grossFen:number;cashFen:number;depositFen:number;
 usedMs:number;coveredMs:number;vehicleMs:number;basisFen:number;partnerFen:number;lines:Line[];sourceHash:string};
export type IdentityWithRate=Identity&{partnerRateBps:number};
export type Focus={assignmentId:string;orderId:string;digest:string};
type Result=IdentityWithRate&{orderId:string;assignmentId:string;months:Month[]};

const duration=30*86400000;
const uint=(v:number)=>Number.isSafeInteger(v)&&v>=0;
const digest=(v:string)=>/^[a-f0-9]{64}$/.test(v);
function validated(r:Result,i:IdentityWithRate,f:Focus){
 const changed=new Error('归集依据或归属有变化，请重新查询交接。');
 if(!r||r.orderId!==f.orderId||r.assignmentId!==f.assignmentId||r.agreementVersionId!==i.agreementVersionId||
  r.ownerId!==i.ownerId||r.vehicleId!==i.vehicleId||r.vin!==i.vin||r.partnerRateBps!==i.partnerRateBps||
  !uint(i.partnerRateBps)||i.partnerRateBps>10000||!Array.isArray(r.months)||!r.months.length)throw changed;
 let previous=0;
 const bills=new Set<string>();
 for(const m of r.months){
  if(!m||!Object.hasOwn(reasons,m.state)||!m.billId||bills.has(m.billId)||!digest(m.sourceHash)||
   ![m.month,m.billSequence,m.grossFen,m.cashFen,m.depositFen,m.usedMs,m.coveredMs,m.vehicleMs,m.basisFen,m.partnerFen].every(uint)||
   m.month<=previous||m.month>12||!m.grossFen||m.grossFen>2147483647||m.cashFen+m.depositFen>m.grossFen||
   m.basisFen>m.cashFen+m.depositFen||m.vehicleMs>m.coveredMs||m.coveredMs>m.usedMs||m.usedMs>duration||
   !Array.isArray(m.lines))throw changed;
  bills.add(m.billId);previous=m.month;
  if(m.state!=='READY'){
   if(m.lines.length||m.vehicleMs||m.basisFen||m.partnerFen)throw changed;
   continue;
  }
  if(m.coveredMs!==duration||!m.lines.some(l=>l.assignmentId===f.assignmentId&&l.digest===f.digest))throw changed;
  let ms=0,basis=0,share=0,last=0;
  const ids=new Set<string>();
  for(const row of m.lines){
   const a=Date.parse(row.from),b=Date.parse(row.to);
   if(row.ownerId!==i.ownerId||row.vehicleId!==i.vehicleId||row.agreementVersionId!==i.agreementVersionId||
    !row.assignmentId||ids.has(row.assignmentId)||row.mode!=='REVENUE_SHARE'||row.partnerRateBps!==i.partnerRateBps||
    !digest(row.digest)||a<last||b<=a||b-a!==row.durationMs||![row.basisFen,row.partnerFen,row.platformFen].every(uint)||
    row.basisFen!==row.partnerFen+row.platformFen||Math.floor((row.basisFen*i.partnerRateBps+5000)/10000)!==row.partnerFen)throw changed;
   ids.add(row.assignmentId);last=b;ms+=row.durationMs;basis+=row.basisFen;share+=row.partnerFen;
  }
  if(ms!==m.vehicleMs||basis!==m.basisFen||share!==m.partnerFen)throw changed;
 }
 return r.months;
}
function Preview({m,rate}:{m:Month;rate:number}){
 const ready=m.state==='READY';
 return <article className="service-month">
  <div className="service-title"><strong>第 {m.month} 个服务月</strong><span>原账单　{m.billId}</span></div>
  {ready?<div className="service-figures">
   <div><span>本车分成试算 · {rate/100}%</span><strong>{yuan(m.partnerFen)}</strong></div>
   <div><span>本车归集基数</span><strong>{yuan(m.basisFen)}</strong></div>
   <div><span>本车履约</span><strong>{exactTime(m.vehicleMs)}</strong></div>
  </div>:<p className="rent-warning">{reasons[m.state]}</p>}
  <div className="service-source">
   <span>签约月费　{yuan(m.grossFen)}</span>
   {m.state!=='FUNDS'&&<><span>实收租金　{yuan(m.cashFen)}</span><span>保证金核销　{yuan(m.depositFen)}</span></>}
   {!ready&&<span>已核交接　{exactTime(m.coveredMs)} / 30 天</span>}
  </div>
  {ready&&m.vehicleMs<duration&&<p className="service-remainder">
   其余 {exactTime(duration-m.vehicleMs)}的租金 {yuan(m.cashFen+m.depositFen-m.basisFen)} 归入其他车辆或约定。
  </p>}
  {ready&&m.lines.map((r,n)=><div className="service-period" key={r.assignmentId}>
   <div><strong>本车第 {n+1} 段　{exactTime(r.durationMs)}</strong><span>{beijingTime(r.from)} 至 {beijingTime(r.to)}</span></div>
   <div><span>计入租金　{yuan(r.basisFen)}</span><span>分成　{yuan(r.partnerFen)}</span></div>
  </div>)}
  <footer>每个服务月累计用车 30 天，暂停期间不计时。{ready?'按本车各段分别计算到分后合计。试算不产生付款。':'待核实后再计算本车分成。'}</footer>
 </article>;
}
type Props={identity:IdentityWithRate;focus:Focus};
export function ServiceRent({identity,focus}:Props){
 return <RentRead<Result,Month[]> identity={identity} focus={focus} path="service-rent" label="月租归集试算"
  action="试算服务月租金" validate={response=>validated(response,identity,focus)}
  render={months=>months.map(m=><Preview key={m.billId} m={m} rate={identity.partnerRateBps}/>)}/>;
}

type ReadProps<T,V>=Props&{path:'service-rent'|'additional-rent';label:string;action:string;
 validate:(response:T)=>V;render:(value:V)=>React.ReactNode};
export function RentRead<T,V>({identity,focus,path,label,action,validate,render}:ReadProps<T,V>){
 const [rows,setRows]=useState<V>(),[error,fail]=useState<unknown>(),[busy,setBusy]=useState(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
 const load=async()=>{
  if(active.current)return;
  const req=new AbortController();active.current=req;
  setBusy(true);fail(undefined);setRows(undefined);
  try{
   const params=new URLSearchParams({assignmentId:focus.assignmentId,agreementVersionId:identity.agreementVersionId,vehicleId:identity.vehicleId});
   const result=await api.request<T>('/admin/partners/'+encodeURIComponent(identity.ownerId)+'/'+path+'?'+params,
    {permission:'partners.write',signal:req.signal});
   if(active.current===req)setRows(validate(result));
  }catch(e){if(active.current===req)fail(e);}
  finally{if(active.current===req){active.current=null;setBusy(false);}}
 };
 return <section aria-label={label} className="service-rent">
  <button type="button" onClick={load} disabled={busy}>{busy?'正在核对…':action}</button>
  <div aria-live="polite">{!!error&&<ErrorNotice error={error}/>}
   {rows!==undefined&&render(rows)}</div>
 </section>;
}
