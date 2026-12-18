const {accountFingerprint}=require('../utils/account-fingerprint');
const {quoteDisclosure,publicTerms,requiresMainCarDisclosure}=require('../utils/quote-disclosure');
const {sceneTransport}=require('./maincar');
const {catalogCoverUrl}=require('./luxury-media');
const {caseView,financeView,recoveryView}=require('./compensation');
const base='/customer/luxury/', offers='/public/luxury/scene-offers';
const scen=base+'scenarios', cases=base+'fulfillment-cases', settlements=base+'settlements';
const scenarioWrites=['create','cancel','confirm','confirm-return'];
const id=v=>typeof v==='string'&&!!v.trim();
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>Number.isSafeInteger(v)&&v>=0;
function check(ok,message='场景记录或来源已变化，请重新读取。'){if(!ok)throw Object.assign(Error(message),{code:'SCENE_SOURCE_CHANGED'});}
function uri(v){check(id(v));return encodeURIComponent(v);}
function money(v){check(Number.isSafeInteger(v));return '¥'+(v/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
function when(v){const t=new Date(v).getTime();check(v!=null&&Number.isFinite(t));return new Date(t+8*3600000).toISOString().slice(0,16).replace('T',' ');}
function instant(date,time){
 check(/^\d{4}-\d\d-\d\d$/.test(date)&&/^\d\d:\d\d$/.test(time),'请选择北京时间。');
 const v=new Date(date+'T'+time+':00+08:00');check(Number.isFinite(+v)&&when(v)===date+' '+time,'日期或时间无效。');return v.toISOString();
}
function bookingWindow(date,time,days){
 check(Number.isInteger(days)&&days>=3&&days<=14,'请选择 3 至 14 个完整用车日。');
 const startAt=instant(date,time);
 return {startAt,endAt:new Date(Date.parse(startAt)+days*86400000).toISOString()};
}
const arrangements={END_SEGMENT:'归还场景车，结束本次用车；年度资格保留。场景费用独立核定，暂停期间保留保证金。',TERMINATED:'订阅终止已核实，车辆交还、退补和保证金办理情况见本单记录。',RESTORE_MAINCAR:'归还场景车后，按有效约定恢复主驾',END_SUBSCRIPTION:'到期直接归还场景车，核对账单、退补及保证金',PERMANENT_MAINCAR_CHANGE:'按已签补充约定永久变更主驾'};
const statusNames={DRAFT:'待运营安排',AWAITING_CONFIRMATION:'待核对方案',AWAITING_SIGNATURE:'待签署',AWAITING_FINANCE:'待财务核验',READY:'待交接',APPLIED:'已生效',CANCELLED:'已取消',REJECTED:'已拒绝',AWAITING_ARCHIVE:'待归档'};
function status(v){return statusNames[v]||v;}
function modelText(s){return (s?.models||[]).map(m=>[m.brand,m.name,m.modelYear].filter(Boolean).join(' ')).join('、');}
const sceneHints={
 SCENE_TRANSACTIONS_DISABLED:'平台暂未开放新换车预约。当前仅供浏览，已有预约请在「我的预约」查看。',
 SCENE_STOCK_UNAVAILABLE:'查询期间暂时没有连续 3 天的可用车辆，请更换日期或车型。',
 SCENE_SCHEDULING_REQUIRED:'平台正在核对该车型的预约日历，请稍后查看。',
 SCENE_TEMPLATE_REQUIRED:'换用协议尚未就绪，请稍后查看。',
 SCENE_OFFER_UNAVAILABLE:'该车型的换用条件正在核对，请稍后查看。',
 LUXURY_PRICING_NOT_CURRENT:'此款定价已更新，请返回场景目录重新选择。'
};
function offerView(o,apiBase){
 check(id(o?.id)&&o.id===o.sceneOfferVersionId&&id(o.title)&&rev(o.monthlyFeeAmount));
 check(o.sceneDailyRentFen==null||rev(o.sceneDailyRentFen));
 const blockers=(o.blockers||[]).map(b=>({...b,message:Object.prototype.hasOwnProperty.call(sceneHints,b.code)?sceneHints[b.code]:b.message}));
 const reason=blockers.find(b=>b.code==='SCENE_TRANSACTIONS_DISABLED')||blockers[0];
 // The public catalogue price is informational. Older signed orders keep their own upgrade formula.
 const rates=o.bookingPricing?dailyRentBreakdown(o.bookingPricing):null;
 const sceneDailyRentText=rates?rates.sceneDailyRent||'':o.sceneDailyRentFen==null?'':money(o.sceneDailyRentFen);
 return {...o,blockers,availabilityHint:reason?.message||'',coverImageUrl:catalogCoverUrl(o.coverImageUrl,apiBase),monthlyText:money(o.monthlyFeeAmount),sceneDailyRentText,modelsText:modelText(o),canRequest:!blockers.length&&o.availableActions?.includes('REQUEST_SCENE')===true,
 leadText:o.leadTime?('至少提前 '+o.leadTime.days+(o.leadTime.unit==='WORKING_DAYS'?' 个工作日':' 个自然日')):'排期规则待核对'};
}
function dailyRentBreakdown(pricing){
 if(pricing.pricingRule==null)return {};
 const {pricingRule,sceneDailyRentFen,mainDailyCreditFen,dailyUpgradeFen}=pricing;
 check(pricingRule==='SCENE_DAILY_RENT_V1'&&[sceneDailyRentFen,mainDailyCreditFen,dailyUpgradeFen].every(rev)&&
  dailyUpgradeFen===Math.max(0,sceneDailyRentFen-mainDailyCreditFen));
 return {sceneDailyRent:money(sceneDailyRentFen),mainDailyCredit:money(mainDailyCreditFen)};
}
function bookingFees(pricing,days){
 if(!pricing)return null;
 const {serviceFeeFen,dailyUpgradeFen,insideTransportFen,outsideTransportPerKmFen}=pricing;
 check([serviceFeeFen,dailyUpgradeFen,insideTransportFen,outsideTransportPerKmFen].every(rev));
 check(Number.isInteger(days)&&days>=3&&days<=14);
 return {service:money(serviceFeeFen),upgrade:money(dailyUpgradeFen*days),dailyUpgrade:money(dailyUpgradeFen),
  insideTransport:money(insideTransportFen),outsideTransport:money(outsideTransportPerKmFen)+'/公里',...dailyRentBreakdown(pricing)};
}
function quoteDuration(start,end){
 const minutes=(new Date(end).getTime()-new Date(start).getTime())/60000;
 if(!(minutes>0&&Number.isInteger(minutes)))return '以本版起止时刻为准';
 if(minutes%1440===0)return minutes/1440+' 天（'+minutes/60+' 小时）';
 return Math.floor(minutes/60)+' 小时'+(minutes%60?' '+minutes%60+' 分钟':'');
}
function quoteView(q,required){
 if(!q)return null;
 check(id(q.id)&&hash(q.commercialHash)&&id(q.document?.body)&&rev(q.document.version)&&Array.isArray(q.vehicles)&&['RESTORE_MAINCAR','END_SUBSCRIPTION','END_SEGMENT'].includes(q.returnDisposition));
 check(['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING'].includes(q.region)&&rev(q.distanceMeters)&&q.price?.returnDisposition===q.returnDisposition&&q.vehicles.some(v=>v.role==='OUTBOUND')&&q.vehicles.every(v=>id(v.vin)&&id(v.vehicleId)&&Number.isInteger(v.modelYear)));
 const daily=dailyRentBreakdown(q.price);
 const rateRows=daily.sceneDailyRent?[{label:'场景车临租日价',value:daily.sceneDailyRent},{label:'主驾日抵扣',value:daily.mainDailyCredit}]:[];
 const disclosure=quoteDisclosure(q.r4Disclosure,required||requiresMainCarDisclosure(q.documentRelease));
 return {...q,...(disclosure?{r4Disclosure:publicTerms(disclosure)}:{}),disclosure,startText:when(q.startAt),endText:when(q.endAt),expiresText:when(q.expiresAt),arrangement:arrangements[q.returnDisposition],regionText:q.region==='INSIDE_OUTER_RING'?'外环内':'外环外',
 durationText:quoteDuration(q.startAt,q.endAt),totalText:money(q.price.totalFen),
 fees:[...rateRows,...Object.entries({serviceFeeFen:'服务费',dailyUpgradeFen:rateRows.length?'每日补差':'每日升级差额',upgradeFen:rateRows.length?'补差费用合计':'升级费合计',transportFen:'运输费',totalFen:'整次合计'}).map(([k,label])=>({label,value:money(q.price[k])}))]};
}
function sceneView(s,expected,order,customerId){
 check(id(customerId)&&s?.customerId===customerId);
 check(id(s?.id)&&(!expected||s.id===expected)&&id(s.orderId)&&(!order||s.orderId===order)&&rev(s.revision)&&Array.isArray(s.availableActions)&&Array.isArray(s.blockers));
 const disposition=s.effectiveReturnDisposition??s.returnDisposition;
 const segmented=s.mainCarSchema==='LUXURY_MAINCAR_SEGMENTED_V1';if(segmented)check(s.serviceScope==='SEGMENT'&&id(s.luxurySegmentId));if(disposition==='END_SEGMENT'||s.returnDisposition==='END_SEGMENT')check(segmented);
 check(Object.prototype.hasOwnProperty.call(arrangements,disposition));
 if(s.confirmedOutboundQuoteId)check(hash(s.confirmedOutboundQuoteHash)&&(!s.acceptedQuote||s.acceptedQuote.id!==s.confirmedOutboundQuoteId||s.confirmedOutboundQuoteHash===s.acceptedQuote.commercialHash));
 const terminated=disposition==='TERMINATED',proof=s.terminationProof;
 if(terminated){
  check(id(s.fulfillmentCaseId)&&id(proof?.terminationId)&&id(proof.factId)&&hash(proof.factHash)&&Number.isSafeInteger(proof.effectiveAt)&&Date.parse(s.effectiveReturnAt)===proof.effectiveAt);
 }else check(!proof);
 const required=requiresMainCarDisclosure(s.documentRelease);
 const q=quoteView(s.quote,required),accepted=quoteView(s.acceptedQuote,required),r=s.returnQuote;
 if([q,accepted].some(v=>v?.returnDisposition==='END_SEGMENT'))check(segmented);if(segmented)check(![s.returnDisposition,disposition,q?.returnDisposition,accepted?.returnDisposition].includes('END_SUBSCRIPTION'));
 const quoteCards=[];
 if(accepted){
  check(accepted.status==='CONFIRMED'&&(!q||q.id!==accepted.id||q.commercialHash===accepted.commercialHash&&q.status==='CONFIRMED'));
  quoteCards.push({...accepted,heading:'已确认出程报价',confirmable:false});
 }
 const canConfirm=!!(!terminated&&s.availableActions.includes('CONFIRM')&&q?.status==='PUBLISHED'&&!q.disclosure?.blocker&&Date.parse(q.expiresAt)>Date.now());
 if(q&&q.id!==accepted?.id){
  const expired=q.status==='PUBLISHED'&&Date.parse(q.expiresAt)<=Date.now();
  quoteCards.push({...q,heading:expired?'已过期出程报价':'待确认出程报价',confirmable:canConfirm});
 }
 if(r)check(r.id===r.quoteId&&hash(r.commercialHash)&&id(r.vehicleIdentification)&&id(r.vehicle?.vin)&&['OWN_SIGNED','INHERITED_OUTBOUND'].includes(r.agreementMode));
 if(s.amendmentProof)check(id(s.amendmentProof.changeId)&&hash(s.amendmentProof.commercialHash));
 return {...s,segmented,quote:q,acceptedQuote:accepted,quoteCards,terminated,arrangement:arrangements[disposition],mainText:modelText(s.effectiveMainCarSnapshot),startText:when(s.startAt),endText:when(s.effectiveReturnAt??s.endAt),serviceEndText:when(terminated?proof.effectiveAt:s.serviceEndAt),contractEndText:when(s.serviceEndAt),
 statusText:terminated?'订阅终止已核实':s.closedAt?'场景记录已关闭':status(s.status),returnStatusText:r?status(s.returnStatus):'',canConfirm,
 canReturn:s.availableActions.includes('CONFIRM_RETURN')&&disposition==='RESTORE_MAINCAR'&&r?.status==='PUBLISHED',canCancel:!terminated&&s.availableActions.includes('CANCEL')};
}
function quoteCommand(s,action){
 check(s.effectiveReturnDisposition!=='TERMINATED'&&['CONFIRM','CONFIRM_RETURN'].includes(action)&&s.availableActions.includes(action)&&rev(s.revision));
 if(action==='CONFIRM_RETURN')check((s.effectiveReturnDisposition??s.returnDisposition)==='RESTORE_MAINCAR');
 const q=action==='CONFIRM_RETURN'?s.returnQuote:s.quote;
 check(q?.status==='PUBLISHED'&&id(q.id)&&hash(q.commercialHash)&&(action==='CONFIRM_RETURN'||Date.parse(q.expiresAt)>Date.now()),'报价已变化或过期，请重新读取。');
 if(action==='CONFIRM'){
  const disclosure=quoteDisclosure(q.r4Disclosure,requiresMainCarDisclosure(s.documentRelease)||requiresMainCarDisclosure(q.documentRelease));
  if(disclosure?.blocker)throw Error(disclosure.blocker);
 }
 return {revision:s.revision,quoteId:q.id,commercialHash:q.commercialHash};
}
function createSceneApi(config,request,platform){
 const t=sceneTransport(config,request,platform,':scenes'),bank=new Map();
 function pending(key){const c=t.journal().commands[key];return c?{phase:c.phase,kind:c.kind,manualReview:!!c.manualReview,orderId:c.kind==='create'?c.body.orderId:c.orderId,commandKey:c.body.idempotencyKey,offerId:c.body.sceneOfferVersionId,needsAccount:c.kind==='payout-account'&&c.phase==='unknown'&&!bank.has(t.owner()+key)}:null;}
 async function all(path,view,auth=true,query={}){
  const items=[],stamp=t.owner();
  for(let page=1;;page++){
   const v=await t.call('GET',path,{...query,page,pageSize:20},auth);
   if(auth)t.assertOwner(stamp);
   check(v.page===page&&v.pageSize===20&&Array.isArray(v.items)&&rev(v.total));items.push(...v.items.map(view));
   if(items.length>=v.total)return items;
   check(v.items.length===20);
  }
 }
 async function scene(sid,oid){return sceneView(await t.call('GET',scen+'/'+uri(sid)),sid,oid,t.customerId());}
 async function changes(s){
  check(s.customerId===t.customerId());
  const v=await t.call('GET',scen+'/'+uri(s.id)+'/amendments');check(Array.isArray(v.items));
  return v.items.map(a=>{check(a.bookingId===s.id&&a.revision===s.revision&&id(a.id)&&id(a.quoteId)&&hash(a.commercialHash)&&id(a.template?.body)&&Array.isArray(a.availableActions));
   return {...a,canConfirm:a.availableActions.includes('CONFIRM_AMENDMENT')&&a.quoteStatus==='PUBLISHED',statusText:status(a.status),previousText:when(a.previousReturnAt),returnText:a.returnAt?when(a.returnAt):'',effectiveText:a.effectiveAt?when(a.effectiveAt):'',amountText:a.charge?money(a.charge.amountFen):'',promiseText:modelText(a.replacementPromise)};
  });
 }
 async function readCase(s){check(s.customerId===t.customerId());return caseView(await t.call('GET',cases+'/'+uri(s.fulfillmentCaseId)),s,money,when);}
 async function finance(s){return financeView(await t.call('GET',settlements+'/'+uri(s.id)+'/finance'),s,money,when);}
 async function preview(s,keys){
  check(s.availableActions.includes('recovery-preview'));
  return recoveryView(await t.call('POST',settlements+'/'+uri(s.id)+'/recovery-preview',{sourceHash:s.sourceHash,disputedLineKeys:keys}),s,keys,t.customerId(),money);
 }
 function matchesBooking(row,b){
  return row?.orderId===b.orderId&&row.sceneOfferVersionId===b.sceneOfferVersionId&&row.reason==='CUSTOMER_SCENE'&&row.address===b.address&&
   Date.parse(row.startAt)===Date.parse(b.startAt)&&Date.parse(row.endAt)===Date.parse(b.endAt);
 }
 function trustedScenarioReceipt(c){
  const r=c.receipt;
  if(!r||!id(r.id)||!rev(r.revision)||r.customerId!==t.customerId())return false;
  if(c.kind==='create')return r.matches===true;
  return r.id===c.sceneId&&r.revision>c.body.revision&&(r.orderId===undefined||r.orderId===c.orderId);
 }
 function verifyResult(ok){
  if(!ok)throw Object.assign(Error('本人记录未能唯一核对本次办理结果，请查看记录并联系平台人工核实。'),{code:'SCENE_MANUAL_REVIEW'});
 }
 async function recoverBooking(b){
  check(id(b.orderId));
  const rows=await all(scen,r=>sceneView(r,null,b.orderId,t.customerId()),true,{orderId:b.orderId});
  const candidates=rows.filter(r=>matchesBooking(r,b));
  verifyResult(candidates.length===1&&!candidates[0].closedAt);
  const row=await scene(candidates[0].id,b.orderId);
  verifyResult(matchesBooking(row,b)&&!row.closedAt&&row.revision>=candidates[0].revision);
  return row;
 }
 async function readback(c){
  const receipt=c.receipt,b=c.body;
  if(c.kind==='create'){
   if(!trustedScenarioReceipt(c))return recoverBooking(b);
   const row=await scene(receipt.id,b.orderId);
   check(row.sceneOfferVersionId===b.sceneOfferVersionId&&row.revision>=receipt.revision);
   return row;
  }
  const s=await scene(c.sceneId,c.orderId);
  if(scenarioWrites.includes(c.kind)){
   const minimum=trustedScenarioReceipt(c)?receipt.revision:b.revision+1;
   verifyResult(s.revision>=minimum);
   if(c.kind==='confirm')verifyResult(s.acceptedQuote?.commercialHash===b.commercialHash&&s.acceptedQuote?.id===b.quoteId);
   if(c.kind==='confirm-return')verifyResult(s.returnQuote?.id===b.quoteId&&s.returnQuote.commercialHash===b.commercialHash&&s.returnQuote.status==='CONFIRMED');
   if(c.kind==='cancel')verifyResult(s.closedAt&&s.status==='CANCELLED');
  }else if(c.kind==='amendment'){
   const a=(await changes(s)).find(x=>x.id===receipt.id);
   check(a?.quoteId===b.quoteId&&a.commercialHash===b.commercialHash&&a.quoteStatus==='CONFIRMED'&&a.revision>=receipt.revision);
  }else{
   const f=await readCase(s);
   if(c.kind==='respond'||c.kind==='payout-account'){
    const row=f.settlements.find(r=>r.id===c.settlementId&&r.sourceHash===c.sourceHash);check(row);
    if(c.kind==='respond')check(row.id===receipt.id&&row.customerResponse===b.decision&&JSON.stringify([...row.disputedLineKeys].sort())===JSON.stringify([...b.disputedLineKeys].sort())&&(!b.acceptedRecoveryHash||row.recovery?.recoveryHash===b.acceptedRecoveryHash)&&row.revision>=receipt.revision);
    else{const p=(await finance(row)).payouts.find(x=>x.id===b.payoutId);check(p&&receipt.id===p.id&&p.revision>=receipt.revision&&p.maskedAccount===receipt.maskedNumber);}
   }else{
    const fact=f.facts.find(x=>x.id===receipt.fact?.id&&x.sourceHash===receipt.fact.sourceHash);
    check(f.id===receipt.id&&f.revision>=receipt.revision&&fact);
    if(c.kind==='temporary-response')check(fact.offerId===b.offerId&&fact.kind===(b.decision==='ACCEPT'?'TEMPORARY_ACCEPTED':'TEMPORARY_DECLINED'));
    if(c.kind==='defer-handover')check(fact.noticeId===b.notice.id&&fact.kind==='CUSTOMER_DEFERRED'&&fact.startAt===Date.parse(b.startAt)&&fact.endAt===Date.parse(b.endAt));
    if(c.kind==='exit-request')check(fact.settlementId===b.settlementId&&fact.kind==='EXIT_REQUESTED');
   }
  }
  return s;
 }
 async function command(key,spec){
  const stamp=t.owner();check(stamp,'请先登录。');const lease=stamp+key;
  check(!t.running.has(lease),'操作处理中。');let c=t.journal().commands[key];
  check(c?.phase!=='refresh','来源已变化，请刷新后重新核对。');
  if(!c){
   check(spec&&rev(spec.body.revision));const body={...spec.body,idempotencyKey:'scene-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
   if(spec.kind==='payout-account')bank.set(lease,body);
   c={...spec,...(spec.kind==='payout-account'?{fingerprint:accountFingerprint(body)}:{}),body:spec.kind==='payout-account'?{payoutId:body.payoutId,revision:body.revision,idempotencyKey:body.idempotencyKey}:body,phase:'unknown'};t.save(key,c);
  }
  t.running.add(lease);
  try{
   if(c.phase==='unknown'){
    let payload=c.body;
    if(c.kind==='payout-account'){
     payload=bank.get(lease);
     if(!payload&&spec?.body?.accepted===true&&/^\d{12,30}$/.test(spec.body.accountNumber))payload={accountName:spec.body.accountName,accountNumber:spec.body.accountNumber,accepted:true,...c.body};
     check(payload&&accountFingerprint(payload)===c.fingerprint,'请重新输入同一笔收款账户资料，使用原请求核对。');
    }
    let r;
    try{r=await t.call('POST',c.path,payload);}
    catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode)){t.save(key,{...c,phase:'refresh'});bank.delete(lease);}throw e;}
    t.assertOwner(stamp);
    const receipt={orderId:r?.orderId??null,customerId:r?.customerId??null,id:r?.id,revision:r?.revision,
     fact:r?.fact,maskedNumber:r?.maskedNumber,matches:c.kind==='create'&&matchesBooking(r,c.body)};
    c={...c,phase:'readback',receipt};
    const unverified=scenarioWrites.includes(c.kind)&&!trustedScenarioReceipt(c);
    if(unverified)c.receipt=null;
    t.save(key,c);bank.delete(lease);
    if(unverified)throw Error('回执来源未核实，请查询本人记录核对办理结果。');
   }
   if(!scenarioWrites.includes(c.kind))check(id(c.receipt?.id)&&rev(c.receipt.revision)&&c.receipt.revision>c.body.revision);
   const result=await readback(c);t.assertOwner(stamp);t.save(key,null);return result;
  }catch(e){
   if(c.phase==='readback'&&scenarioWrites.includes(c.kind)&&t.owner()===stamp&&
      (['SCENE_MANUAL_REVIEW','SCENE_SOURCE_CHANGED'].includes(e.code)||e.statusCode===403||e.statusCode===404))t.save(key,{...c,manualReview:true});
   throw e;
  }finally{t.running.delete(lease);if(t.owner()!==stamp)bank.delete(lease);}
 }
 async function sceneOrders(){
  const owner=t.owner(),result=await t.call('GET',base+'scene-orders');t.assertOwner(owner);
  check(Array.isArray(result?.items));
  const seen=new Set();
  return result.items.map(row=>{
   check(id(row?.id)&&!seen.has(row.id)&&row.customerId===t.customerId()&&id(row.customerId)&&id(row.title)&&rev(row.revision));
   seen.add(row.id);return {id:row.id,title:row.title,revision:row.revision,label:row.title+' · '+row.id};
  });
 }
 const viewOffer=o=>offerView(o,config.apiBase);
 return {sceneOrders,sceneOrderOffers:(orderId,dates)=>all(base+'scene-orders/'+uri(orderId)+'/offers',viewOffer,true,dates),
 sceneOffers:()=>all(offers,viewOffer,false),sceneOffer:async id=>{const o=viewOffer(await t.call('GET',offers+'/'+uri(id),undefined,false));check(o.id===id);return o;},
 scenes:orderId=>all(scen,row=>sceneView(row,null,orderId,t.customerId()),true,orderId?{orderId}:{}),scene,sceneChanges:changes,sceneCase:readCase,sceneFinance:finance,sceneRecovery:preview,
 sceneCommand:command,scenePending:pending,resetSceneConflict:(key,seen)=>{const current=pending(key);if(current?.phase==='refresh'&&current.commandKey===seen?.commandKey)t.save(key,null);},clearSceneSecrets:()=>bank.clear()};
}
module.exports={createSceneApi,bookingFees,bookingWindow,instant,when,sceneView,quoteCommand,uri,scen,cases,settlements};
