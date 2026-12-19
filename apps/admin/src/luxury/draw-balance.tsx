import {useCallback} from 'react';
import {DrawMaturity} from './draw-maturity';
import {api} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';

const labels={PENDING:'待首次交付',ACTIVE:'用车中',RETURNED:'已收车',PAUSED:'已暂停',USED:'时长已用完',EXPIRED:'已到期',TERMINATED:'已解除'};
type Time={state:keyof typeof labels;totalLeftMs:number;paidLeftMs:number;paidMonths:number;usedMs:number;unpaidUsedMs:number;continuousMs:number;
 earliestResumeAt:number|null;rotationAt:number|null;retainedUntil?:number|null;designatedDueAt?:number|null;asOf:number;firstAt:number|null;expiresAt:number|null;validityMonths:number;
 entitlementDays:number;subscriptionMonths:number;minimumShortfallMonths:number;expiredMs:number};
type Usage={month:number;from:number;to:number;usedMs:number;verifiedKm:number;readingPending:boolean;drives:number;allowance:number};
export type DrawLedger={ruleVersionId:'BLIND_BOX_FLEX_30D_V1';orderId:string;total:number;minimum:number;kilometers:number;balance:Time;
 expiryNotices?:Reminder[];expired:boolean;segments:{months:Usage[]}[]};
type Quote={kind?:'OUTBOUND'|'DESIGNATED'|'RECOVERY'|'ACTIVE'|'ROTATION'|'RESUME';until?:number;state:'PENDING'|'DUE'|'REVIEW'|'PAUSED'|'PREPAID'|'CLOSED'|'WAITING';sequence?:number;amountFen?:number;enabled?:boolean};
const day=86_400_000;
function duration(value:number){
 const d=Math.floor(value/day),h=Math.floor(value%day/3600000),m=Math.floor(value%3600000/60000);
 return [d&&d+' 天',h&&h+' 小时',m&&m+' 分钟'].filter(Boolean).join(' ')||(value?'不足 1 分钟':'0 天');
}
function stamp(value:number){return new Date(value+28800000).toISOString().slice(0,19).replace('T',' ');}
function verify(v:DrawLedger){
 const b=v.balance,months=v.segments[0]?.months;
 if(!b||!Object.hasOwn(labels,b.state)||![3,6,12].includes(v.total)||v.minimum!==3||b.subscriptionMonths!==v.total||
   b.validityMonths!==(v.total===12?15:12)||b.entitlementDays!==v.total*30||v.segments.length!==1||
   ![b.usedMs,b.totalLeftMs,b.continuousMs,b.paidLeftMs,b.paidMonths,b.asOf,b.unpaidUsedMs].every(n=>Number.isSafeInteger(n)&&n>=0)||
   b.designatedDueAt!=null&&(!Number.isSafeInteger(b.designatedDueAt)||!b.rotationAt||!b.firstAt||!b.expiresAt||
    b.designatedDueAt>b.expiresAt||b.designatedDueAt>b.rotationAt||b.designatedDueAt<=b.firstAt||b.retainedUntil!=null)||
   b.retainedUntil!=null&&(!Number.isSafeInteger(b.retainedUntil)||!b.rotationAt||b.retainedUntil<=b.rotationAt||
    !b.expiresAt||b.retainedUntil>b.expiresAt||b.retainedUntil>b.asOf+b.totalLeftMs)||
   b.paidMonths>v.total||b.usedMs>v.total*30*day||b.totalLeftMs!==(['EXPIRED','TERMINATED'].includes(b.state)?0:v.total*30*day-b.usedMs)||
   b.paidLeftMs!==Math.min(b.totalLeftMs,Math.max(0,b.paidMonths*30*day-b.usedMs))||
   !Array.isArray(months)||months.length>b.paidMonths||months.some((m,i)=>m.month!==i+1||m.allowance!==v.kilometers||
    !Number.isSafeInteger(m.verifiedKm)||m.verifiedKm<0||!Number.isSafeInteger(m.from)||!Number.isSafeInteger(m.to)||
    m.from>m.to||m.usedMs!==Math.min(30*day,Math.max(0,b.usedMs-i*30*day))))return false;
 return true;
}

