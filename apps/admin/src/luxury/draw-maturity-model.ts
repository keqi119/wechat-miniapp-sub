export const captions={
 OPEN:'待拟定',WAITING:'核对中',PROPOSED:'待独立复核',PRESENTED:'待客户核对',OBJECTED:'客户有异议',
 ACCEPTED:'客户已确认',CHANGED:'依据有变化',EXECUTED:'已入账',
};
export const exitLabels={VOLUNTARY_EXIT:'客户自愿提前解除',PROVIDER_EXIT:'供方原因解除',STATUTORY_EXIT:'依法解除'};
type LastUse={usedMs:number;monthlyKm:number;verifiedKm:number};
type ExitCause=keyof typeof exitLabels;
export const causes={...exitLabels,CUSTOMER:'已核实可正常供车',SUPPLIER:'供方原因免计',RELEASED:'解除或约定减免',FULFILLED:'已满足最低承诺'};
export type Cause=keyof typeof causes;
export type Step='PROPOSE_EXIT'|'PROPOSE'|'WITHDRAW'|'REVIEW'|'EXECUTE';
export type Figures={
 termination?:{cause:ExitCause;endedMs:number;validRentFen:number;rentRefundFen:number;lastMonth?:LastUse&{allowanceKm:number;finalRentFen:number}};
 months:number;monthlyFen:number;usedMs:number;paidMonths:number;expiredMs:number;paidExpiredMs:number;
 minimumFen:number;paidRentFen:number;outstandingFen:number;excludedFen:number;chargeFen:number;
 depositFen:number;depositReceivedFen:number;priorAppliedFen:number;priorReservedFen:number;priorReturnedFen:number;
 availableFen:number;depositUseFen:number;refundFen:number;balanceDueFen:number;
};
type Posting={postedAt:number;confirmedAt:number;appliedFen:number;unpaidFen:number;chargeBillId:string|null;
 returnedFen:number;refundPendingFen:number;rentPendingFen?:number;rentReturnedFen?:number;refundDueAt:number|null};
const postingKeys=['postedAt','confirmedAt','appliedFen','unpaidFen','chargeBillId','returnedFen','refundPendingFen','refundDueAt'];
export type Sheet={exitOption?:{monthlyFen:number;paidMonths:number;voluntaryAllowed:boolean;lastMonth?:LastUse&{voluntaryKm:number}};posting?:Posting;orderId:string;sourceHash:string;revision:number;firstAt:number;expiresAt:number;receivedAt:number|null;
 state:keyof typeof captions;termState:string;actions:Step[];amounts:Figures|null;blockers:string[];
 cause:Cause|null;note:string;customerNote:string;noticeCount:number;supplyReview:boolean;evidence:{id:string;size:number}[]};
const paths:Record<keyof typeof captions,Step[]>={WAITING:['PROPOSE_EXIT'],CHANGED:['WITHDRAW'],OPEN:['PROPOSE'],PROPOSED:['WITHDRAW','REVIEW'],
 PRESENTED:['WITHDRAW'],OBJECTED:['PROPOSE','PROPOSE_EXIT'],ACCEPTED:['EXECUTE'],EXECUTED:[]};
