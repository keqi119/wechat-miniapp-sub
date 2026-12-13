const {local,line,id,fees,costs}=require('../request/model');
const {policyRows}=require('../../services/blind-box-disclosure');
const {featureFor}=require('../../services/vehicle-presentation');
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function check(ok){if(!ok)throw Error('预留或签前资料已变化，请重新读取。');}
function readReview(r,ids){
 const {orderId,designationId,offerId}=ids;
 check([orderId,designationId,offerId].every(id)&&r?.orderId===orderId&&r.designationId===designationId&&r.offerId===offerId&&
  [r.model,r.vin,r.plate,r.scope,r.condition].every(s=>typeof s==='string'&&s.trim())&&Number.isInteger(r.year)&&r.year>1900&&r.year<=2100&&
  line(r.outboundLocation,160)&&line(r.returnLocation,160)&&hash(r.fingerprint)&&hash(r.offerHash)&&
  Number.isSafeInteger(r.offerRevision)&&r.offerRevision>=0);
 const expiry=Date.parse(r.expiresAt),now=Date.parse(r.checkedAt),shown=Date.parse(r.presentedAt);
 check(shown<=now&&now<expiry&&expiry<=Date.parse(r.startsAt)&&
  (r.receiptAt===null||Date.parse(r.receiptAt)>=shown&&Date.parse(r.receiptAt)<=now));
 const window=r.returnWindow;
 if(window!==undefined)check(window&&window.code==='B05'&&
  ['PACKAGE_REDRAW','ORIGINAL_MODEL'].includes(r.returnKind)&&window.startsAt===r.endsAt&&
  Date.parse(window.endsAt)>Date.parse(window.startsAt)&&Date.parse(window.endsAt)-Date.parse(window.startsAt)<=720*3600000);
 const subtotalFen=r.serviceFeeFen+r.designatedFeeFen;
 const [brand,...name]=r.model.trim().split(/\s+/);
 const image=featureFor([{brand,name:name.join(' '),modelYear:r.year}])?.cover||'';
 return {orderId,designationId,offerId,returnThrough:window?local(window.endsAt):'',fingerprint:r.fingerprint,model:r.model,year:r.year,image,plate:r.plate,vin:r.vin,
  receiptAt:r.receiptAt,offerRevision:r.offerRevision,endsAt:r.endsAt,charges:{rent:r.designatedFeeFen,service:r.serviceFeeFen,transport:r.transportFen},
  scope:r.scope,condition:r.condition,policies:policyRows(r.policies),remainingMs:expiry-now,
  from:r.outboundLocation,to:r.returnLocation,receiptText:r.receiptAt?local(r.receiptAt):'',
  ...fees({...r,locked:true,subtotalFen},true),...costs(r,subtotalFen)};
}
const statuses={PENDING:'待生成',PREPARED:'待发起',SIGNING:'签署中',SIGNED:'待归档',FILING:'存证中',ARCHIVING:'归档中',ARCHIVED:'已归档',
 WITHDRAWN:'已撤回',DECLINED:'已拒签',EXPIRED:'已过期',RETIRED:'已停止'};
