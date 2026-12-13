const {local,id}=require('../request/model');
const stages={BOOKED:'预约已确认',UNAPPLIED:'收款待核对',REQUESTED:'取消申请已提交',REVIEW:'费用复核中',REVISION:'费用待更正',APPROVED:'费用已核定'};
const actions={ASSESS:'提交结算明细',REQUEST:'申请取消',OPINION:'我的意见',APPROVE:'复核通过',REVISE:'退回更正'};
const usageCauses={CUSTOMER_EARLY:'自愿提前还车',ORDINARY:'按约结算',SUPPLIER_ADJUSTMENT:'供方原因减免',LEGAL_ADJUSTMENT:'依法调整'};
const causes={...usageCauses,CUSTOMER:'客户原因取消',SUPPLIER:'供方原因取消',UNAPPLIED:'未用于预约的收款'};
const types={PREPARATION:'整备',TRANSPORT:'运输',THIRD_PARTY:'第三方'};
function check(v){if(!v)throw Error('结算记录有变化，请重新读取。');}
function money(n){
 check(Number.isSafeInteger(n)&&n>=0&&n<=2147483647);
 return String(Math.floor(n/100)).replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+String(n%100).padStart(2,'0');
}
const amount=n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
const lateKinds={CUSTOMER:'客户原因',CANNOT_RECEIVE:'无法接收',SUPPLIER:'供方原因',AGREED:'已同意延期',SETTLED:'已结清',UNVERIFIED:'未核实'};
const lateNotes={AUTHORIZED:'已另列账单，不影响原付款退款。',ZERO:'本次无需支付迟还费。',OVER_LIMIT:'金额超出代收授权范围，请联系平台核对。',EXPIRED:'代收授权已到期，请联系平台核对。',NO_AUTHORITY:'未委托平台代收，本页仅供核对。'};
const minutes=ms=>Number((ms/60000).toFixed(3));
function lateView(row){
 const v=row.late;
 if(!v)return null;
 const p=row.performance,a=v.authority,start=Date.parse(row.endsAt),end=Date.parse(v.returnedAt);
 check(p&&start<end&&Date.parse(v.dueAt)===start&&end===Date.parse(p.returnedAt)&&v.dailyFen===100000&&
  (!a||typeof a.creditor==='string'&&a.creditor.trim()&&typeof a.agent==='string'&&a.agent.trim()&&
   amount(a.limitFen)&&a.limitFen>0&&Date.parse(a.endsAt)>start));
 if(v.status==='PENDING'){
  check(!v.billId&&v.amountFen===undefined);
  return {pending:true,note:'正在核对收车时间和原因。未核实或供方造成的等待不计费。'};
 }
 let ms=0,t=start;
 check(v.status==='FINAL'&&Array.isArray(v.spans)&&Object.hasOwn(lateNotes,v.collection)&&typeof v.expired==='boolean');
 const spans=v.spans.map(r=>{
  const next=Date.parse(r.endsAt);
  check(t===Date.parse(r.startsAt)&&next>t&&Object.hasOwn(lateKinds,r.kind));
  if(r.kind==='CUSTOMER')ms+=next-t;
  t=next;
  return {key:r.startsAt,label:lateKinds[r.kind],range:local(r.startsAt)+' 至 '+local(r.endsAt)};
 });
 const charged=v.collection==='AUTHORIZED';
 check(t===end&&ms===v.attributableMs&&v.excludedMs===end-start-ms&&v.graceMs===Math.min(ms,3600000)&&
  v.billableMs===ms-v.graceMs&&v.amountFen===Math.floor((v.billableMs+432)/864)&&
  (v.amountFen===0)===(v.collection==='ZERO')&&(charged?a&&a.limitFen>=v.amountFen&&id(v.billId)&&v.billId!==row.billId:!v.billId&&!v.expired));
 return {pending:false,amount:money(v.amountFen),excluded:minutes(v.excludedMs),grace:minutes(v.graceMs),billable:minutes(v.billableMs),
  total:minutes(end-start),spans,agent:charged?a.agent:'',creditor:charged?a.creditor:'',billId:charged?v.billId:'',
  note:lateNotes[v.expired?'EXPIRED':v.collection]};
}
function verifyActual(v){
 const p=v.performance;
 if(!p)return;
 const t=Date.parse(p.deliveredAt),r=Date.parse(p.returnedAt),start=Date.parse(v.startsAt),end=Date.parse(v.endsAt);
 check(v.transferStarted===true&&!v.unapplied&&id(p.deliveryId)&&id(p.returnId)&&p.deliveryId!==p.returnId&&
  /^[a-f0-9]{64}$/.test(p.handoverHash)&&t>=start&&t<end&&r>t&&p.early===(r<end)&&
  Number.isInteger(p.reservedDays)&&p.reservedDays>=3&&p.reservedDays<=14&&end-start===p.reservedDays*86400000&&
  p.days===(p.early?Math.min(p.reservedDays,Math.max(3,Math.ceil((r-t)/86400000))):p.reservedDays)&&
  p.rentFen===p.days*99900&&p.serviceFen===80000&&amount(p.transportCapFen));
 const original={rent:p.reservedDays*99900,service:p.serviceFen,transport:p.transportCapFen};
 check(new Set(v.lines.map(l=>l.key)).size===v.lines.length&&v.lines.every(l=>Object.hasOwn(original,l.key)&&
  original[l.key]===l.amountFen&&l.amountFen>0)&&v.amountFen===original.rent+original.service+original.transport);
}
function verifyUsage(v,a){
 const u=a.usage,p=v.performance;
 check(!!p===!!u);
 if(!u||!p)return;
 const relief=['SUPPLIER_ADJUSTMENT','LEGAL_ADJUSTMENT'].includes(a.cause);
 check(a.basisId===p.returnId&&u.handoverHash===p.handoverHash&&u.deliveredAt===p.deliveredAt&&u.returnedAt===p.returnedAt&&
  u.reservedDays===p.reservedDays&&u.early===p.early&&u.transportCapFen===p.transportCapFen&&
  u.deliveryId===p.deliveryId&&u.returnId===p.returnId&&(relief?u.days===null&&id(u.adjustmentEvidenceId):
   a.cause===(p.early?'CUSTOMER_EARLY':'ORDINARY')&&u.days===p.days&&u.rentFen===p.rentFen&&u.serviceFen===p.serviceFen&&u.adjustmentEvidenceId===null)&&
  (u.transportFen?id(u.transportEvidenceId)&&u.transportEvidenceId!==u.adjustmentEvidenceId:u.transportEvidenceId===null)&&
  [u.rentFen,u.serviceFen,u.transportFen,a.refundFen,a.costFen].every(amount)&&u.transportFen<=p.transportCapFen&&
  a.paidFen===v.amountFen&&a.costFen+a.refundFen===a.paidFen&&u.rentFen+u.serviceFen+u.transportFen===a.costFen&&
  !a.costs.length&&a.disputedFen===0&&a.lines.length===v.lines.length);
 const charges={rent:u.rentFen,service:u.serviceFen,transport:u.transportFen};
 check(a.lines.every((l,i)=>l.key===v.lines[i].key&&l.paidFen===v.lines[i].amountFen&&l.disputedFen===0&&
  l.costFen===charges[l.key]&&amount(l.refundFen)&&l.refundFen+l.costFen===l.paidFen));
}
function detail(a,v){
 verifyUsage(v,a);
 check(!!a.usage===Object.hasOwn(usageCauses,a.cause));
 check(Object.hasOwn(causes,a.cause)&&id(a.basisId)&&/^[a-f0-9]{64}$/.test(a.sourceHash)&&Array.isArray(a.lines)&&
  a.lines.length===v.lines.length&&Array.isArray(a.costs)&&a.paidFen===v.amountFen&&a.disputedFen<=a.costFen&&
  a.costFen+a.refundFen===v.amountFen&&(a.cause==='CUSTOMER'||!a.costs.length)&&v.unapplied===(a.cause==='UNAPPLIED'));
 const rows=a.costs.map(c=>{
  check(Object.hasOwn(types,c.kind)&&id(c.evidenceId)&&v.lines.some(l=>l.key===c.line)&&c.disputedFen<=c.netFen&&
   c.netFen+c.avoidedFen+c.returnedFen===c.incurredFen);
  return {file:c.evidenceId,title:types[c.kind],text:c.detail,actual:money(c.incurredFen),net:money(c.netFen),returned:money(c.returnedFen),
   saved:money(c.avoidedFen),disputed:c.disputedFen?money(c.disputedFen):''};
 });
 const lines=a.lines.map((r,i)=>{
  const orig=v.lines[i],costs=a.costs.filter(c=>c.line===r.key);
  check(r.key===orig.key&&r.paidFen===orig.amountFen&&r.refundFen+r.costFen===r.paidFen&&
   (a.usage||costs.reduce((n,c)=>n+c.netFen,0)===r.costFen)&&costs.reduce((n,c)=>n+c.disputedFen,0)===r.disputedFen);
  return {key:r.key,label:orig.label,cost:money(r.costFen),refund:money(r.refundFen)};
 });
 check(a.lines.reduce((n,r)=>n+r.refundFen,0)===a.refundFen&&a.lines.reduce((n,r)=>n+r.disputedFen,0)===a.disputedFen);
 const u=a.usage;
 const proofs=u?[{file:u.transportEvidenceId,title:'实际运输凭证'},{file:u.adjustmentEvidenceId,title:'调整依据'}].filter(c=>!!c.file):[];
 return {basis:a.basisId,proofs,usage:u?{days:u.days,early:u.early}:null,cause:causes[a.cause],rows,lines,cost:money(a.costFen),disputed:money(a.disputedFen),refund:money(a.refundFen)};
}
function one(v){
 check(id(v?.paymentId)&&id(v.billId)&&id(v.offerId)&&Object.hasOwn(stages,v.stage)&&typeof v.unapplied==='boolean'&&
  typeof v.canRequest==='boolean'&&typeof v.canComment==='boolean'&&(!v.transferStarted||!v.unapplied)&&v.canRequest===(v.stage==='BOOKED'&&!v.unapplied&&!v.transferStarted)&&
  Array.isArray(v.lines)&&v.amountFen>0&&v.lines.reduce((n,l)=>n+l.amountFen,0)===v.amountFen&&
  v.events.length===v.revision&&v.refundedFen+v.pendingFen<=v.authorizedFen&&v.authorizedFen<=v.amountFen&&
  v.obligations.reduce((n,o)=>n+o.amountFen,0)===v.authorizedFen&&v.obligations.reduce((n,o)=>n+o.refundedFen,0)===v.refundedFen);
 verifyActual(v);
 const p=v.performance;
 const performance=p?{deliveryId:p.deliveryId,returnId:p.returnId,deliveredAt:local(p.deliveredAt),returnedAt:local(p.returnedAt),
  reservedDays:p.reservedDays,early:p.early}:null;
 const files=[],events=v.events.map((e,i)=>{
  check(e.revision===i+1&&Object.hasOwn(actions,e.kind)&&!!e.assessment===(e.kind==='ASSESS'));
  const d=e.assessment?detail(e.assessment,v):null;
  if(d?.usage)files.push(...d.proofs.map(r=>r.file));
  else if(d)files.push(d.basis,...d.rows.map(r=>r.file));
  return {revision:e.revision,title:actions[e.kind],at:local(e.at),note:e.note,detail:d};
 });
 const last=events.filter(e=>e.detail).pop();
 const current=v.assessment?detail(v.assessment,v):null;
 check(JSON.stringify(last?.detail||null)===JSON.stringify(current));
 const dates=v.obligations.map((o,i)=>({i,total:money(o.amountFen),paid:money(o.refundedFen),at:local(o.confirmedAt),
  due:o.dueAt?'应退期限 '+local(o.dueAt):'确认后 7 个工作日内退回，待核对工作日历'}));
 const lines=v.lines.map(l=>({label:l.label,key:l.key,total:money(l.amountFen),payer:l.refundPayer,agent:l.refundAgent==='无'?'':l.refundAgent}));
 return {late:lateView(v),paymentId:v.paymentId,billId:v.billId,revision:v.revision,transferStarted:!!v.transferStarted,performance,
  stageText:v.stage==='BOOKED'&&v.transferStarted?(p?'已归还 · 待结算':'换车交接中'):stages[v.stage],amount:money(v.amountFen),lines,files,
  unapplied:v.unapplied,stage:v.stage,paidAt:local(v.paidAt),start:local(v.startsAt),end:local(v.endsAt),
  hasConfirmedRefund:v.authorizedFen>0,authorized:money(v.authorizedFen),refunded:money(v.refundedFen),pending:money(v.pendingFen),approved:v.stage==='APPROVED',
  canRequest:v.canRequest,canComment:v.canComment,events:events.reverse(),dates,detail:current,lastDetail:last?.revision||0};
}
function read(data,scope){
 check(id(scope?.orderId)&&id(scope.designationId)&&scope.orderId===data?.orderId&&scope.designationId===data.designationId&&
  Array.isArray(data.items)&&data.items.length&&new Set(data.items.map(r=>r.paymentId)).size===data.items.length);
 return data.items.map(one);
}
module.exports={read};