type Reminder={notificationId:string;title:string;content:string;sentAt:number;readAt:number|null;stage:7|30;totalLeftMs:number;paidLeftMs:number;expiresAt:number};
function receiptsValid(v:DrawLedger){
 const rows=v.expiryNotices,b=v.balance;
 if(rows===undefined)return true;
 return Array.isArray(rows)&&rows.length<=2&&rows.every((n,i)=>
  n&&typeof n.notificationId==='string'&&/^[\w-]{1,128}$/.test(n.notificationId)&&
  [7,30].includes(n.stage)&&b.firstAt&&n.expiresAt===b.expiresAt&&Number.isSafeInteger(n.sentAt)&&
  n.sentAt>=b.firstAt&&n.sentAt<=b.asOf&&n.sentAt>=n.expiresAt-n.stage*day&&n.sentAt<n.expiresAt-(n.stage===7?0:7*day)&&
  (!i||rows[0].stage<n.stage&&rows[0].notificationId!==n.notificationId)&&
  (n.readAt===null||Number.isSafeInteger(n.readAt)&&n.readAt>=n.sentAt&&n.readAt<8e15)&&
  Number.isSafeInteger(n.totalLeftMs)&&n.totalLeftMs>0&&n.totalLeftMs<=b.entitlementDays*day&&
  Number.isSafeInteger(n.paidLeftMs)&&n.paidLeftMs>=0&&n.paidLeftMs<=Math.min(30*day,n.totalLeftMs)&&
  typeof n.title==='string'&&n.title.trim()&&n.title.length<=60&&typeof n.content==='string'&&n.content.trim()&&n.content.length<=1800);
}
function ExpiryHistory({v}:{v:DrawLedger}){
 if(!receiptsValid(v))return <p role="alert" className="draw-ledger-warning">到期提醒记录与本单不符，请刷新服务月核对。</p>;
 if(!v.expiryNotices?.length)return null;
 return <section className="draw-expiry-history" aria-label="到期提醒记录">
  <h5>到期提醒记录</h5>
  <p>下方是发送时的余额。客户标记已读仅表示查看，不代表接受结算。</p>
  {v.expiryNotices.map(n=><details key={n.notificationId}>
   <summary>
    <span><strong>{n.title}</strong><small>站内发送　{stamp(n.sentAt)}</small></span>
    <span>总剩余 {duration(n.totalLeftMs)}<small>其中已付可用 {duration(n.paidLeftMs)}</small></span>
    <span className={!n.readAt?'draw-unread':''}>{n.readAt?'已读':'未读'}{n.readAt&&<small>{stamp(n.readAt)}</small>}</span>
   </summary>
   <p>{n.content}</p>
  </details>)}
 </section>;
}

function Next({orderId,sequence,b}:{orderId:string;sequence:number;b:{state:string;designatedDueAt?:number|null}}){
 const get=useCallback(async(signal?:AbortSignal)=>{
  const q=await api.request<Quote>('/admin/luxury/blind-box/orders/'+encodeURIComponent(orderId)+'/advance',{permission:'luxury.read',signal});
  if(q.state==='DUE'||q.state==='PENDING'){
   if(q.sequence!==sequence||!q.amountFen||!Number.isSafeInteger(q.amountFen)||q.amountFen<=0)throw Error('续月账单已变化，请刷新服务月。');
   const fee=(q.amountFen/100).toLocaleString('zh-CN',{style:'currency',currency:'CNY'});
   const stages={OUTBOUND:'交付指定车前',DESIGNATED:'指定车使用中',RECOVERY:'换回套餐车辆前',ACTIVE:'',ROTATION:'',RESUME:''};
   const roles={OUTBOUND:'RETURNED',DESIGNATED:'ACTIVE',RECOVERY:'RETURNED',ROTATION:'RETURNED',ACTIVE:'ACTIVE',RESUME:'PAUSED'};
   if(q.kind!==undefined&&(roles[q.kind]!==b.state||!!b.designatedDueAt!==(q.kind==='DESIGNATED')||
    q.kind==='DESIGNATED'&&(!q.until||q.until>b.designatedDueAt!)))throw Error('续月与交接状态不符，请刷新。');
   const stage=q.kind&&stages[q.kind];
   return <span className="draw-next-month">
    <span>{stage&&<span>{stage}　·　</span>}第 {q.sequence} 个月订阅费</span>
    <b>{fee}</b>
    <span>{!q.enabled?'暂未开放付款':q.state==='DUE'?'待客户确认继续用车':'客户已确认，待付款'}</span>
   </span>;
  }
  if(q.state==='REVIEW')return '续月依据已变化，核对原账单后再办理。';
  if(q.state==='WAITING'||q.state==='PAUSED')return '请先核对原车交还和接下来的用车安排，暂不收取下一月费用。';
  return '用车情况已变化，请刷新服务月。';
 },[orderId,sequence,b.state,b.designatedDueAt]);
 const r=useRead(get);
 return r.error?<ErrorNotice error={r.error} retry={r.retry}/>:<p role="status">{r.value??'正在核对续月账单…'}</p>;
}

