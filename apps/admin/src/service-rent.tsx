import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {ErrorNotice} from './ui';
import {beijingTime,exactTime,yuan,type Identity} from './partner-fixed-rent-model';
import {RentDraft,validPosting,type Posting} from './rent-draft';
import {TerminalFigures,validTerminalRent,type TerminalRent} from './service-terminal';
import './service-rent.css';

const reasons={
 READY:'试算完成',
 INCOMPLETE:'本服务月尚未用满 30 天，暂停期间保留已用时长。',
 HANDOVER:'尚有未核实的交接，请在实际收车并核对凭证后重试。',
 FUNDS:'请核对原账单收款、冲减、退款及实际核销情况。',
 AGREEMENT:'签署附件另有尾差约定，请按原件核定。',
 PARTIAL:'仅部分到账，需核对原费用行、适用时段和分配约定。',
};
type Line={source:string;assignmentId:string;ownerId:string;agreementVersionId:string;vehicleId:string;mode:string;partnerRateBps:number;
 from:string;to:string;durationMs:number;basisFen:number;partnerFen:number;platformFen:number;digest:string};
type Month={terminal?:TerminalRent;posting?:Posting;rule?:'R4_DRAW_CALENDAR'|'R5_DRAW_30D';gapMs?:number;from?:string;to?:string;billingMs?:number;
 month:number;state:keyof typeof reasons;billId:string;billSequence:number;grossFen:number;cashFen:number;depositFen:number;
 usedMs:number;coveredMs:number;vehicleMs:number;basisFen:number;partnerFen:number;lines:Line[];sourceHash:string};
export type IdentityWithRate=Identity&{partnerRateBps:number};
export type Focus={assignmentId:string;orderId:string;digest:string;source:string;deliveredAt:string;returnedAt:string};
type Result=IdentityWithRate&{orderId:string;assignmentId:string;months:Month[]};

