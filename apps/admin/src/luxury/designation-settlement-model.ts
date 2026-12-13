export const stages={BOOKED:'已预付',UNAPPLIED:'收款待核对',REQUESTED:'客户申请取消',REVIEW:'待独立复核',REVISION:'待更正',APPROVED:'结算已核定'};
export const kinds={PREPARATION:'整备',TRANSPORT:'运输',THIRD_PARTY:'第三方'};
export const performanceCauses={CUSTOMER_EARLY:'客户自愿提前归还',ORDINARY:'正常结算',SUPPLIER_ADJUSTMENT:'供方原因减免',LEGAL_ADJUSTMENT:'依法调整'};
export const causes={...performanceCauses,SUPPLIER:'供方原因',CUSTOMER:'客户原因',UNAPPLIED:'未用于预约的实收'};
export const actions={REQUEST:'客户申请取消',OPINION:'客户意见',ASSESS:'费用核定',REVISE:'退回更正',APPROVE:'独立复核通过'};
export type Cost={line:string;kind:keyof typeof kinds;actual:string;saved:string;returned:string;disputed:string;detail:string;evidenceId:string};
export type Form={cause:keyof typeof causes;reason:string;basisId:string;costs:Cost[];confirmed:boolean};
type Performance={deliveryId:string;returnId:string;handoverHash:string;deliveredAt:string;returnedAt:string;days:number;
 reservedDays:number;rentFen:number;serviceFen:number;transportCapFen:number;early:boolean};
type Usage=Omit<Performance,'days'>&{days:number|null;transportFen:number;adjustmentEvidenceId:string|null;transportEvidenceId:string|null};
export type UsageForm={cause:keyof typeof performanceCauses|'';reason:string;transport:string;rent:string;service:string;
 adjustmentId:string;transportId:string;confirmed:boolean};
export type Proposed={paidFen:number;usage?:Usage;lines:{key:string;costFen:number;paidFen:number;refundFen:number;disputedFen:number}[];basisId:string;cause:keyof typeof causes;sourceHash:string;refundFen:number;costFen:number;disputedFen:number;
 costs:{detail:string;kind:keyof typeof kinds;line:string;incurredFen:number;avoidedFen:number;returnedFen:number;netFen:number;disputedFen:number;evidenceId:string}[]};
export const lateReasons={UNVERIFIED:'暂未核实',CUSTOMER:'客户原因',CANNOT_RECEIVE:'现场无法接收',SUPPLIER:'供方原因',AGREED:'已同意延期',SETTLED:'同项已结清'};
export const collections={ZERO:'无需支付',AUTHORIZED:'单独代收',OVER_LIMIT:'超过授权上限',EXPIRED:'授权到期',NO_AUTHORITY:'未授权线上代收'};
export type LateAuthority={creditor:string;agent:string;limitFen:number;endsAt:string};
export type LateScope={dueAt:string;returnedAt:string;authority:LateAuthority|null;dailyFen:number};
export type LateResult=LateScope&{status:'PREVIEW'|'FINAL';billId:string|null;collection:keyof typeof collections;expired:boolean;
 graceMs:number;excludedMs:number;attributableMs:number;billableMs:number;amountFen:number;sourceHash?:string;
 spans:{startsAt:string;endsAt:string;kind:keyof typeof lateReasons}[]};
