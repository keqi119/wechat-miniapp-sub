const services=require('../services/index');
const {confirm}=require('./page');
function emptyChargeState(){return{luxuryCharges:null,luxuryRecoveries:null,luxuryChargesError:'',luxuryRecoveriesError:'',luxuryChargeActionError:'',luxuryChargePending:null,luxuryChargeReasons:{},luxurySettlementReasons:{},luxuryChargesOpen:false};}
async function readCustomerChargeSections(orderId){
 const result=emptyChargeState(),read=await Promise.allSettled([services.refreshLuxuryCustomerCharges(orderId),services.getLuxuryRecoveries(orderId)]);
 for(let i=0;i<read.length;i++){const r=read[i],key=i===0?'luxuryCharges':'luxuryRecoveries';if(r.status==='fulfilled')result[key]=r.value;else{if(r.reason.statusCode===401||r.reason.code==='SESSION_CHANGED')throw r.reason;if(r.reason.code!=='CUSTOMER_CLAIM_CONTRACT_REQUIRED')result[key+'Error']=r.reason.message;}}
 result.luxuryChargePending=services.luxuryChargePending(orderId);return result;
}
function clear(page){if(!page._disposed)page.setData({...emptyChargeState(),busy:false,record:null,order:null,luxurySubscription:null,luxuryFinance:null,luxuryUsage:null,luxuryResponsibilities:[],luxuryResponsibilityError:'',luxuryFinanceError:'',luxuryActionError:'',luxuryError:'',luxuryCancelReason:'',luxuryReturnReason:'',luxuryReturnDate:'',luxuryStartDate:'',luxuryAccountName:'',luxuryAccountNumber:'',luxuryAccountAccepted:false,luxuryPending:null,luxuryFinancePending:null,error:'登录账户已变化，请重新读取本人订单。'});}
const methods={
 luxuryChargesToggle(){if(!this.data.busy)this.setData({luxuryChargesOpen:!this.data.luxuryChargesOpen});},
 luxuryChargeReason(e){const id=e.currentTarget.dataset.id;if(!this.data.busy&&!this.data.luxuryChargePending&&this.data.luxuryCharges?.items.some(v=>v.id===id&&v.canRespond))this.setData({luxuryChargeReasons:{...this.data.luxuryChargeReasons,[id]:e.detail.value}});},
 luxurySettlementReason(e){const id=e.currentTarget.dataset.id;if(!this.data.busy&&!this.data.luxuryFinancePending&&this.data.luxuryFinance?.settlements.some(v=>v.id===id&&v.canRespond))this.setData({luxurySettlementReasons:{...this.data.luxurySettlementReasons,[id]:e.detail.value}});},
 async luxuryChargeAction(e){
  if(this.data.busy||this._disposed)return;const orderId=this.data.id,owner=services.luxurySubscriptionOwner(),pending=services.luxuryChargePending(orderId),row=this.data.luxuryCharges?.items.find(r=>r.id===(pending?.id||e.currentTarget.dataset.id)),decision=pending?.body.decision||e.currentTarget.dataset.decision,reason=pending?.body.reason||this.data.luxuryChargeReasons?.[row?.id];
  const same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;this.setData({busy:true,luxuryChargeActionError:''});
  try{if(pending?.phase==='refresh'){await this.reload();return;}if(!pending){if(row?.kind!=='SERIOUS_BREACH'||!row.canRespond||!reason?.trim())throw Error('请先核对本版费用与依据，并填写确认或异议说明。');if(!await confirm(decision==='OBJECTED'?'提交费用异议':'确认本版严重违约费用',row.title+'：'+row.amountText+'\n'+row.formulaText+'\n'+reason))return;}if(!same())return;await services.respondLuxuryCharge(orderId,row,decision,reason);if(same())await this.reload();}
  catch(error){if(same())this.setData({luxuryChargeActionError:error.message,luxuryChargePending:services.luxuryChargePending(orderId)});}finally{if(same())this.setData({busy:false});else clear(this);}
 },
 async luxuryChargeFile(e){
  if(this.data.busy||this._disposed)return;const orderId=this.data.id,owner=services.luxurySubscriptionOwner(),same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;this.setData({busy:true,luxuryChargeActionError:''});
  try{await services.openLuxuryChargeEvidence(orderId,e.currentTarget.dataset.claim,e.currentTarget.dataset.id);}catch(error){if(same())this.setData({luxuryChargeActionError:error.message});}finally{if(same())this.setData({busy:false});else clear(this);}
 }
};
module.exports={emptyChargeState,readCustomerChargeSections,methods};
