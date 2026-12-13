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
 const subtotalFen=r.serviceFeeFen+r.designatedFeeFen;
 const [brand,...name]=r.model.trim().split(/\s+/);
 const image=featureFor([{brand,name:name.join(' '),modelYear:r.year}])?.cover||'';
 return {orderId,designationId,offerId,fingerprint:r.fingerprint,model:r.model,year:r.year,image,plate:r.plate,vin:r.vin,
  scope:r.scope,condition:r.condition,policies:policyRows(r.policies),remainingMs:expiry-now,
  from:r.outboundLocation,to:r.returnLocation,receiptText:r.receiptAt?local(r.receiptAt):'',
  ...fees({...r,locked:true,subtotalFen},true),...costs(r,subtotalFen)};
}
module.exports={readReview,local};
