export const captions={
 OPEN:'待拟定',WAITING:'核对中',PROPOSED:'待独立复核',PRESENTED:'待客户核对',OBJECTED:'客户有异议',
 ACCEPTED:'客户已确认',CHANGED:'依据有变化',EXECUTED:'已入账',
};
export const causes={CUSTOMER:'已核实可正常供车',SUPPLIER:'供方原因免计',RELEASED:'解除或约定减免',FULFILLED:'已满足最低承诺'};
export type Cause=keyof typeof causes;
export type Step='PROPOSE'|'WITHDRAW'|'REVIEW'|'EXECUTE';
export type Figures={
 months:number;monthlyFen:number;usedMs:number;paidMonths:number;expiredMs:number;paidExpiredMs:number;
 minimumFen:number;paidRentFen:number;outstandingFen:number;excludedFen:number;chargeFen:number;
 depositFen:number;depositReceivedFen:number;priorAppliedFen:number;priorReservedFen:number;priorReturnedFen:number;
 availableFen:number;depositUseFen:number;refundFen:number;balanceDueFen:number;
};
type Posting={postedAt:number;confirmedAt:number;appliedFen:number;unpaidFen:number;chargeBillId:string|null;
 returnedFen:number;refundPendingFen:number;refundDueAt:number|null};
const postingKeys=['postedAt','confirmedAt','appliedFen','unpaidFen','chargeBillId','returnedFen','refundPendingFen','refundDueAt'];
export type Sheet={posting?:Posting;orderId:string;sourceHash:string;revision:number;firstAt:number;expiresAt:number;receivedAt:number|null;
 state:keyof typeof captions;termState:string;actions:Step[];amounts:Figures|null;blockers:string[];
 cause:Cause|null;note:string;customerNote:string;noticeCount:number;supplyReview:boolean;evidence:{id:string;size:number}[]};
const paths:Record<keyof typeof captions,Step[]>={WAITING:[],CHANGED:['WITHDRAW'],OPEN:['PROPOSE'],PROPOSED:['WITHDRAW','REVIEW'],
 PRESENTED:['WITHDRAW'],OBJECTED:['PROPOSE'],ACCEPTED:['EXECUTE'],EXECUTED:[]};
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
 if(s.state==='WAITING'||s.state==='CHANGED'){
  valid(s.amounts===null);
  return s;
 }
 const a=s.amounts;
 if(!a)throw Error('本单结算明细缺失，请重新读取。');
 valid(['USED','EXPIRED'].includes(s.termState)&&Number.isSafeInteger(s.receivedAt)&&s.receivedAt!>=s.firstAt&&s.receivedAt!<8e15&&
  Object.values(a).every(v=>Number.isSafeInteger(v)&&v>=0)&&[3,6,12].includes(a.months)&&a.monthlyFen>0&&
  a.usedMs>0&&Math.ceil(a.usedMs/(30*day))===a.paidMonths&&a.paidMonths<=a.months&&
  a.expiredMs===a.months*30*day-a.usedMs&&a.paidExpiredMs===a.paidMonths*30*day-a.usedMs&&
  a.minimumFen===3*a.monthlyFen&&a.paidRentFen===a.paidMonths*a.monthlyFen&&
  a.outstandingFen===Math.max(0,a.minimumFen-a.paidRentFen)&&a.chargeFen===a.outstandingFen-a.excludedFen&&
  a.depositFen>0&&a.depositFen===a.depositReceivedFen&&a.availableFen===a.depositReceivedFen-a.priorAppliedFen-a.priorReservedFen-a.priorReturnedFen&&
  a.depositUseFen===Math.min(a.availableFen,a.chargeFen)&&a.refundFen===a.availableFen-a.depositUseFen&&a.balanceDueFen===a.chargeFen-a.depositUseFen);
 const p=s.posting;
 if(p)valid(Object.keys(p).every(k=>postingKeys.includes(k))&&
  [p.confirmedAt,p.postedAt].every(t=>Number.isSafeInteger(t)&&t>0&&t<8e15)&&
  p.confirmedAt>=s.receivedAt!&&p.postedAt>=p.confirmedAt&&(s.termState!=='EXPIRED'||p.confirmedAt>=s.expiresAt)&&
  p.appliedFen===a.depositUseFen&&[p.unpaidFen,p.returnedFen,p.refundPendingFen].every(v=>Number.isSafeInteger(v)&&v>=0)&&
  p.unpaidFen<=a.balanceDueFen&&p.returnedFen+p.refundPendingFen===a.refundFen&&
  (p.refundDueAt===null||a.refundFen>0&&Number.isSafeInteger(p.refundDueAt)&&p.refundDueAt>p.confirmedAt&&p.refundDueAt<8e15)&&
  (p.unpaidFen?typeof p.chargeBillId==='string'&&/^[\w-]{1,128}$/.test(p.chargeBillId):p.chargeBillId===null));
 valid(s.state==='OPEN'?s.cause===null&&!a.excludedFen:s.cause&&Object.hasOwn(causes,s.cause)&&s.evidence.length&&s.note.trim()&&
  (!a.outstandingFen?s.cause==='FULFILLED':s.cause==='CUSTOMER'?!s.supplyReview&&!a.excludedFen:
   (s.cause==='SUPPLIER'||s.cause==='RELEASED')&&a.excludedFen>0));
 return s;
}
export function timeUsed(ms:number){
 const day=86400000;
 const parts=[Math.floor(ms/day)+' 天',Math.floor(ms%day/3600000)+' 小时',Math.floor(ms%3600000/60000)+' 分钟'];
 return parts.filter(p=>!p.startsWith('0 ')).join(' ')||(ms?'不足 1 分钟':'0 天');
}
