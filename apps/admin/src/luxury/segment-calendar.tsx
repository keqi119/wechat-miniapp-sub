import {useCallback,useState} from 'react';
import {api} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import './segment-calendar.css';
import {DrawResume} from './draw-resume';
import {DrawPause} from './draw-pause';
import {DrawBalance,type DrawLedger} from './draw-balance';
import {PauseReview} from './pause-review';

type CalendarProps={orderId:string;refreshKey:number;write?:boolean;onChanged?:()=>void};

const heading={
 NOT_DELIVERED:'待交车',IN_USE:'使用中',BETWEEN_CARS:'交接中',EARLY_RETURN:'提前还车待核对',RETURNED:'本段归还待核对',
};
const labels={FULL:'已满月',PARTIAL:'不足月',ACTIVE:'使用中',REVIEW:'待核对',FUTURE:'未开始',UNUSED:'未使用'};
const reasons={
 GAP:'交接之间存在空档，请核对实际供车情况。',
 SHORT_WINDOW:'按实际交车起算的服务月超过原定截止，请核对供车责任及后续安排。原预约和合同不会自动延长。',
 LATE_RETURN:'收车晚于本段截止，段后占用须另行核验。',
 RETURN_DUE:'本段已到期，仍须核对车辆交还凭据。',
};
type Month={month:number;from:number;to:number;days:number;state:keyof typeof labels;allowance:number|null;serviceDays:number|null;drives:number};
type Segment={id:string;state:keyof typeof heading;flags:(keyof typeof reasons)[];reservedFrom:number;reservedMonths:number;
 first:number|null;limit:number;returned:number|null;full:number;voluntary:{used:number;balance:number}|null;months:Month[]};
type Ledger={ruleVersionId?:undefined;orderId:string;effective:number;expiresAt:number;expired:boolean;minimum:number;total:number;kilometers:number;segments:Segment[]};
const stamp=(n:number)=>new Date(n+28800000).toISOString().slice(0,23).replace('T',' ').replace(/\.000$/,'');
const number=(n:number)=>n.toLocaleString('zh-CN');

function MonthList({row,sequence,expired}:{row:Segment;sequence:number;expired:boolean}){
 return <article>
  <div className="draw-ledger-line"><strong>第 {sequence} 段　·　预约 {row.reservedMonths} 个月</strong>
   <span className={row.flags.length?'draw-ledger-warning':''}>{heading[row.state]}</span></div>
  <p className="draw-ledger-dates"><span>原定 {stamp(row.reservedFrom)}</span><span>至 {stamp(row.limit)}</span></p>
  {row.first!==null?<p className="draw-ledger-dates"><span>实际交车 {stamp(row.first)}</span>{row.returned!==null&&<span>实际收车 {stamp(row.returned)}</span>}</p>:
   <p>尚未实际交车，服务月和本车轮换周期均未起算。</p>}
  {row.flags.map(f=><p key={f} className="draw-ledger-warning">{reasons[f]}</p>)}
  {row.months.length>0&&<>
   <ol className="draw-months">
    {row.months.map(m=><li key={m.month} className={'draw-month-'+m.state}>
     <div><b>第 {m.month} 月</b><span>{labels[m.state]}</span></div>
     <div><time>{stamp(m.from)}</time><time>至 {stamp(m.to)}</time></div>
     <div><span>{m.days} 天</span>
      <span>{m.drives?'交接记录 '+m.drives+' 笔':'—'}</span></div>
     <div>{m.state==='PARTIAL'&&<span>自愿暂停试算</span>}
      {m.allowance!==null?<b>额度 {number(m.allowance)} 公里</b>:
       <span>{m.state==='PARTIAL'?'履行天数待核':m.state==='REVIEW'?'额度待核':'—'}</span>}
      {m.state==='PARTIAL'&&m.serviceDays!==null&&<span>实际 {m.serviceDays} / {m.days} 天</span>}
     </div>
    </li>)}
   </ol>
   {row.voluntary&&!row.flags.length&&!expired?<div className="draw-ledger-foot">
    <strong>{row.state==='EARLY_RETURN'?'若客户自愿提前归还并暂停':'若确认按期暂停'}</strong>
    <span>本段计 {row.voluntary.used} 个月，预计剩余 {row.voluntary.balance} 个月</span>
    {row.state==='EARLY_RETURN'&&<p>未满月按一个月计，里程额度按核定履行天数折算。供方原因、法定事由或整体解除须另行办理。</p>}
   </div>:null}
  </>}
 </article>;
}

function LedgerContent({orderId,refreshKey,write=false,onChanged}:CalendarProps){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const data=await api.request<Ledger|DrawLedger>('/admin/luxury/blind-box/orders/'+encodeURIComponent(orderId)+'/segments',
   {signal,permission:'luxury.read'});
  if(!data||data.orderId!==orderId||!data.segments?.length)throw Error('服务月与当前订单不一致，请重新读取');
  return data;
 },[orderId,refreshKey]);
 const r=useRead(load),v=r.value;
 if(r.error)return <ErrorNotice error={r.error} retry={r.retry}/>;
 if(!v)return <p role="status">正在核对签署和实车交还凭据…</p>;
 if(v.ruleVersionId==='BLIND_BOX_FLEX_30D_V1')return <>
  <DrawBalance v={v} reload={r.retry}/>
  {['ACTIVE','RETURNED'].includes(v.balance?.state)&&<DrawPause orderId={orderId} write={write} onChanged={()=>{if(v.balance?.state==='RETURNED')r.retry();onChanged?.();}}/>}
  {v.balance?.state==='PAUSED'&&<>
   <DrawResume orderId={orderId} write={write} onChanged={onChanged}/>
   <details className="draw-pause-history"><summary>上次交还记录</summary>
    <DrawPause orderId={orderId} write={false}/>
   </details>
  </>}
 </>;
 return <>
  <div className="draw-ledger-line">
   <h4>订阅时长与里程</h4><button type="button" className="button" onClick={r.retry}>刷新服务月</button>
  </div>
  <div className="draw-ledger-overview"><b>签约 {v.total} 个月</b><span>最低付费 {v.minimum} 个月</span>
   <span>每月 {number(v.kilometers)} 公里</span></div>
  <p className="draw-ledger-dates"><span>合同{v.expired?'已届满':'有效期'}　{stamp(v.effective)}</span><span>至 {stamp(v.expiresAt)}（北京时间）</span></p>
  {v.expired&&<p className="draw-ledger-warning">已过有效期，请核对未用时长、供车责任与应结费用。</p>}
  {v.segments.map((s,i)=><MonthList key={s.id} sequence={i+1} row={s} expired={v.expired}/>)}
  <p>按本段首次实际交车时间划分服务月，换车共用当月额度。每台车的 720 小时轮换另行计算。</p>
  <p>里程以月界和交还读数核验为准。仅查看服务月不会扣减时长或出账。</p>
  <PauseReview orderId={orderId} write={write} onChanged={onChanged}/>
 </>;
}

export function SegmentCalendar({orderId,refreshKey,write,onChanged}:CalendarProps){
 const [open,toggle]=useState(false);
 return <div className="draw-ledger">
  <button type="button" className="button" aria-expanded={open} onClick={()=>toggle(!open)}>{open?'收起服务月':'核对服务月'}</button>
  {open&&<section className="draw-ledger-body"><LedgerContent key={orderId} orderId={orderId} refreshKey={refreshKey} write={write} onChanged={onChanged}/></section>}
 </div>;
}
