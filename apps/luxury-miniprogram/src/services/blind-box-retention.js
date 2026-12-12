const {sceneTransport}=require('./maincar');
const {shanghai}=require('./blind-box-requests');
const labels={OFFERED:'待核对报价',AWAITING_SIGNATURE:'待三方签署',EFFECTIVE:'留用已生效',REVIEW:'需人工复核',CANCELLED:'已取消'};
function check(value){if(!value)throw Error('留用资料已变化，请刷新本单。');}
function retentionRow(row,orderId){
 check(row&&row.orderId===orderId&&row.id&&Object.hasOwn(labels,row.status)&&Number.isInteger(row.revision)&&
   /^[a-f0-9]{64}$/.test(row.sourceHash)&&row.vin&&row.ownerName&&Number.isSafeInteger(row.estimatedFen)&&row.estimatedFen>=0&&
   Number.isSafeInteger(row.monthlyFen)&&row.monthlyFen>0&&Date.parse(row.endsAt)>Date.parse(row.startsAt));
 return {...row,label:labels[row.status],estimate:(row.estimatedFen/100).toFixed(2),monthly:(row.monthlyFen/100).toFixed(2),
   startsText:shanghai(Date.parse(row.startsAt)),endsText:shanghai(Date.parse(row.endsAt))};
}
function retentionConfirmation(row){
 check(row.status==='OFFERED'&&row.id&&/^[a-f0-9]{64}$/.test(row.sourceHash));
 return {revision:row.revision,sourceHash:row.sourceHash,idempotencyKey:'b04-confirm-'+row.sourceHash};
}
function createBlindBoxRetentionApi(config,request,platform){
 const {call,owner,assertOwner}=sceneTransport(config,request,platform,':blind-box-allocations');
 const path=id=>'/customer/luxury/blind-box/orders/'+encodeURIComponent(id)+'/retentions';
 return {
  async getRetentionOffers(id){
   const stamp=owner(),result=await call('GET',path(id));assertOwner(stamp);check(Array.isArray(result.items));
   return result.items.map(r=>retentionRow(r,id));
  },
  async confirmRetention(row){
   const stamp=owner(),body=retentionConfirmation(row),result=await call('POST',path(row.orderId)+'/'+encodeURIComponent(row.id)+'/confirm',body);
   assertOwner(stamp);check(result.id===row.id&&result.status==='AWAITING_SIGNATURE');return result;
  },
 };
}
module.exports={retentionRow,retentionConfirmation,createBlindBoxRetentionApi};