export type LateStatement=(LateScope&{status:'PENDING'})|LateResult;
export function lateAuthorizationInput(enabled:boolean,limit:string,expiry:string,cross:boolean,due:string){
 if(!enabled)return {};
 const limitFen=fen(limit);
 if(!limitFen||!(Date.parse(expiry)>Date.parse(due)))throw Error('请填写本单迟还代收退上限及晚于约定归还的授权截止时间');
 return {lateAuthority:{creditor:cross?'ACTUAL_OWNER':'OWNER',limitFen,endsAt:new Date(expiry).toISOString()}};
}
export function verifyLate<T extends LateStatement>(value:T,scope:Pick<LateScope,'dueAt'|'returnedAt'>){
 const {dueAt,returnedAt,authority:a}=value;
 valid(Date.parse(dueAt)===Date.parse(scope.dueAt)&&Date.parse(returnedAt)===Date.parse(scope.returnedAt)&&
  Date.parse(dueAt)<Date.parse(returnedAt)&&value.dailyFen===100000&&(!a||typeof a.creditor==='string'&&a.creditor.trim()&&typeof a.agent==='string'&&a.agent.trim()&&
   amount(a.limitFen)&&a.limitFen>0&&Date.parse(a.endsAt)>Date.parse(dueAt)));
 if(value.status==='PENDING')return value;
 const v=value as LateResult;
 let t=Date.parse(dueAt),liability=0;
 valid(Array.isArray(v.spans)&&v.spans.every(p=>{
  const end=Date.parse(p.endsAt);
  if(t!==Date.parse(p.startsAt)||!(end>t)||!Object.hasOwn(lateReasons,p.kind))return false;
  if(p.kind==='CUSTOMER')liability+=end-t;
  t=end;return true;
 }));
 valid(t===Date.parse(returnedAt)&&v.attributableMs===liability&&v.excludedMs===t-Date.parse(dueAt)-liability&&
  v.graceMs===Math.min(liability,3600000)&&v.billableMs===liability-v.graceMs&&amount(v.amountFen)&&
  v.amountFen===Math.floor((v.billableMs+432)/864)&&Object.hasOwn(collections,v.collection)&&
  (v.amountFen===0)===(v.collection==='ZERO')&&(v.collection!=='AUTHORIZED'||a&&a.limitFen>=v.amountFen)&&
  (v.status==='PREVIEW'?!v.billId&&/^[a-f0-9]{64}$/.test(v.sourceHash??''):
   v.status==='FINAL'&&(v.collection==='AUTHORIZED'?identifier(v.billId):!v.billId)));
 return value;
}
export type Statement={late?:LateStatement;startsAt:string;endsAt:string;performance?:Performance;transferStarted?:boolean;paymentId:string;billId:string;paidAt:string;stage:keyof typeof stages;revision:number;unapplied:boolean;reviewRequired:boolean;
 amountFen:number;authorizedFen:number;refundedFen:number;pendingFen:number;canAssess:boolean;canReview:boolean;assessment:Proposed|null;
 lines:{key:string;label:string;amountFen:number;refundPayer:string;refundAgent:string}[];
 events:{revision:number;kind:keyof typeof actions;note:string;at:string;assessment?:Proposed}[];
 obligations:{id:string;refundIds:string[];amountFen:number;availableFen:number;refundedFen:number;dueAt:string|null}[]};