const period=30*86400000;
function useMatches(m:LastUse){
 return [m.usedMs,m.monthlyKm,m.verifiedKm].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER)&&
  m.monthlyKm>0&&m.usedMs>0&&m.usedMs<period;
}
const quota=(m:LastUse)=>Number((BigInt(m.monthlyKm)*BigInt(m.usedMs)+BigInt(period-1))/BigInt(period));
export function assertMaturity(s:Sheet,id:string){
 const day=86400000;
 function valid(v:unknown){if(!v)throw Error('结算记录与本单不一致，请刷新核对。');}
 valid(s&&s.orderId===id&&/^[\w-]{1,128}$/.test(id)&&Object.hasOwn(captions,s.state)&&
  Number.isSafeInteger(s.revision)&&s.revision>=0&&/^[a-f0-9]{64}$/.test(s.sourceHash)&&
  (s.state==='EXECUTED'?!!s.posting:!Object.hasOwn(s,'posting'))&&
  Array.isArray(s.actions)&&s.actions.every(x=>paths[s.state].includes(x))&&Array.isArray(s.evidence)&&s.evidence.length<=6&&
  s.evidence.every(f=>/^[\w-]{1,128}$/.test(f.id)&&Number.isSafeInteger(f.size)&&f.size>0)&&
  Array.isArray(s.blockers)&&s.blockers.every(x=>typeof x==='string')&&
  [s.firstAt,s.expiresAt].every(t=>Number.isSafeInteger(t)&&t>0&&t<8e15)&&s.firstAt<s.expiresAt&&
  [s.note,s.customerNote].every(x=>typeof x==='string'&&x.length<=800));
 const option=s.exitOption,eligible=['RETURNED','PAUSED'].includes(s.termState);
 if(option)valid(eligible&&['WAITING','OBJECTED'].includes(s.state)&&typeof option.voluntaryAllowed==='boolean'&&
  option.voluntaryAllowed===!s.supplyReview&&Number.isSafeInteger(option.monthlyFen)&&option.monthlyFen>0&&
  Number.isSafeInteger(option.paidMonths)&&option.paidMonths>0&&(option.paidMonths<12||option.paidMonths===12&&!!option.lastMonth)&&
  (!option.lastMonth||useMatches(option.lastMonth)&&option.lastMonth.voluntaryKm===quota(option.lastMonth)));
 valid(!s.actions.includes('PROPOSE_EXIT')||!!option&&!s.actions.includes('PROPOSE'));
 if(s.state==='WAITING'||s.state==='CHANGED'){
  valid(s.amounts===null);
  return s;
 }
 const a=s.amounts;
 if(!a)throw Error('本单结算明细缺失，请重新读取。');
 const exit=a.termination;
 if(exit){
  const m=exit.lastMonth;
  valid(m?useMatches(m)&&m.usedMs===a.usedMs%period&&Number.isSafeInteger(m.finalRentFen)&&
   m.finalRentFen>=0&&m.finalRentFen<=a.monthlyFen&&a.monthlyFen-m.finalRentFen===exit.rentRefundFen&&
   Number.isSafeInteger(m.allowanceKm)&&m.allowanceKm>=0&&m.allowanceKm<=m.monthlyKm&&
   (exit.cause!=='VOLUNTARY_EXIT'||quota(m)===m.allowanceKm):a.paidExpiredMs===0&&exit.rentRefundFen===0);
  valid(eligible&&Object.hasOwn(exitLabels,exit.cause)&&exit.cause===s.cause&&
   (exit.cause!=='VOLUNTARY_EXIT'||!s.supplyReview)&&exit.validRentFen===a.paidRentFen-exit.rentRefundFen&&
   exit.endedMs===a.months*30*day-a.usedMs&&exit.endedMs>0&&!a.expiredMs&&
   a.chargeFen===(s.cause==='VOLUNTARY_EXIT'?Math.min(a.monthlyFen,a.outstandingFen):0)&&
   a.excludedFen===a.outstandingFen&&a.depositUseFen===0);
 }else valid(!option&&['USED','EXPIRED'].includes(s.termState)&&a.expiredMs===a.months*30*day-a.usedMs&&
  a.chargeFen===a.outstandingFen-a.excludedFen&&a.depositUseFen===Math.min(a.availableFen,a.chargeFen));
 valid(Number.isSafeInteger(s.receivedAt)&&s.receivedAt!>=s.firstAt&&s.receivedAt!<8e15&&
  Object.entries(a).every(([k,v])=>k==='termination'?!!exit:typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)&&[3,6,12].includes(a.months)&&a.monthlyFen>0&&
  a.usedMs>0&&Math.ceil(a.usedMs/(30*day))===a.paidMonths&&a.paidMonths<=a.months&&
  a.paidExpiredMs===a.paidMonths*30*day-a.usedMs&&
  a.minimumFen===3*a.monthlyFen&&a.paidRentFen===a.paidMonths*a.monthlyFen&&
  a.outstandingFen===Math.max(0,a.minimumFen-(exit?.validRentFen??a.paidRentFen))&&
  a.depositFen>0&&a.depositFen===a.depositReceivedFen&&a.availableFen===a.depositReceivedFen-a.priorAppliedFen-a.priorReservedFen-a.priorReturnedFen&&
  a.refundFen===a.availableFen-a.depositUseFen&&a.balanceDueFen===a.chargeFen-a.depositUseFen);
 const p=s.posting;
 if(p)valid(Object.keys(p).every(k=>postingKeys.includes(k)||exit?.lastMonth&&['rentPendingFen','rentReturnedFen'].includes(k))&&
  (!exit?.lastMonth||[p.rentPendingFen,p.rentReturnedFen].every(n=>Number.isSafeInteger(n)&&n!>=0)&&
   (p.rentReturnedFen! + p.rentPendingFen!)===exit.rentRefundFen)&&
  [p.confirmedAt,p.postedAt].every(t=>Number.isSafeInteger(t)&&t>0&&t<8e15)&&
  p.confirmedAt>=s.receivedAt!&&p.postedAt>=p.confirmedAt&&(s.termState!=='EXPIRED'||p.confirmedAt>=s.expiresAt)&&
  p.appliedFen===a.depositUseFen&&[p.unpaidFen,p.returnedFen,p.refundPendingFen].every(v=>Number.isSafeInteger(v)&&v>=0)&&
  p.unpaidFen<=a.balanceDueFen&&p.returnedFen+p.refundPendingFen===a.refundFen&&
  (p.refundDueAt===null||(a.refundFen>0||!!exit?.rentRefundFen)&&Number.isSafeInteger(p.refundDueAt)&&p.refundDueAt>p.confirmedAt&&p.refundDueAt<8e15)&&
  (p.unpaidFen?typeof p.chargeBillId==='string'&&/^[\w-]{1,128}$/.test(p.chargeBillId):p.chargeBillId===null));
 valid(s.state==='OPEN'?s.cause===null&&!a.excludedFen:s.cause&&Object.hasOwn(causes,s.cause)&&s.evidence.length&&s.note.trim()&&
  (exit?true:!a.outstandingFen?s.cause==='FULFILLED':s.cause==='CUSTOMER'?!s.supplyReview&&!a.excludedFen:
   (s.cause==='SUPPLIER'||s.cause==='RELEASED')&&a.excludedFen>0));
 return s;
}
export function timeUsed(ms:number){
 const day=86400000;
 const parts=[Math.floor(ms/day)+' 天',Math.floor(ms%day/3600000)+' 小时',Math.floor(ms%3600000/60000)+' 分钟'];
 return parts.filter(p=>!p.startsWith('0 ')).join(' ')||(ms?'不足 1 分钟':'0 天');
}
