export const stages={BOOKED:'已预付',UNAPPLIED:'收款待核对',REQUESTED:'客户申请取消',REVIEW:'待独立复核',REVISION:'待更正',APPROVED:'结算已核定'};
export const kinds={PREPARATION:'整备',TRANSPORT:'运输',THIRD_PARTY:'第三方'};
export const causes={SUPPLIER:'供方原因',CUSTOMER:'客户原因',UNAPPLIED:'未用于预约的实收'};
export const actions={REQUEST:'客户申请取消',OPINION:'客户意见',ASSESS:'费用核定',REVISE:'退回更正',APPROVE:'独立复核通过'};
export type Cost={line:string;kind:keyof typeof kinds;actual:string;saved:string;returned:string;disputed:string;detail:string;evidenceId:string};
export type Form={cause:keyof typeof causes;reason:string;basisId:string;costs:Cost[];confirmed:boolean};
export type Proposed={basisId:string;cause:keyof typeof causes;sourceHash:string;refundFen:number;costFen:number;disputedFen:number;
 costs:{detail:string;kind:keyof typeof kinds;line:string;incurredFen:number;avoidedFen:number;returnedFen:number;netFen:number;disputedFen:number;evidenceId:string}[]};
export type Statement={paymentId:string;billId:string;paidAt:string;stage:keyof typeof stages;revision:number;unapplied:boolean;reviewRequired:boolean;
 amountFen:number;authorizedFen:number;refundedFen:number;pendingFen:number;canAssess:boolean;canReview:boolean;assessment:Proposed|null;
 lines:{key:string;label:string;amountFen:number;refundPayer:string;refundAgent:string}[];
 events:{revision:number;kind:keyof typeof actions;note:string;at:string;assessment?:Proposed}[];
 obligations:{id:string;refundIds:string[];amountFen:number;availableFen:number;refundedFen:number;dueAt:string|null}[]};
const identifier=(v:string)=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v);
const amount=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
function valid(ok:unknown):asserts ok{if(!ok)throw Error('请按原收款核对结算明细、凭证和退款记录。');}
export function verifySettlement(s:Statement,paymentId?:string){
 valid(identifier(s.paymentId)&&identifier(s.billId)&&(!paymentId||paymentId===s.paymentId)&&Object.hasOwn(stages,s.stage)&&
  [s.amountFen,s.authorizedFen,s.refundedFen,s.pendingFen].every(amount)&&s.amountFen>0&&s.authorizedFen<=s.amountFen&&
  s.pendingFen+s.refundedFen<=s.authorizedFen&&s.lines?.every(l=>identifier(l.key)&&amount(l.amountFen))&&
  s.lines.reduce((n,l)=>n+l.amountFen,0)===s.amountFen&&s.events?.length===s.revision&&
  s.events.every((e,i)=>e.revision===i+1&&Object.hasOwn(actions,e.kind))&&
  s.obligations?.every(o=>identifier(o.id)&&Array.isArray(o.refundIds)&&o.refundIds.every(identifier)&&amount(o.amountFen)&&amount(o.availableFen)&&amount(o.refundedFen)&&o.availableFen+o.refundedFen<=o.amountFen)&&
  s.obligations.reduce((n,o)=>n+o.amountFen,0)===s.authorizedFen&&s.obligations.reduce((n,o)=>n+o.refundedFen,0)===s.refundedFen);
 const a=s.assessment;
 if(a)valid(identifier(a.basisId)&&/^[a-f0-9]{64}$/.test(a.sourceHash)&&Object.hasOwn(causes,a.cause)&&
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
export function assessment(row:Statement,f:Form){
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
