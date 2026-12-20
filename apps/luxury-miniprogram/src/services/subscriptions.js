const {sceneTransport}=require('./maincar');
const base='/customer/luxury/subscriptions';
const text=v=>typeof v==='string'&&!!v.trim(),count=v=>Number.isSafeInteger(v)&&v>=0;
function check(v,message='订阅资料与本单不一致，请重新读取。'){if(!v)throw Object.assign(Error(message),{code:'SUBSCRIPTION_SOURCE'});}
const money=v=>{check(count(v));return '¥'+(v/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});};
const day=v=>!v?'待确认':/^\d{4}-\d\d-\d\d$/.test(String(v))?String(v):Number.isFinite(Date.parse(v))?new Date(Date.parse(v)+8*3600000).toISOString().slice(0,10):'待确认';
const statuses={ACTIVE:'本段用车中',PAUSED:'已暂停，年度资格保留',FULFILLED:'最低时长已履行',EXPIRED:'年度资格已到期',TERMINATED:'订阅已解除',REQUESTED:'待运营确认',CONFIRMED:'已确认，待付款交车',CANCEL_REQUESTED:'取消待核实实际成本',CANCELLED:'已取消',RETURNED:'本段已归还'};
const monthlyPolicy='MAINCAR_30D_PREPAID_V1',monthMs=30*86400000;
const monthlyLabels={NOT_STARTED:'待首次交车',ACTIVE:'用车中',PAUSED:'已暂停',RETURN_REVIEW:'还车与暂停待核对',EXPIRED:'已到期',EXHAUSTED:'可用时长已用完'};
function beijingTime(v){
 check(Number.isFinite(Date.parse(v)));
 return new Date(Date.parse(v)+8*3600000).toISOString().slice(0,16).replace('T',' ');
}
function duration(ms){
 if(!ms)return '0 分钟';
 const minutes=Math.floor(ms/60000),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60);
 return [days&&days+' 天',hours&&hours+' 小时',minutes%60&&minutes%60+' 分钟'].filter(Boolean).join(' ')||'不足 1 分钟';
}
// The server's millisecond balance survives partial months and multiple pauses.
function monthlyBalance(s){
 const use=s.monthlyUse,pay=s.monthlyPayment,total=s.availableMonths*monthMs;
 check([3,6,12].includes(s.availableMonths)&&s.minimumPaidMonths===3&&use&&pay&&Object.prototype.hasOwnProperty.call(monthlyLabels,use.status));
 check(['usedMs','remainingMs','expiredMs','currentMonthRemainingMs','startedMonths'].every(k=>count(use[k]))&&
  use.usedMs+use.remainingMs+use.expiredMs===total&&use.startedMonths<=s.availableMonths&&
  use.currentMonthRemainingMs<=Math.min(monthMs,use.remainingMs));
 const waiting=use.status==='NOT_STARTED';
 check(waiting?use.startedAt===null&&use.validUntil===null&&s.validUntil===null&&use.remainingMs===total:
  Date.parse(use.startedAt)>=Date.parse(s.contractEffectiveAt)&&Date.parse(use.validUntil)===Date.parse(s.validUntil)&&Date.parse(s.validUntil)>Date.parse(use.startedAt));
 check(count(pay.prepaidRemainingMs)&&pay.prepaidRemainingMs<=use.remainingMs&&count(pay.requiredAmount)&&pay.requiredAmount<=s.monthlyFeeAmount&&
  (pay.requiredSequence===null?pay.requiredAmount===0:count(pay.requiredSequence)&&pay.requiredSequence>=1&&pay.requiredSequence<=s.availableMonths));
 const closed=['EXPIRED','TERMINATED'].includes(s.status);
 return {status:use.status,statusText:closed?statuses[s.status]:monthlyLabels[use.status],
  canResume:!closed&&['PAUSED','FULFILLED'].includes(s.status)&&['NOT_STARTED','PAUSED'].includes(use.status)&&use.remainingMs>0,
  startText:waiting?'':beijingTime(use.startedAt),untilText:waiting?'首次交车起 12 个月':beijingTime(use.validUntil),
  totalDays:s.availableMonths*30,usedText:duration(use.usedMs),remainingText:duration(use.remainingMs),
  currentText:duration(use.currentMonthRemainingMs),expiredText:use.expiredMs?duration(use.expiredMs):'',
  prepaidText:duration(pay.prepaidRemainingMs),dueText:!closed&&pay.nextDueAt!==null?beijingTime(pay.nextDueAt):'',
  requiredText:!closed&&pay.requiredSequence!==null?money(pay.requiredAmount):''};
}
function subscriptionView(s,orderId,customerId){
 check(s&&text(s.id)&&text(s.orderId)&&(!orderId||s.orderId===orderId)&&(!s.customerId||s.customerId===customerId)&&count(s.revision)&&['ACTIVE','PAUSED','FULFILLED','EXPIRED','TERMINATED'].includes(s.status)&&Number.isFinite(Date.parse(s.contractEffectiveAt)));
 check(['monthlyFeeAmount','minimumPaidMonths','availableMonths','depositRequiredAmount','paidMonths','minimumUnpaidMonths','monthlyAllowanceKm','excessMileagePriceAmount'].every(k=>count(s[k]))&&Array.isArray(s.segments)&&Array.isArray(s.blockers)&&typeof s.canRequestSegment==='boolean');
 const monthly=s.billingPolicy===monthlyPolicy?monthlyBalance(s):null;
 if(!monthly)check(s.billingPolicy==null&&!s.monthlyUse&&!s.monthlyPayment&&count(s.usedMonths)&&count(s.remainingMonths)&&Date.parse(s.validUntil)>Date.parse(s.contractEffectiveAt));
 const segments=s.segments.map(v=>{check(text(v?.id)&&count(v.revision)&&count(v.sequence)&&['REQUESTED','CONFIRMED','ACTIVE','RETURNED','CANCELLED','CANCEL_REQUESTED'].includes(v.status)&&(!v.orderId||v.orderId===s.orderId)&&count(v.months)&&v.months>0&&Array.isArray(v.bills)&&typeof v.fundingReady==='boolean');return {...v,statusText:statuses[v.status],requestedReturnText:v.requestedReturnDate?day(v.requestedReturnDate):'',canRequestReturn:v.availableActions?.includes('REQUEST_RETURN')===true,requestedStartText:day(v.requestedStartDate),startText:day(v.startDate),endText:day(v.endDate),bills:v.bills.map(b=>{check(text(b.id)&&count(b.amount));return {...b,amountText:money(b.amount)};})};});
 const current=s.currentSegment?segments.find(v=>v.id===s.currentSegment.id&&v.revision===s.currentSegment.revision):null;check(!s.currentSegment||current);
 if(monthly)for(const segment of segments){
  segment.deliveredText=segment.actualDeliveryAt?beijingTime(segment.actualDeliveryAt):'';
  segment.returnedText=segment.actualReturnAt?beijingTime(segment.actualReturnAt):'';
  if(segment.status==='CONFIRMED')segment.statusText=segment.fundingReady?'已确认，待交车':'已确认，待核对款项';
  segment.pauseText=segment.status!=='ACTIVE'?'':segment.pauseApprovedAt?'平台已同意，实际收车后暂停计时':segment.requestedReturnText?'暂停申请待平台确认，当前仍在计时':'';
 }
 return {...s,segments,currentSegment:current,monthly,canRequestSegment:s.canRequestSegment&&(!monthly||monthly.canResume),
  statusText:monthly?monthly.statusText:statuses[s.status],effectiveText:day(s.contractEffectiveAt),validUntilText:monthly?monthly.untilText:day(s.validUntil),
  monthlyFeeText:money(s.monthlyFeeAmount),depositText:money(s.depositRequiredAmount),excessText:money(s.excessMileagePriceAmount)};
}
function monthlyView(s,orderId){check(s?.orderId===orderId&&s.policyVersion==='LUXURY_MAINCAR_MONTHLY_V1'&&s.settlementScope==='MONTH'&&count(s.monthlyAllowanceKm)&&count(s.excessPriceAmount)&&Array.isArray(s.periods));return {...s,excessText:money(s.excessPriceAmount),periods:s.periods.map(p=>{check(text(p?.id)&&(!p.orderId||p.orderId===orderId)&&count(p.sequence));return {...p,periodText:day(p.startDate)+' 至 '+day(p.effectiveEndDate||p.endDate),allowanceText:count(p.allowanceKm)?p.allowanceKm:count(p.baseAllowanceKm)?p.baseAllowanceKm:'待核验',usedText:count(p.usedKm)?p.usedKm:'待核验',excessText:count(p.excessAmount)?money(p.excessAmount):'待结算',statusText:({OPEN:'本月进行中',AWAITING_READING:'待读数',REVIEW_PENDING:'待审核',READY:'待结算',SETTLED:'已结算',CANCELLED:'已取消'})[p.status]||p.status,segments:(p.segments||[]).map(v=>({...v,usedText:count(v.startReadingKm)&&count(v.endReadingKm)?v.endReadingKm-v.startReadingKm:'待核验'}))};})};}
function matchesStart(subscription,segment,body){
 if(segment.requestedStartText!==body.requestedStartDate||subscription.revision<=body.revision)return false;
 return body.months===undefined?subscription.billingPolicy===monthlyPolicy:!subscription.monthly&&segment.months===body.months;
}
function createSubscriptionApi(config,request,platform){
 const t=sceneTransport(config,request,platform,':subscriptions'),uri=v=>{check(text(v));return encodeURIComponent(v);},path=id=>base+'/'+uri(id);
 async function getLuxurySubscription(id){const stamp=t.owner(),s=subscriptionView(await t.call('GET',path(id)),id,t.customerId());t.assertOwner(stamp);return s;}
 async function getLuxurySubscriptions(){const stamp=t.owner(),r=await t.call('GET',base);t.assertOwner(stamp);check(Array.isArray(r?.items));const items=r.items.map(v=>subscriptionView(v,null,t.customerId()));check(new Set(items.map(s=>s.orderId)).size===items.length);return items;}
 async function command(orderId,kind,id,input){
  const stamp=t.owner();if(!stamp)throw Object.assign(Error('请先登录。'),{code:'AUTH_REQUIRED'});
  const key=orderId,lease=stamp+':'+key;check(!t.running.has(lease),'请求处理中，请稍候。');
  let c=t.journal().commands[key];if(c?.phase==='refresh')throw Error('来源已变化，请重新读取后核对。');
  if(!c){
   check(count(input.revision));
   let body={revision:input.revision};
   if(kind==='create'){
    check(/^\d{4}-\d\d-\d\d$/.test(input.requestedStartDate)&&Number.isFinite(Date.parse(input.requestedStartDate))&&new Date(input.requestedStartDate).toISOString().slice(0,10)===input.requestedStartDate,'请选择有效的开始日期。');
    body.requestedStartDate=input.requestedStartDate;
    if(input.months!==undefined){
     check(count(input.months)&&input.months>0&&input.months<=12,'请选择有效的本次整数月数。');
     body.months=input.months;
    }
   }else{
    check(text(id)&&text(input.reason)&&input.reason.trim().length<=1000,'请填写办理原因。');
    body.reason=input.reason.trim();
    if(kind==='request-return'){
     check(/^\d{4}-\d\d-\d\d$/.test(input.requestedReturnDate)&&Number.isFinite(Date.parse(input.requestedReturnDate))&&new Date(input.requestedReturnDate).toISOString().slice(0,10)===input.requestedReturnDate,'请选择有效的期望归还日期。');
     body.requestedReturnDate=input.requestedReturnDate;
    }
   }
   c={phase:'unknown',kind,orderId,segmentId:id||null,path:path(orderId)+'/segments'+(kind==='create'?'':'/'+uri(id)+'/'+kind),body:{...body,idempotencyKey:'segment-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};t.save(key,c);
  }
  t.running.add(lease);
  try{
   if(c.phase==='unknown'){
    let raw;try{raw=await t.call('POST',c.path,c.body);}catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode))t.save(key,{...c,phase:'refresh'});throw e;}
    t.assertOwner(stamp);const s=subscriptionView(raw,c.orderId,t.customerId()),matches=s.segments.filter(v=>c.kind==='create'?matchesStart(s,v,c.body)&&v.status==='REQUESTED':v.id===c.segmentId&&v.revision>c.body.revision&&(c.kind==='request-return'?day(v.requestedReturnDate)===c.body.requestedReturnDate&&v.returnRequestReason===c.body.reason:['CANCELLED','CANCEL_REQUESTED'].includes(v.status)));check(matches.length===1,'办理回执尚未核实，请保留原请求并联系平台。');
    c={...c,phase:'readback',resultId:matches[0].id,minRevision:s.revision,segmentRevision:matches[0].revision};t.save(key,c);
   }
   const result=await getLuxurySubscription(c.orderId);t.assertOwner(stamp);check(result.revision>=c.minRevision&&result.segments.some(v=>v.id===c.resultId&&v.revision>=c.segmentRevision&&(c.kind==='create'?matchesStart(result,v,c.body):c.kind==='request-return'?day(v.requestedReturnDate)===c.body.requestedReturnDate&&v.returnRequestReason===c.body.reason:['CANCELLED','CANCEL_REQUESTED'].includes(v.status))));t.save(key,null);return result;
  }finally{t.running.delete(lease);}
 }
 async function getLuxurySubscriptionFinance(id){return subscriptionFinanceView(await t.call('GET',path(id)+'/finance'),id);}
 async function submitLuxurySettlement(orderId,settlement,response){
  const stamp=t.owner();if(!stamp)throw Object.assign(Error('请先登录。'),{code:'AUTH_REQUIRED'});const key='finance:'+orderId,lease=stamp+':'+key;check(!t.running.has(lease),'请求处理中。');let c=t.journal().commands[key];if(c?.phase==='refresh')throw Error('结算来源已变化，请重新核对。');
  if(!c){check(settlement?.orderId===orderId&&text(settlement.id)&&count(settlement.revision)&&/^[a-f0-9]{64}$/.test(settlement.sourceHash));
   if(response)check(settlement.kind==='CUSTOMER_BREACH'&&settlement.canRespond===true&&['ACCEPTED','OBJECTED'].includes(response.decision)&&text(response.reason)&&response.reason.trim().length<=2000,'请核对本版严重违约结算并填写意见。');else check(settlement.kind!=='CUSTOMER_BREACH'&&settlement.canConfirm);
   c={phase:'unknown',orderId,id:settlement.id,action:response?'respond':'confirm',body:{revision:settlement.revision,sourceHash:settlement.sourceHash,...(response?{decision:response.decision,reason:response.reason.trim()}:{}),idempotencyKey:'settlement-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};t.save(key,c);}
  check(c.orderId===orderId);const matches=s=>s?.orderId===orderId&&s.id===c.id&&s.sourceHash===c.body.sourceHash&&s.revision>c.body.revision&&(c.action!=='respond'||s.kind==='CUSTOMER_BREACH'&&s.customerDecision===c.body.decision&&s.customerReason===c.body.reason);
  t.running.add(lease);try{if(c.phase==='unknown'){let receipt;try{receipt=await t.call('POST',path(orderId)+'/settlements/'+uri(c.id)+'/'+(c.action||'confirm'),c.body);}catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode))t.save(key,{...c,phase:'refresh'});throw e;}t.assertOwner(stamp);const row=receipt?.settlements?subscriptionFinanceView(receipt,orderId).settlements.find(s=>s.id===c.id):receipt;check(matches(row));c={...c,phase:'readback',minRevision:row.revision};t.save(key,c);}const result=await getLuxurySubscriptionFinance(orderId);t.assertOwner(stamp);check(result.settlements.some(s=>matches(s)&&s.revision>=c.minRevision&&(c.action==='respond'||!s.canConfirm)));t.save(key,null);return result;}finally{t.running.delete(lease);}
 }
 const earlyPath=(orderId,bookingId)=>path(orderId)+'/scenes/'+uri(bookingId)+'/early-return-finance';
 async function getLuxuryEarlyFinance(orderId,bookingId){return earlyFinanceView(await t.call('GET',earlyPath(orderId,bookingId)),orderId,bookingId);}
 async function openLuxuryEarlyEvidence(orderId,bookingId,fileId){
  const stamp=t.owner(),view=await getLuxuryEarlyFinance(orderId,bookingId);t.assertOwner(stamp);const file=view.settlement?.evidence?.find(f=>f.id===fileId);check(file&&['image/jpeg','image/png','application/pdf'].includes(file.mimeType),'费用依据尚未核对。');
  const current=platform.getStorageSync(config.storageKey),native=(name,input)=>new Promise((resolve,reject)=>platform[name]({...input,success:resolve,fail:()=>reject(Error('费用依据暂时无法打开，请重试。'))}));
  const downloaded=await native('downloadFile',{url:config.apiBase+'/api'+earlyPath(orderId,bookingId)+'/evidence/'+uri(fileId),header:{Authorization:'Bearer '+current.token,'X-Miniapp-Appid':config.appId},timeout:60000});t.assertOwner(stamp);
  if(downloaded.statusCode===401){platform.removeStorageSync(config.storageKey);throw Object.assign(Error('登录已失效，请重新登录。'),{statusCode:401});}check(downloaded.statusCode===200&&text(downloaded.tempFilePath),'费用依据下载未完成。');
  const mime=downloaded.header?.['content-type']||downloaded.header?.['Content-Type'];check(!mime||mime.split(';')[0]===file.mimeType,'费用依据格式与登记不符。');
  return file.mimeType.startsWith('image/')?native('previewImage',{current:downloaded.tempFilePath,urls:[downloaded.tempFilePath]}):native('openDocument',{filePath:downloaded.tempFilePath,showMenu:false});
 }
 async function confirmLuxuryEarlyFinance(orderId,bookingId,settlement){
  const stamp=t.owner(),key='early-finance:'+bookingId,lease=stamp+':'+key;check(!!stamp&&!t.running.has(lease));let c=t.journal().commands[key];if(c?.phase==='refresh')throw Error('来源已变化，请重新读取。');
  if(!c){check(settlement?.orderId===orderId&&settlement.bookingId===bookingId&&settlement.canConfirm&&text(settlement.id)&&count(settlement.revision)&&/^[a-f0-9]{64}$/.test(settlement.sourceHash));c={phase:'unknown',orderId,bookingId,id:settlement.id,body:{revision:settlement.revision,sourceHash:settlement.sourceHash,idempotencyKey:'early-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};t.save(key,c);}
  check(c.orderId===orderId&&c.bookingId===bookingId);t.running.add(lease);try{
   if(c.phase==='unknown'){let receipt;try{receipt=await t.call('POST',earlyPath(orderId,bookingId)+'/confirm',c.body);}catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode))t.save(key,{...c,phase:'refresh'});throw e;}t.assertOwner(stamp);const r=earlyFinanceView(receipt,orderId,bookingId).settlement;check(r?.id===c.id&&r.sourceHash===c.body.sourceHash&&r.revision>c.body.revision&&!r.canConfirm);c={...c,phase:'readback',minRevision:r.revision};t.save(key,c);}
   const result=await getLuxuryEarlyFinance(orderId,bookingId);t.assertOwner(stamp);check(result.settlement?.id===c.id&&result.settlement.sourceHash===c.body.sourceHash&&result.settlement.revision>=c.minRevision&&!result.settlement.canConfirm);t.save(key,null);return result;
  }finally{t.running.delete(lease);}
 }
 return {luxurySubscriptionOwner:t.owner,getLuxurySubscriptions,getLuxurySubscription,luxurySubscriptionPending:id=>t.journal().commands[id]||null,
  openLuxuryEarlyEvidence,getLuxuryEarlyFinance,confirmLuxuryEarlyFinance,luxuryEarlyFinancePending:id=>t.journal().commands['early-finance:'+id]||null,refreshLuxuryEarlyFinance:async(orderId,bookingId)=>{const f=await getLuxuryEarlyFinance(orderId,bookingId);if(t.journal().commands['early-finance:'+bookingId]?.phase==='refresh')t.save('early-finance:'+bookingId,null);return f;},
  getLuxurySubscriptionFinance,confirmLuxurySettlement:(o,s)=>submitLuxurySettlement(o,s),respondLuxurySettlement:(o,s,decision,reason)=>submitLuxurySettlement(o,s,{decision,reason}),luxuryFinancePending:id=>t.journal().commands['finance:'+id]||null,
  refreshLuxuryFinance:async id=>{const f=await getLuxurySubscriptionFinance(id);if(t.journal().commands['finance:'+id]?.phase==='refresh')t.save('finance:'+id,null);return f;},
  refreshLuxurySubscription:async id=>{const s=await getLuxurySubscription(id);if(t.journal().commands[id]?.phase==='refresh')t.save(id,null);return s;},
  requestLuxurySegment:(id,input)=>command(id,'create',null,input),cancelLuxurySegment:(id,segmentId,input)=>command(id,'cancel',segmentId,input),requestLuxuryReturn:(id,segmentId,input)=>command(id,'request-return',segmentId,input),
  getLuxuryMonthlyUsage:async id=>monthlyView(await t.call('GET','/customer/orders/'+uri(id)+'/usage-account'),id)};
}
function exitMileageText(a){
 return a.exitMileageAmount===undefined?'':'末月实用 '+a.exitMileageUsedKm+' 公里，折算额度 '+a.exitMileageAllowanceKm+
  ' 公里。此前已计超额 '+a.exitMileageBilledKm+' 公里，本次新增 '+a.exitMileageAddedKm+' 公里 × '+money(a.exitMileagePriceAmount)+'/公里。';
}
function financeLabels(s,labels){
 const a=s.amounts;
 const fields=[a.exitMileageUsedKm,a.exitMileageAllowanceKm,a.exitMileageBilledKm,a.exitMileageAddedKm,
  a.exitMileageAmount,a.exitMileagePriceAmount];
 const mileage=fields.some(n=>n!==undefined);
 if(mileage)check(s.kind==='VOLUNTARY_TERMINATION'&&a.rentRefundAmount!==undefined&&fields.every(n=>count(n)&&n<=2147483647)&&
  Math.max(0,a.exitMileageUsedKm-a.exitMileageAllowanceKm)===a.exitMileageBilledKm+a.exitMileageAddedKm&&
  a.exitMileageAmount===a.exitMileageAddedKm*a.exitMileagePriceAmount);
 if(a.rentRefundAmount===undefined&&a.performedRentAmount===undefined)return labels;
 check(['VOLUNTARY_TERMINATION','PROVIDER_TERMINATION'].includes(s.kind)&&
  [a.rentRefundAmount,a.performedRentAmount].every(n=>count(n)&&n<=2147483647)&&
  a.chargeAmount<=2147483647&&a.compensationAmount+(a.exitMileageAmount??0)===a.chargeAmount&&(s.kind!=='PROVIDER_TERMINATION'||!a.compensationAmount));
 return {performedRentAmount:'已用订阅费',rentRefundAmount:'应退订阅费',existingDebtAmount:'既有未清债务',
  ...(mileage?{exitMileageAmount:'末月新增超里程费'}:{}),compensationAmount:'提前解除补偿',depositAppliedAmount:'保证金冲抵',additionalPaymentAmount:'另需补收',refundAmount:'应退保证金余额'};
}
function automaticOrderMaturity(s,orderId){
 return /^MC[0-9]{8}[A-F0-9]{16}$/.test(orderId)&&s.automaticMaturity===true&&s.kind==='MATURITY'&&
  ['PROPOSED','REVIEWED'].includes(s.status)&&s.amounts.refundAmount===0;
}
function reviewedOrderStatus(s,orderId,automatic){
 if(s.confirmedAt)return '已确认，待财务执行';
 if(/^MC[0-9]{8}[A-F0-9]{16}$/.test(orderId)&&s.kind==='CUSTOMER_BREACH'){
  if(s.resolution?.reviewedAt)return '处理结果已复核，等待平台办理结算';
  if(s.customerDecision==='OBJECTED')return '结算异议处理中';
 }
 return automatic?'等待平台办理到期结算':'待客户确认';
}
function subscriptionFinanceView(v,orderId){
 const labels={minimumShortfallAmount:'最低承诺尚未付足',existingDebtAmount:'既有未清债务',compensationAmount:'提前解除补偿',chargeAmount:'本次应收',depositAppliedAmount:'保证金冲抵',additionalPaymentAmount:'另需补收',refundAmount:'应退保证金余额'};
 check(v?.orderId===orderId&&v.financials&&['paidRentAmount','paidMonths','minimumUnpaidMonths','minimumShortfallAmount','depositAvailableAmount'].every(k=>count(v.financials[k]))&&Array.isArray(v.settlements)&&Array.isArray(v.previewBlockers));
 return {...v,hasExitRent:v.settlements.some(s=>s?.amounts?.rentRefundAmount!==undefined),
  closureText:v.closure?.terminal?(v.closure.orderStatus==='COMPLETED'?'本单已完成':'本单结清进度'):null,
  closureBlockers:(v.closure?.blockers||[]).map(b=>({SUBSCRIPTION_REFUND_PENDING:'退款尚未全部到账',COMPENSATION_PENDING:'补偿尚未全部到账或核验',SCENE_PENDING:'场景用车尚有待办事项',CHANGE_PENDING:'车辆变更尚有待办事项',SERVICE_PENDING:'车辆或服务尚未完成交接'})[b.code||b]||b.message||'仍有事项待核验'),
  paidRentText:money(v.financials.paidRentAmount),depositAvailableText:money(v.financials.depositAvailableAmount),shortfallText:money(v.financials.minimumShortfallAmount),
  settlements:v.settlements.map(s=>{
  check(s.orderId===orderId&&text(s.id)&&count(s.revision)&&/^[a-f0-9]{64}$/.test(s.sourceHash)&&s.amounts&&Object.keys(labels).every(k=>k==='existingDebtAmount'?s.amounts[k]===undefined||count(s.amounts[k]):count(s.amounts[k])));
  check(s.lineItems===undefined||Array.isArray(s.lineItems)&&s.lineItems.every(l=>text(l.description)&&Number.isSafeInteger(l.amount)&&Math.abs(l.amount)<=2147483647&&(!l.billId||text(l.billId))));
  const automatic=automaticOrderMaturity(s,orderId);
  return {...s,exitMileageText:exitMileageText(s.amounts),
  hasExitRent:s.amounts.rentRefundAmount!==undefined,
  canConfirm:!automatic&&s.kind!=='CUSTOMER_BREACH'&&s.canConfirm===true,canRespond:s.kind==='CUSTOMER_BREACH'&&s.canRespond===true,
  lineItems:(s.lineItems||[]).map((l,index)=>({...l,key:String(index),amountText:(l.amount<0?'-':'')+money(Math.abs(l.amount))})),
  responseText:s.customerDecision==='OBJECTED'?'已提出异议':s.customerDecision==='ACCEPTED'?'已确认本版结算':'',
  kindText:({CUSTOMER_BREACH:'严重违约整体结算',MATURITY:'年度届满结算',VOLUNTARY_TERMINATION:'整体自愿提前解除',PROVIDER_TERMINATION:'出租方原因或依法解除',MINIMUM_FULFILLED:'最低时长履行完毕结算'})[s.kind]||s.kind,
  statusText:({PROPOSED:'待独立复核',DRAFT:'待独立复核',REVIEWED:reviewedOrderStatus(s,orderId,automatic),CONFIRMED:'已确认，待执行',EXECUTED:'已执行，退补以实际到账为准',COMPLETED:'已结清'})[s.status]||s.status,
  deadlineText:s.deadline?.dueAt?day(s.deadline.dueAt):'结算确认后7个工作日，具体日期待核定',
  amountRows:Object.entries(financeLabels(s,labels)).filter(([key])=>s.amounts[key]!==undefined).map(([key,label])=>({label:s.kind==='CUSTOMER_BREACH'&&key==='compensationAmount'?'严重违约核定金额':s.kind==='CUSTOMER_BREACH'&&key==='minimumShortfallAmount'?'最低承诺参考差额（本次不另收）':label,value:money(s.amounts[key])}))};})};
}
function earlyFinanceView(v,orderId,bookingId){
 check(v?.orderId===orderId&&v.bookingId===bookingId&&count(v.revision)&&/^[a-f0-9]{64}$/.test(v.sourceHash)&&v.confirmed&&['confirmedDays','dailyUpgradeFen','confirmedTransportFen','confirmedTotalFen','actualStartAt','actualReturnAt'].every(k=>count(v.confirmed[k])));
 const labels={serviceFeeFen:'服务费',upgradeFen:'按实际天数核定升级费',transportFen:'实际履行运输费',totalFen:'核定场景费用',reductionAmount:'原账单减记金额'},s=v.settlement;
 if(s)check((s.evidence===undefined||Array.isArray(s.evidence)&&s.evidence.every(f=>text(f.id)&&text(f.name)&&['application/pdf','image/png','image/jpeg'].includes(f.mimeType)))&&s.orderId===orderId&&s.bookingId===bookingId&&text(s.id)&&count(s.revision)&&/^[a-f0-9]{64}$/.test(s.sourceHash)&&s.amounts&&count(s.amounts.chargedDays)&&Object.keys(labels).every(k=>count(s.amounts[k])));
 return {...v,confirmedDays:v.confirmed.confirmedDays,confirmedTotalText:money(v.confirmed.confirmedTotalFen),settlement:s?{...s,statusText:({PROPOSED:'待独立复核',REVIEWED:s.canConfirm?'待本人确认':'已确认，待财务执行',EXECUTED:'已执行，退款以实际到账为准'})[s.status]||s.status,amountRows:Object.entries(labels).map(([key,label])=>({label,value:money(s.amounts[key])})),deadlineText:s.deadline?.dueAt?day(s.deadline.dueAt):'确认后7个工作日，具体日期待核定'}:null};
}
module.exports={duration,earlyFinanceView,subscriptionView,monthlyView,subscriptionFinanceView,createSubscriptionApi};