export function DrawBalance({v,reload}:{v:DrawLedger;reload:()=>void}){
 if(!verify(v))return <p className="draw-ledger-warning" role="alert">签约周期、余额或里程记录不一致，请重新核对。 <button type="button" className="button" onClick={reload}>刷新服务月</button></p>;
 const b=v.balance;
 return <div className="draw-balance">
  <div className="draw-ledger-line">
   <h4>订阅余额与里程</h4>
   <span>{labels[b.state]}　·　{v.total} 个月 / {b.entitlementDays} 天</span>
   <button type="button" className="button" onClick={reload}>刷新服务月</button>
  </div>
  <dl>{[['订阅剩余',duration(b.totalLeftMs)],['其中已付可用',duration(b.paidLeftMs)],
    [b.state==='ACTIVE'?'本次连续用车':'本次启用已用',duration(b.continuousMs)],['累计已付',b.paidMonths+' 个月']].map(([key,value])=>
     <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
  <p className="draw-ledger-dates">{b.expiresAt?<span>有效至 {stamp(b.expiresAt)}</span>:<span>首次实际交付起 {b.validityMonths} 个月内有效</span>}
   {b.designatedDueAt?<span>指定车约定归还　{stamp(b.designatedDueAt)}</span>:b.rotationAt&&<span>本车满 720 小时　{stamp(b.rotationAt)}</span>}{b.retainedUntil&&<span>已确认留用至　{stamp(b.retainedUntil)}</span>}{b.earliestResumeAt&&<span>最早恢复　{stamp(b.earliestResumeAt)}</span>}</p>
  {b.state==='EXPIRED'&&<p className="draw-ledger-warning">到期失效 {duration(b.expiredMs)}，最低付费承诺待核对 {b.minimumShortfallMonths} 个月。</p>}
  {!b.paidLeftMs&&b.totalLeftMs>0&&b.paidMonths>0&&<Next key={b.asOf} b={b} orderId={v.orderId} sequence={b.paidMonths+1}/>}
  {!!v.segments[0].months.length&&<ol>
   {v.segments[0].months.map(m=><li key={m.month}>
    <div><b>第 {m.month} 个月</b><small>{stamp(m.from)} 起</small></div>
    <div>已用 {duration(m.usedMs)}<small>{m.drives} 段用车</small></div>
    <div>已核对 {m.verifiedKm.toLocaleString('zh-CN')} 公里<small>月额度 {m.allowance.toLocaleString('zh-CN')} 公里</small></div>
    <span>{m.readingPending?'尚有读数待核对':'读数齐全'}</span>
   </li>)}
  </ol>}
  {['EXPIRED','USED','TERMINATED','PAUSED','RETURNED'].includes(b.state)&&<DrawMaturity early={['TERMINATED','PAUSED','RETURNED'].includes(b.state)} key={v.orderId} orderId={v.orderId} refreshKey={b.asOf}/>}
  <ExpiryHistory v={v}/>
  <p>累计使用 30 天为一个订阅月。换车不重置当月里程，恢复用车先接续已付余额。</p>
  <p className="draw-ledger-dates"><span>核对时间（北京时间）</span><span>{stamp(b.asOf)}</span></p>
 </div>;
}
