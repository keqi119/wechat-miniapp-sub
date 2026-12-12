const services=require('../services/index');
const {go,confirm}=require('./page');
const {emptyChargeState,readCustomerChargeSections,methods:chargeMethods}=require('./customer-charge-page');
async function readSegmentedOrder(record,id){
 if((record.mainCarSchema||record.orderDetail?.mainCarSchema)!=='LUXURY_MAINCAR_SEGMENTED_V1')return {...emptyChargeState(),luxuryActionError:'',luxuryResponsibilities:[],luxuryResponsibilityError:'',luxuryAccountName:'',luxuryAccountNumber:'',luxuryAccountAccepted:false,luxurySubscription:null,luxuryUsage:null,luxuryFinance:null,luxuryFinanceError:'',luxuryFinancePending:null,luxuryError:'',luxuryPending:null};
 try{const s=await services.refreshLuxurySubscription(id);let finance=null,financeError='';try{finance=await services.refreshLuxuryFinance(id);}catch(e){if(e.statusCode===401||e.code==='SESSION_CHANGED')throw e;financeError=e.message;}let usage=null;try{usage=await services.getLuxuryMonthlyUsage(id);}catch(e){if(e.statusCode!==404)throw e;}
 const responsibilities=[];for(const segment of s.segments.filter(v=>v.responsibilityFinanceAvailable)){try{const v=await services.refreshResponsibility(id,segment.id);responsibilities.push({...v,sequence:segment.sequence,pending:services.responsibilityPending(segment.id)});}catch(e){if(e.statusCode===401||e.code==='SESSION_CHANGED')throw e;responsibilities.push({segmentId:segment.id,sequence:segment.sequence,error:e.message});}}
 return {...await readCustomerChargeSections(id),luxuryActionError:'',luxuryResponsibilities:responsibilities,luxuryResponsibilityError:'',luxuryAccountName:'',luxuryAccountNumber:'',luxuryAccountAccepted:false,luxuryStartDate:'',luxuryRequestedMonths:1,luxuryCancelReason:'',luxuryReturnDate:'',luxuryReturnReason:'',luxurySubscription:s,luxuryUsage:usage,luxuryFinance:finance,luxuryFinanceError:financeError,luxuryFinancePending:services.luxuryFinancePending(id),luxuryError:'',luxuryPending:services.luxurySubscriptionPending(id),luxuryMonthOptions:s.monthly?[]:Array.from({length:Math.min(s.remainingMonths,12)},(_,i)=>i+1)};
 }catch(e){if(e.statusCode===401||e.code==='SESSION_CHANGED')throw e;return {...emptyChargeState(),luxuryActionError:'',luxuryResponsibilities:[],luxuryResponsibilityError:'',luxuryAccountName:'',luxuryAccountNumber:'',luxuryAccountAccepted:false,luxurySubscription:null,luxuryUsage:null,luxuryFinance:null,luxuryFinanceError:'',luxuryFinancePending:null,luxuryPending:services.luxurySubscriptionPending(id),luxuryError:e.statusCode===404?'合同生效后建立年度资格，当前请先核对合同进度。':e.message};}
}
function clearPrivate(page){if(!page._disposed)page.setData({...emptyChargeState(),luxuryActionError:'',busy:false,record:null,order:null,luxuryResponsibilities:[],luxuryResponsibilityError:'',luxuryAccountName:'',luxuryAccountNumber:'',luxuryAccountAccepted:false,luxurySubscription:null,luxuryUsage:null,luxuryFinance:null,luxuryPending:null,luxuryFinancePending:null,luxuryCancelReason:'',luxuryReturnReason:'',luxuryStartDate:'',luxuryReturnDate:'',error:'登录账户已变化，请重新读取本人记录。'});}
const methods={
 ...chargeMethods,
 luxuryAccountInput(e){const key=e.currentTarget.dataset.key;if(!this.data.busy&&['luxuryAccountName','luxuryAccountNumber'].includes(key))this.setData({[key]:e.detail.value});},
 luxuryAccountAccept(e){if(!this.data.busy)this.setData({luxuryAccountAccepted:e.detail.value.includes('accepted')});},
 async luxuryResponsibilityAction(e){
  if(this.data.busy||this._disposed)return;const orderId=this.data.id,segmentId=e.currentTarget.dataset.segment,owner=services.luxurySubscriptionOwner(),view=this.data.luxuryResponsibilities?.find(v=>v.segmentId===segmentId),pending=services.responsibilityPending(segmentId),kind=pending?.kind||e.currentTarget.dataset.kind;
  const same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;
  this.setData({busy:true,luxuryResponsibilityError:''});try{if(pending?.phase==='refresh'){await this.reload();return;}if(!view?.settlement)throw Error('请先核对本段退补来源。');const input={accountName:this.data.luxuryAccountName,accountNumber:this.data.luxuryAccountNumber,accepted:this.data.luxuryAccountAccepted};
   if(!pending&&kind==='confirm'&&!await confirm('确认本段责任与退补',view.settlement.amountRows.map(r=>r.label+'：'+r.value).join('\n')+'\n'+(view.settlement.basis||'')+'\n请先阅读本版证据，确认后按本版核定办理。'))return;
   if(kind==='payout-account'&&pending?.phase!=='readback'&&(!input.accepted||!input.accountName?.trim()||!/^\d{12,30}$/.test(input.accountNumber)))throw Error('请填写本人户名、完整银行卡号并确认用途。');
   if(!same())return;await services.responsibilityCommand(orderId,segmentId,kind,view.settlement,input);if(same())await this.reload();
  }catch(error){if(same())this.setData({luxuryResponsibilityError:error.message,luxuryResponsibilities:this.data.luxuryResponsibilities.map(v=>v.segmentId===segmentId?{...v,pending:services.responsibilityPending(segmentId)}:v)});}finally{if(same())this.setData({busy:false});else clearPrivate(this);}
 },
 async luxuryResponsibilityFile(e){
  if(this.data.busy||this._disposed)return;const orderId=this.data.id,owner=services.luxurySubscriptionOwner(),same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;this.setData({busy:true,luxuryResponsibilityError:''});try{await services.openResponsibilityEvidence(orderId,e.currentTarget.dataset.segment,e.currentTarget.dataset.id);}catch(error){if(same())this.setData({luxuryResponsibilityError:error.message});}finally{if(same())this.setData({busy:false});else clearPrivate(this);}
 },
 async luxuryFinanceAction(e){
  if(this.data.busy||this._disposed)return;const orderId=this.data.id,owner=services.luxurySubscriptionOwner(),pending=services.luxuryFinancePending(orderId),s=this.data.luxuryFinance?.settlements.find(v=>v.id===(pending?.id||e.currentTarget.dataset.id));const same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;
  const respond=pending?pending.action==='respond':s?.kind==='CUSTOMER_BREACH',decision=pending?.body.decision||e.currentTarget.dataset.decision,reason=pending?.body.reason||this.data.luxurySettlementReasons?.[s?.id];
  this.setData({busy:true,luxuryFinanceError:''});try{if(pending?.phase==='refresh'){await this.reload();return;}if(!pending){if(respond){if(!s?.canRespond||!reason?.trim())throw Error('请核对本版结算并填写确认或异议说明。');}else if(!s?.canConfirm)throw Error('本版结算尚不能确认，请刷新。');if(!await confirm(respond&&decision==='OBJECTED'?'提交年度结算异议':'确认本版结算',s.amountRows.map(v=>v.label+'：'+v.value).join('\n')+(respond?'\n严重违约违约金与普通解约补偿、未履行最低承诺不重复收取。\n'+reason:'\n请核对逐项依据，确认后按本版办理冲抵与退补。')))return;}if(!same())return;if(respond)await services.respondLuxurySettlement(orderId,s,decision,reason);else await services.confirmLuxurySettlement(orderId,s);if(same())await this.reload();}catch(e){if(same())this.setData({luxuryFinanceError:e.message,luxuryFinancePending:services.luxuryFinancePending(orderId)});}finally{if(same())this.setData({busy:false});else clearPrivate(this);}
 },
 luxuryDate(e){if(!this.data.busy&&!this.data.luxuryPending)this.setData({luxuryStartDate:e.detail.value});},
 luxuryMonths(e){if(!this.data.luxurySubscription?.monthly&&!this.data.busy&&!this.data.luxuryPending)this.setData({luxuryRequestedMonths:Number(e.detail.value)+1});},
 luxuryReturnDate(e){if(!this.data.busy&&!this.data.luxuryPending)this.setData({luxuryReturnDate:e.detail.value});},
 luxuryReturnReason(e){if(!this.data.busy&&!this.data.luxuryPending)this.setData({luxuryReturnReason:e.detail.value});},
 luxuryReason(e){if(!this.data.busy&&!this.data.luxuryPending)this.setData({luxuryCancelReason:e.detail.value});},
 async luxuryAction(e){
  if(this.data.busy||this._disposed)return;
  const orderId=this.data.id,owner=services.luxurySubscriptionOwner(),s=this.data.luxurySubscription,pending=services.luxurySubscriptionPending(orderId),kind=pending?.kind||e.currentTarget.dataset.kind;
  const same=()=>!this._disposed&&this.data.id===orderId&&services.luxurySubscriptionOwner()===owner;
  this.setData({busy:true,luxuryActionError:''});
  try{
   if(pending?.phase==='refresh'){await this.reload();return;}
   let segmentId=pending?.segmentId,input=pending?.body;
   if(!pending){
    if(!s||s.orderId!==orderId||this.data.luxuryError)throw Error('请先核对本单的订阅资料。');
    if(kind==='create'){
     if(!s.canRequestSegment)throw Error('当前不能预约新的用车段。');
     const requestedStartDate=this.data.luxuryStartDate;
     if(!requestedStartDate)throw Error('请选择期望开始日期。');
     input={revision:s.revision,requestedStartDate};
     if(s.monthly){
      const m=s.monthly;
      if(!m.canResume)throw Error('请先核对可用时长和暂停状态。');
      const payment=m.requiredText?'第 '+s.monthlyPayment.requiredSequence+' 期应预付 '+m.requiredText+'，以本单账单为准。':'已预付可用 '+m.prepaidText+'，优先使用已付时长。';
      if(!await confirm(m.status==='NOT_STARTED'?'预约首次用车':'申请恢复用车','期望 '+requestedStartDate+' 开始，剩余 '+m.remainingText+'。'+payment+'平台确认车源后预约成立，实际交车后计时。'))return;
     }else{
      const months=this.data.luxuryRequestedMonths||1;
      if(months>s.remainingMonths)throw Error('所选月数超过剩余可预约时长。');
      input.months=months;
      if(!await confirm('申请本次用车','期望 '+requestedStartDate+' 开始，使用 '+months+' 个月。确认有车后预约成立，本段费用付清后办理交接。'))return;
     }
    }else if(kind==='request-return'){
     segmentId=e.currentTarget.dataset.id;
     const segment=s.segments.find(v=>v.id===segmentId);
     if(!segment?.canRequestReturn)throw Error('当前不能预约归还。');
     input={revision:segment.revision,requestedReturnDate:this.data.luxuryReturnDate,reason:this.data.luxuryReturnReason||''};
     if(!input.requestedReturnDate||!input.reason.trim())throw Error('请填写期望归还日期与说明。');
     const note=s.monthly?'期望 '+input.requestedReturnDate+' 归还。平台同意并实际收车后暂停计时，剩余时长可在有效期内继续使用，保证金暂不退还。':'本次只提交归还意向。实际收车须完成交接，本段未足月仍按已确认整月规则处理，年度资格继续保留。';
     if(!await confirm('预约暂停归还',note))return;
    }else{
     segmentId=e.currentTarget.dataset.id;
     const segment=s.segments.find(v=>v.id===segmentId);
     if(!segment?.canCancel)throw Error('当前不能取消该预约。');
     input={revision:segment.revision,reason:this.data.luxuryCancelReason||''};
     if(!input.reason.trim())throw Error('请填写取消原因。');
     if(!await confirm('取消本次预约','确认前不收费；确认后须核实有凭据的实际不可避免成本，取消单次预约不免除最低付费承诺。'))return;
    }
   }
   if(!same())return;
   if(kind==='create')await services.requestLuxurySegment(orderId,input);else if(kind==='request-return')await services.requestLuxuryReturn(orderId,segmentId,input);else await services.cancelLuxurySegment(orderId,segmentId,input);
   if(same()){this.setData({luxuryStartDate:'',luxuryRequestedMonths:1,luxuryCancelReason:'',luxuryReturnDate:'',luxuryReturnReason:'',luxuryPending:null});await this.reload();}
  }catch(error){if(same())this.setData({luxuryActionError:error.message,luxuryPending:services.luxurySubscriptionPending(orderId)});}
  finally{if(same())this.setData({busy:false});else clearPrivate(this);}
 },
 luxuryRecord(e){const type=e.currentTarget.dataset.type,id=e.currentTarget.dataset.id,s=this.data.luxurySubscription;if(!s)return;const allowed=type==='bills'?s.segments.some(v=>v.bills.some(b=>b.id===id))||this.data.luxuryUsage?.periods.some(p=>p.billId===id)||this.data.luxuryCharges?.items.some(v=>v.billId===id)||this.data.luxuryFinance?.settlements.some(v=>v.chargeBillId===id||v.lineItems?.some(l=>l.billId===id)):type==='handovers'&&s.segments.some(v=>v.deliveryHandoverId===id||v.returnHandoverId===id)||type==='handovers'&&this.data.luxuryRecoveries?.items.some(v=>v.handoverId===id);if(allowed)go(type==='handovers'?'/pages/handover/index?id='+encodeURIComponent(id):'/pages/record/index?type=bills&id='+encodeURIComponent(id));}
};
module.exports={readSegmentedOrder,methods};