const identifier=(v:string|null):v is string=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v);
const amount=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
function valid(ok:unknown):asserts ok{if(!ok)throw Error('请按原收款核对结算明细、凭证和退款记录。');}
function verifyActual(v:Statement){
 const p=v.performance;
 if(!p)return;
 const t=Date.parse(p.deliveredAt),r=Date.parse(p.returnedAt),start=Date.parse(v.startsAt),end=Date.parse(v.endsAt);
 valid(v.transferStarted===true&&!v.unapplied&&identifier(p.deliveryId)&&identifier(p.returnId)&&p.deliveryId!==p.returnId&&
  /^[a-f0-9]{64}$/.test(p.handoverHash)&&t>=start&&t<end&&r>t&&p.early===(r<end)&&
  Number.isInteger(p.reservedDays)&&p.reservedDays>=3&&p.reservedDays<=14&&end-start===p.reservedDays*86400000&&
  p.days===(p.early?Math.min(p.reservedDays,Math.max(3,Math.ceil((r-t)/86400000))):p.reservedDays)&&
  p.rentFen===p.days*99900&&p.serviceFen===80000&&amount(p.transportCapFen));
 const original={rent:p.reservedDays*99900,service:p.serviceFen,transport:p.transportCapFen};
 valid(new Set(v.lines.map(l=>l.key)).size===v.lines.length&&v.lines.every(l=>Object.hasOwn(original,l.key)&&
  original[l.key as keyof typeof original]===l.amountFen&&l.amountFen>0)&&v.amountFen===original.rent+original.service+original.transport);
}
function verifyUsage(v:Statement,a:Proposed){
 const u=a.usage,p=v.performance;
 valid(!!p===!!u);
 if(!u||!p)return;
 const relief=['SUPPLIER_ADJUSTMENT','LEGAL_ADJUSTMENT'].includes(a.cause);
 valid(a.basisId===p.returnId&&u.handoverHash===p.handoverHash&&u.deliveredAt===p.deliveredAt&&u.returnedAt===p.returnedAt&&
  u.reservedDays===p.reservedDays&&u.early===p.early&&u.transportCapFen===p.transportCapFen&&
  u.deliveryId===p.deliveryId&&u.returnId===p.returnId&&(relief?u.days===null&&identifier(u.adjustmentEvidenceId):
   a.cause===(p.early?'CUSTOMER_EARLY':'ORDINARY')&&u.days===p.days&&u.rentFen===p.rentFen&&u.serviceFen===p.serviceFen&&u.adjustmentEvidenceId===null)&&
  (u.transportFen?identifier(u.transportEvidenceId)&&u.transportEvidenceId!==u.adjustmentEvidenceId:u.transportEvidenceId===null)&&
  [u.rentFen,u.serviceFen,u.transportFen,a.refundFen,a.costFen].every(amount)&&u.transportFen<=p.transportCapFen&&
  a.paidFen===v.amountFen&&a.costFen+a.refundFen===a.paidFen&&u.rentFen+u.serviceFen+u.transportFen===a.costFen&&
  !a.costs.length&&a.disputedFen===0&&a.lines.length===v.lines.length);
 const charges={rent:u.rentFen,service:u.serviceFen,transport:u.transportFen};
 valid(a.lines.every((l,i)=>l.key===v.lines[i].key&&l.paidFen===v.lines[i].amountFen&&l.disputedFen===0&&
  l.costFen===charges[l.key as keyof typeof charges]&&amount(l.refundFen)&&l.refundFen+l.costFen===l.paidFen));
}
export function verifySettlement(s:Statement,paymentId?:string){
 valid(identifier(s.paymentId)&&identifier(s.billId)&&(!paymentId||paymentId===s.paymentId)&&Object.hasOwn(stages,s.stage)&&
  [s.amountFen,s.authorizedFen,s.refundedFen,s.pendingFen].every(amount)&&s.amountFen>0&&s.authorizedFen<=s.amountFen&&
  s.pendingFen+s.refundedFen<=s.authorizedFen&&s.lines?.every(l=>identifier(l.key)&&amount(l.amountFen))&&
  s.lines.reduce((n,l)=>n+l.amountFen,0)===s.amountFen&&s.events?.length===s.revision&&
  s.events.every((e,i)=>e.revision===i+1&&Object.hasOwn(actions,e.kind))&&
  s.obligations?.every(o=>identifier(o.id)&&Array.isArray(o.refundIds)&&o.refundIds.every(identifier)&&amount(o.amountFen)&&amount(o.availableFen)&&amount(o.refundedFen)&&o.availableFen+o.refundedFen<=o.amountFen)&&
  s.obligations.reduce((n,o)=>n+o.amountFen,0)===s.authorizedFen&&s.obligations.reduce((n,o)=>n+o.refundedFen,0)===s.refundedFen);
 verifyActual(s);
 if(s.late){
  valid(s.performance&&s.late.status!=='PREVIEW');
  verifyLate(s.late,{dueAt:s.endsAt,returnedAt:s.performance.returnedAt});
 }
 const a=s.assessment;
 if(s.performance){
  const history=s.events.filter(e=>e.assessment);
  valid(JSON.stringify(a??null)===JSON.stringify(history.at(-1)?.assessment??null));
  for(const e of history){
   valid(e.kind==='ASSESS'&&/^[a-f0-9]{64}$/.test(e.assessment!.sourceHash));verifyUsage(s,e.assessment!);
  }
 }else if(a)valid(!a.usage&&!Object.hasOwn(performanceCauses,a.cause)&&identifier(a.basisId)&&/^[a-f0-9]{64}$/.test(a.sourceHash)&&Object.hasOwn(causes,a.cause)&&
  a.costs.every(c=>identifier(c.evidenceId)&&Object.hasOwn(kinds,c.kind)&&s.lines.some(l=>l.key===c.line)&&
   [c.incurredFen,c.avoidedFen,c.returnedFen,c.netFen,c.disputedFen].every(amount)&&c.netFen+c.avoidedFen+c.returnedFen===c.incurredFen&&c.disputedFen<=c.netFen)&&
  a.costs.reduce((n,c)=>n+c.netFen,0)===a.costFen&&a.costs.reduce((n,c)=>n+c.disputedFen,0)===a.disputedFen&&
  amount(a.refundFen)&&a.refundFen+a.costFen===s.amountFen);
 return s;
}
export function blankCost(line:string):Cost{return {line,kind:'PREPARATION',actual:'',saved:'0',returned:'0',disputed:'0',detail:'',evidenceId:''};}
export function fen(s:string){
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(s.trim()))throw Error('金额请填写非负数，最多两位小数。');
 const [n,d='']=s.trim().split('.'),v=Number(n)*100+Number(d.padEnd(2,'0'));
 valid(amount(v));return v;
}
export function usageProposal(row:Statement,f:UsageForm){
 const p=row.performance;
 valid(p&&row.transferStarted&&f.confirmed&&f.reason.trim()&&Object.hasOwn(performanceCauses,f.cause));
 const relief=f.cause==='SUPPLIER_ADJUSTMENT'||f.cause==='LEGAL_ADJUSTMENT';
 const performedTransportFen=fen(f.transport),rent=relief?fen(f.rent):p.rentFen,service=relief?fen(f.service):p.serviceFen;
 if(!relief&&f.cause!==(p.early?'CUSTOMER_EARLY':'ORDINARY'))throw Error('结算情形与实际归还时间不符。');
 if(performedTransportFen>p.transportCapFen||rent>p.reservedDays*99900||service>p.serviceFen)throw Error('每项实收均不能超过原付款。');
 if(performedTransportFen&&!identifier(f.transportId))throw Error('请上传已履行的运输凭证。');
 if(relief&&(!identifier(f.adjustmentId)||performedTransportFen&&f.adjustmentId===f.transportId))throw Error('请单独上传减免依据。');
 const refund=row.amountFen-rent-service-performedTransportFen;
 valid(refund>=row.authorizedFen);
 return {refund,body:{revision:row.revision,cause:f.cause,reason:f.reason.trim(),shareEvidence:true,handoverHash:p.handoverHash,
  performedTransportFen,...(performedTransportFen?{transportEvidenceId:f.transportId}:{}),
  ...(relief?{adjustedRentFen:rent,adjustedServiceFen:service,adjustmentEvidenceId:f.adjustmentId}:{})}};
}
export function assessment(row:Statement,f:Form){
 valid(!row.performance&&!row.transferStarted&&!Object.hasOwn(performanceCauses,f.cause));
 if(!f.confirmed||!f.reason.trim()||!identifier(f.basisId))throw Error('请填写依据、上传凭证并核实车辆尚未交付。');
 valid(Object.hasOwn(causes,f.cause)&&row.unapplied===(f.cause==='UNAPPLIED')&&f.costs.length<=20&&
  (f.cause==='CUSTOMER'||!f.costs.length));
 const seen=new Set([f.basisId]);
 let refund=row.amountFen;
 const costs=f.costs.map(c=>{
  const incurredFen=fen(c.actual),avoidedFen=fen(c.saved),returnedFen=fen(c.returned),disputedFen=fen(c.disputed);
  valid(incurredFen>0&&disputedFen<=incurredFen-avoidedFen-returnedFen&&row.lines.some(l=>l.key===c.line)&&
   Object.hasOwn(kinds,c.kind)&&c.detail.trim()&&identifier(c.evidenceId)&&!seen.has(c.evidenceId));
  seen.add(c.evidenceId);refund-=incurredFen-avoidedFen-returnedFen;
  return {kind:c.kind,detail:c.detail.trim(),line:c.line,incurredFen,avoidedFen,returnedFen,disputedFen,evidenceId:c.evidenceId,unavoidable:true};
 });
 valid(refund>=row.authorizedFen&&row.lines.every(l=>l.amountFen>=costs.filter(c=>c.line===l.key)
  .reduce((n,c)=>n+c.incurredFen-c.avoidedFen-c.returnedFen,0)));
 return {refund,body:{cause:f.cause,reason:f.reason.trim(),basisId:f.basisId,costs,noDelivery:true,shareEvidence:true,revision:row.revision}};
}
