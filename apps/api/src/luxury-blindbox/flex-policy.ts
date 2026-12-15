import {ensure} from '../common/errors';

export const flexRule='BLIND_BOX_FLEX_30D_V1' as const;
const hour=3_600_000, day=24*hour, period=30*day;
export const flexMillis={hour,day,period};
export function flexTerms(months:number){
 ensure(months===3||months===6||months===12,400,'DRAW_TERM','请选择 3、6 或 12 个月订阅');
 return {subscriptionMonths:months,entitlementDays:months*30,validityMonths:months===12?15:12,
  minimumMonths:3,daysPerMonth:30,payment:'MONTHLY_ADVANCE',pauseNoticeHours:72,minimumPauseDays:7} as const;
}

export function flexDeadline(start:number,subscriptionMonths:number){
 const months=flexTerms(subscriptionMonths).validityMonths;
 const d=new Date(start+8*hour),dom=d.getUTCDate();
 d.setUTCMonth(d.getUTCMonth()+months+1,0);
 d.setUTCDate(Math.min(dom,d.getUTCDate()));
 return +d-8*hour;
}

// Project an uninterrupted finish from a real delivery. Time without a car
// cannot consume subscription credit or move the original expiry anniversary.
export function drawUseEnd(months:number,prior:readonly {startAt:Date;endAt:Date|null}[],actual:Date){
 const start=+(prior[0]?.startAt??actual);
 const expires=flexDeadline(start,months);
 let used=0,previous=0;
 for(const leg of prior){
  valid(leg.endAt&&+leg.startAt>=previous&&leg.endAt>leg.startAt&&leg.endAt<=actual);
  used+=+leg.endAt-+leg.startAt;
  previous=+leg.endAt;
 }
 valid(instant(+actual)&&instant(start)&&+actual<expires&&used<period*months);
 return Math.min(expires,+actual+period*months-used);
}

export type FlexEvent=({at:number}&(
 | {kind:'PAY';sequence:number;billId:string}
 | {kind:'DELIVER';vin:string;proof:string}
 | {kind:'RETURN';proof:string}
 | {kind:'PAUSE';requestedAt:number;plannedAt:number;approval:string}
 | {kind:'EXCUSED';reason:'SUPPLIER'|'TERMINATION'|'REFUSED_RETURN';approval:string}
));

function valid(condition:unknown):asserts condition {
 ensure(!!condition,409,'DRAW_FLEX_SOURCE','抽卡订阅的交接、收款或暂停依据不一致，请重新核对');
}
const instant=(time:number)=>Number.isSafeInteger(time)&&time>0&&time<8e15;

// Replay only verified payment, handover and approval evidence. A click, a pending
// reservation, or a draw cannot introduce a delivery or close an interval.
export function flexBalance(months:number,events:readonly FlexEvent[],asOf:number){
 const terms=flexTerms(months),capacity=months*period;
 let first:number|null=null,expires:number|null=null,delivered:number|null=null,vin:string|null=null;
 let stopped:number|null=null,resume:number|null=null,activation:number|null=null,terminated=false;
 let elapsed=0,continuous=0,paid=0,last=0;
 const usedProofs=new Set<string>();
 const proof=(value:string)=>{
  valid(typeof value==='string'&&value.trim()&&!usedProofs.has(value));
  usedProofs.add(value);
 };
 valid(instant(asOf));
 for(const event of events){
  const t=event.at;
  valid(instant(t)&&t>=last&&t<=asOf&&!terminated);
  last=t;
  const current=elapsed+(delivered===null?0:t-delivered);
  if(event.kind==='PAY'){
   valid(event.sequence===paid+1&&paid<months&&current>=paid*period&&
    (expires===null||t<expires)&&(resume===null||t>=resume));
   proof(event.billId);
   paid++;
  }else if(event.kind==='DELIVER'){
   valid(delivered===null&&elapsed<paid*period&&event.vin.trim()&&
    (resume===null?vin!==event.vin:t>=resume)&&(expires===null||t<expires));
   proof(event.proof);
   if(first===null){first=t;expires=flexDeadline(t,months);}
   if(resume!==null||activation===null){continuous=0;activation=t;}
   delivered=t;vin=event.vin;stopped=null;resume=null;
  }else if(event.kind==='RETURN'){
   valid(delivered!==null&&t>delivered&&expires!==null);
   proof(event.proof);
   const used=Math.max(0,Math.min(t,expires)-delivered);
   elapsed+=used;continuous+=used;
   delivered=null;stopped=t;
  }else{
   valid(stopped===t&&resume===null&&activation!==null&&expires!==null);
   proof(event.approval);
   if(event.kind==='PAUSE'){
    valid(instant(event.requestedAt)&&instant(event.plannedAt)&&event.requestedAt>=activation&&
     event.plannedAt-event.requestedAt>=72*hour&&event.plannedAt<=t&&continuous>=period&&
     elapsed<capacity&&t<expires);
    resume=t+7*day;
   }else{
    valid(event.kind==='EXCUSED'&&['SUPPLIER','TERMINATION','REFUSED_RETURN'].includes(event.reason));
    terminated=event.reason==='TERMINATION';
    resume=t;
   }
  }
 }
 const ongoing=delivered===null?0:Math.max(0,Math.min(asOf,expires!)-delivered);
 const actualMs=elapsed+ongoing,usedMs=Math.min(capacity,actualMs),continuousMs=continuous+ongoing;
 const expired=expires!==null&&asOf>=expires;
 const state=terminated?'TERMINATED':expired?'EXPIRED':usedMs===capacity?'USED':first===null?'PENDING':
  resume!==null?'PAUSED':delivered===null?'RETURNED':'ACTIVE';
 const totalLeftMs=expired||terminated?0:capacity-usedMs;
 const paidLeftMs=Math.min(totalLeftMs,Math.max(0,paid*period-usedMs));
 const rotationAt=delivered===null?null:delivered+period;
 const eligible=asOf+Math.max(0,period-continuousMs);
 const earliestPauseAt=state==='ACTIVE'&&eligible<Math.min(asOf+totalLeftMs,expires!)?eligible:null;
 return {...terms,state,firstAt:first,expiresAt:expires,usedMs,paidMonths:paid,unpaidUsedMs:Math.max(0,usedMs-paid*period),
  totalLeftMs,paidLeftMs,expiredMs:expired&&!terminated?capacity-usedMs:0,
  minimumShortfallMonths:expired&&!terminated?Math.max(0,terms.minimumMonths-Math.max(paid,Math.ceil(usedMs/period))):0,
  continuousMs,earliestPauseAt,earliestResumeAt:state==='PAUSED'?resume:null,rotationAt,
  noticeBy:rotationAt===null?null:rotationAt-72*hour,asOf} as const;
}

export type FlexBalance=ReturnType<typeof flexBalance>;
export function flexCanPause(s:FlexBalance,plannedAt:number){
 return instant(plannedAt)&&s.earliestPauseAt!==null&&plannedAt>=s.earliestPauseAt&&
  plannedAt-s.asOf>=72*hour&&plannedAt<s.asOf+s.totalLeftMs&&plannedAt<s.expiresAt!;
}

// A pending return takes priority. No bill on a pause until a new activation is requested.
export function flexDue(s:FlexBalance,activate=false){
 if(!s.totalLeftMs||s.paidLeftMs||s.paidMonths>=s.subscriptionMonths)return null;
 if(s.state==='PAUSED'&&(!activate||s.asOf<s.earliestResumeAt!))return null;
 if(s.state==='RETURNED'&&!activate)return null;
 return s.paidMonths+1;
}