const day=86400000;
const draw=(source:string)=>source==='DRAW'||source==='DESIGNATED';
const durationOf=(m:Month)=>m.billingMs??30*day;
const uint=(v:number)=>Number.isSafeInteger(v)&&v>=0;
const digest=(v:string)=>/^[a-f0-9]{64}$/.test(v);
function validated(r:Result,i:IdentityWithRate,f:Focus){
 const changed=new Error('归集依据或归属有变化，请重新查询交接。');
 if(!r||r.orderId!==f.orderId||r.assignmentId!==f.assignmentId||r.agreementVersionId!==i.agreementVersionId||
  r.ownerId!==i.ownerId||r.vehicleId!==i.vehicleId||r.vin!==i.vin||r.partnerRateBps!==i.partnerRateBps||
  !uint(i.partnerRateBps)||i.partnerRateBps>10000||!Array.isArray(r.months)||!r.months.length)throw changed;
 const isDraw=draw(f.source);
 let previous=0,priorEnd=0;
 const bills=new Set<string>();
 for(const m of r.months){
  if(!m||(m.posting!==undefined&&(m.state!=='READY'||!validPosting(m.posting))))throw changed;
  const duration=durationOf(m),left=Date.parse(m.from??''),right=Date.parse(m.to??'');
  if(m.terminal!==undefined){
   if(m!==r.months.at(-1)||m.depositFen!==0||!validTerminalRent(m.terminal,m))throw changed;
   if(isDraw?(m.rule!=='R5_DRAW_30D'||m.terminal.line!==undefined):m.terminal.line!=='MAINCAR')throw changed;
  }
  if(isDraw){
   if(m.rule!==r.months[0].rule||m.month!==m.billSequence||!uint(m.billingMs!)||
    !Number.isFinite(left)||!Number.isFinite(right)||right<=left||left>=Date.parse(f.returnedAt)||right<=Date.parse(f.deliveredAt)||
    (priorEnd&&(previous+1!==m.month||priorEnd!==left)))throw changed;
   if(m.rule==='R5_DRAW_30D'){
    if(duration!==30*day||!uint(m.gapMs!)||!m.usedMs||right-left!==m.usedMs+m.gapMs!||m.depositFen||
     !m.terminal&&m.state!=='FUNDS'&&(m.state==='INCOMPLETE')!==(m.usedMs<duration))throw changed;
   }else if(m.rule!=='R4_DRAW_CALENDAR'||m.gapMs!==undefined||duration!==right-left||
    duration%day!==0||duration<28*day||duration>31*day)throw changed;
   priorEnd=right;
  }else if(m.rule!==undefined||m.from!==undefined||m.to!==undefined||m.billingMs!==undefined||m.gapMs!==undefined)throw changed;
  if(!Object.hasOwn(reasons,m.state)||!m.billId||bills.has(m.billId)||!digest(m.sourceHash)||
   ![m.month,m.billSequence,m.grossFen,m.cashFen,m.depositFen,m.usedMs,m.coveredMs,m.vehicleMs,m.basisFen,m.partnerFen].every(uint)||
   m.month<=previous||m.month>12||!m.grossFen||m.grossFen>2147483647||m.cashFen+m.depositFen>m.grossFen||
   m.basisFen>m.cashFen+m.depositFen||m.vehicleMs>m.coveredMs||m.coveredMs>m.usedMs||m.usedMs>duration||
   !Array.isArray(m.lines))throw changed;
  bills.add(m.billId);previous=m.month;
  if(m.state!=='READY'){
   if(m.lines.length||m.vehicleMs||m.basisFen||m.partnerFen)throw changed;
   continue;
  }
  if(m.coveredMs!==(m.terminal?m.usedMs:duration)||!m.lines.some(l=>l.assignmentId===f.assignmentId&&l.digest===f.digest&&l.source===f.source))throw changed;
  if(isDraw&&(m.depositFen||m.cashFen!==m.grossFen))throw changed;
  let ms=0,basis=0,share=0,last=0;
  const ids=new Set<string>();
  for(const row of m.lines){
   const a=Date.parse(row.from),b=Date.parse(row.to);
   if(isDraw){
    if(!draw(row.source)||a<left||b>right)throw changed;
    if(row.assignmentId===f.assignmentId&&
     (a!==Math.max(left,Date.parse(f.deliveredAt))||b!==Math.min(right,Date.parse(f.returnedAt))))throw changed;
   }else if(!['MAIN','SCENE','RESTORE'].includes(row.source))throw changed;
   if(row.ownerId!==i.ownerId||row.vehicleId!==i.vehicleId||row.agreementVersionId!==i.agreementVersionId||
    !row.assignmentId||ids.has(row.assignmentId)||row.mode!=='REVENUE_SHARE'||row.partnerRateBps!==i.partnerRateBps||
    !digest(row.digest)||!uint(row.basisFen)||row.basisFen>m.grossFen||a<last||b<=a||b-a!==row.durationMs||![row.basisFen,row.partnerFen,row.platformFen].every(uint)||
    row.basisFen!==row.partnerFen+row.platformFen||Math.floor((row.basisFen*i.partnerRateBps+5000)/10000)!==row.partnerFen)throw changed;
   ids.add(row.assignmentId);last=b;ms+=row.durationMs;basis+=row.basisFen;share+=row.partnerFen;
  }
  if(ms!==m.vehicleMs||basis!==m.basisFen||share!==m.partnerFen)throw changed;
 }
 return r.months;
}
function Preview({m,identity,focus}:{m:Month}&Props){
 const {partnerRateBps:rate,ownerId,vehicleId,agreementVersionId}=identity;
 const ready=m.state==='READY',duration=durationOf(m),calendar=m.rule==='R4_DRAW_CALENDAR',flex=m.rule==='R5_DRAW_30D';
 const reason=m.state!=='INCOMPLETE'?reasons[m.state]:calendar?'原签服务月尚未结束，请在本月结束并完成交接后核对。'
  :flex?'本月实际用车未满 30 天，暂不计算分成。':reasons.INCOMPLETE;
 return <article className="service-month">
  <div className="service-title"><strong>第 {m.month} 个服务月</strong><span>原账单　{m.billId}</span></div>
  {m.terminal?.line==='MAINCAR'&&<div className="service-calendar">
   <strong>主驾末月按实际履约归集</strong>
   <span>只计算已交付时段，未用月费、补偿和新增超里程费单独核对。</span>
  </div>}
  {(calendar||flex)&&<div className="service-calendar">
   <strong>{m.terminal?'末月按实际履约归集':flex?'累计用车 30 天为一个服务月':'原签服务月　'+exactTime(duration)}</strong>
   {flex&&!ready&&!m.terminal&&<span>已用 {exactTime(m.usedMs)}</span>}
   {flex&&!!m.gapMs&&<span>交还至再交付间隔 {exactTime(m.gapMs)}不计时</span>}
   <span>{beijingTime(m.from!)} 至 {beijingTime(m.to!)} <small>北京时间</small></span>
  </div>}
  {ready?<div className="service-figures">
   <div><span>本车分成试算 · {rate/100}%</span><strong>{yuan(m.partnerFen)}</strong></div>
   <div><span>本车归集基数</span><strong>{yuan(m.basisFen)}</strong></div>
   <div><span>本车履约</span><strong>{exactTime(m.vehicleMs)}</strong></div>
  </div>:<p className="rent-warning">{reason}</p>}
  <div className="service-source">
   <span>签约月费　{yuan(m.grossFen)}</span>
   {m.state!=='FUNDS'&&<><span>{m.terminal?'原收订阅费':'实收租金'}　{yuan(m.cashFen)}</span>{!m.rule&&!m.terminal&&<span>保证金核销　{yuan(m.depositFen)}</span>}</>}
   {!ready&&<span>已核交接　{exactTime(m.coveredMs)} / {exactTime(m.terminal?m.usedMs:duration)}</span>}
  </div>
  {m.terminal&&<TerminalFigures t={m.terminal} usedMs={m.usedMs}/>}
  {ready&&m.vehicleMs<m.usedMs&&<p className="service-remainder">
   其余 {exactTime(m.usedMs-m.vehicleMs)}的租金 {yuan((m.terminal?.eligibleFen??(m.cashFen+m.depositFen))-m.basisFen)} 归入其他车辆或约定。
  </p>}
  {ready&&m.lines.map((r,n)=><div className="service-period" key={r.assignmentId}>
   <div><strong>本车第 {n+1} 段　{exactTime(r.durationMs)}</strong><span>{beijingTime(r.from)} 至 {beijingTime(r.to)}</span></div>
   <div><span>计入租金　{yuan(r.basisFen)}</span><span>分成　{yuan(r.partnerFen)}</span></div>
  </div>)}
  <footer>{m.rule?'仅计基础月租。轮换和指定换车不重启服务月。':'每个服务月累计用车 30 天，暂停期间不计时。'}{ready?'按本车各段分别计算到分后合计。试算不产生付款。':'待核实后再计算本车分成。'}</footer>
  {ready&&m.posting&&<RentDraft posting={m.posting} ownerId={ownerId} amount={m.partnerFen}
   item={{vehicleId,agreementVersionId,assignmentId:focus.assignmentId,month:m.month,sourceHash:m.sourceHash}}/>}
 </article>;
}
type Props={identity:IdentityWithRate;focus:Focus};
export function ServiceRent({identity,focus}:Props){
 return <RentRead<Result,Month[]> key={JSON.stringify([identity,focus])} identity={identity} focus={focus} path="service-rent" label="月租归集试算"
  action={draw(focus.source)?'试算抽卡基础月租':'试算服务月租金'} validate={response=>validated(response,identity,focus)}
  render={months=>months.map(m=><Preview key={m.billId} m={m} identity={identity} focus={focus}/>)}/>;
}

type ReadProps<T,V>=Props&{path:'service-rent'|'additional-rent'|'scene-rent';label:string;action:string;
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