function readSigning(row,v){
 check(v.receiptText&&row?.receiptAt===v.receiptAt&&row.orderId===v.orderId&&row.designationId===v.designationId&&
  row.offerId===v.offerId&&row.offerRevision===v.offerRevision&&row.fingerprint===v.fingerprint);
 const roles=v.cross?['OWNER','ACTUAL_OWNER','PLATFORM']:['OWNER','PLATFORM'];
 check(Array.isArray(row.parties)&&row.parties.length===roles.length&&roles.every(role=>row.parties.some(p=>p.role===role&&line(p.name,250))));
 const name=role=>row.parties.find(p=>p.role===role).name;
 check(name(v.cross?'ACTUAL_OWNER':'OWNER')===v.lessor);
 const s=row.signing;
 if(s===null)return null;
 const kinds=v.cross?['BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR']:['BLIND_BOX_DESIGNATED'];
 if(v.returnThrough)kinds.push('BLIND_BOX_DESIGNATED_RETURN');
 check(id(s.id)&&s.revision===v.offerRevision&&typeof s.canPay==='boolean'&&line(s.channel,250)&&
  Array.isArray(s.documents)&&s.documents.length===kinds.length);
 const tasks=new Set();
 const documents=kinds.map(kind=>{
  const d=s.documents.find(x=>x.kind===kind),cross=kind==='BLIND_BOX_DESIGNATED_LESSOR',back=kind==='BLIND_BOX_DESIGNATED_RETURN';
  check(d&&d.code===(back?'B05':cross?'B03':'B04')&&Object.hasOwn(statuses,d.status)&&Number.isSafeInteger(d.revision)&&d.revision>=0&&
   (d.status==='PENDING'?d.id===null:id(d.id)&&!tasks.has(d.id)));
  if(d.id)tasks.add(d.id);
  return {id:d.id,code:d.code,title:back?'返程与恢复保障':cross?'跨出租方确认单':'指定换用确认单',status:statuses[d.status],
   action:d.status==='ARCHIVED'?'查看归档':d.status==='SIGNING'?'查看签署进度':'查看文件'};
 });
 const keys=v.charges.transport?['rent','service','transport']:['rent','service'];
 check(s.ready===s.documents.every(d=>d.status==='ARCHIVED')&&Array.isArray(s.lines)&&s.lines.length===keys.length);
 let agency=false;
 const lines=keys.map(key=>{
  const r=s.lines.find(x=>x.key===key);
  check(r&&line(r.label,64)&&r.amountFen===v.charges[key]&&
   [r.creditor,r.issuer,r.refundPayer].every(text=>row.parties.some(p=>p.name===text))&&
   [r.collectionAgent,r.refundAgent].every(text=>text==='无'||text===name('PLATFORM'))&&
   (r.creditor!==r.collectionAgent||r.collectionAgent==='无')&&(r.refundPayer!==r.refundAgent||r.refundAgent==='无'));
  if(r.collectionAgent!=='无'||r.refundAgent!=='无')agency=true;
  const amount=(r.amountFen/100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g,',');
  return {key,label:r.label,amount,creditor:r.creditor,issuer:r.issuer,refundPayer:r.refundPayer,
   collect:r.collectionAgent==='无'?'':r.collectionAgent,refund:r.refundAgent==='无'?'':r.refundAgent};
 });
 check(agency?Date.parse(s.authorizationEndsAt)>Date.parse(v.endsAt):s.authorizationEndsAt===null);
 const stopped=s.documents.some(d=>['WITHDRAWN','DECLINED','EXPIRED','RETIRED'].includes(d.status));
 const groups=[];
 for(const l of lines){
  const match=groups.find(g=>['creditor','issuer','refundPayer','collect','refund'].every(key=>g[key]===l[key]));
  if(match)match.label+='、'+l.label;
  else groups.push({...l});
 }
 if(s.canPay){
  check(s.ready&&!s.paymentMessage&&['微信支付','微信小程序支付','微信小程序微信支付'].includes(s.channel.trim())&&
   lines.every(l=>(l.collect||l.creditor)===name('PLATFORM')&&(l.refund||l.refundPayer)===name('PLATFORM')));
 }
 check(!s.paymentMessage||line(s.paymentMessage,240));
 const a=s.lateAuthority;
 if(a)check(a.creditor===v.lessor&&a.agent===name('PLATFORM')&&Number.isInteger(a.limitFen)&&a.limitFen>0&&
  a.limitFen<=2147483647&&Date.parse(a.endsAt)>Date.parse(v.endsAt));
 const late=a?{creditor:a.creditor,agent:a.agent,limit:(a.limitFen/100).toFixed(2),until:local(a.endsAt)}:null;
 const archived=code=>s.documents.some(d=>d.code===code&&d.status==='ARCHIVED');
 return {id:s.id,late,crossArchived:archived('B03'),returnArchived:archived('B05'),canPay:s.canPay,documents,lines,groups,channel:s.channel,ready:s.ready,expiry:agency?local(s.authorizationEndsAt):'',
  hint:stopped?'本次签署已停止，请联系平台核对。':s.canPay?'文件已归档。请在预留到期前完成预付，到账并核对车源后确认预约。':s.ready?(s.paymentMessage||'所需文件已归档，付款及预约确认另行办理。'):'请逐份核对原文。轮到您签署时，可进入文件办理。'};
}
function readCheckout(row,v,s){
 check(s?.ready&&s.canPay&&row?.orderId===v.orderId&&row.designationId===v.designationId&&row.offerId===v.offerId&&
  row.signingId===s.id&&row.fingerprint===v.fingerprint&&row.expiresAt===v.expiresAt&&id(row.billId)&&
  row.amountFen===v.charges.rent+v.charges.service+v.charges.transport&&['AWAITING_PAYMENT','CONFIRMED'].includes(row.status));
 return row.billId;
}
module.exports={readReview,local,readSigning,readCheckout};
