const {requiresMainCarDisclosure}=require('../utils/quote-disclosure');
const { catalogCoverUrl } = require('./luxury-media');
const {publishedAlbum}=require('./product-album');
const offers = '/public/luxury/maincar-offers';
const requests = '/customer/luxury/maincar-requests';
const monthlyPolicy='MAINCAR_30D_PREPAID_V1';
const validPeriod=n=>[3,6,12].includes(n);
const states = {SUBMITTED:'已提交',IN_REVIEW:'审核中',REJECTED:'申请已拒绝',CANCELLED:'申请已取消',FIRST_VEHICLE_CONFIRMED:'首车已确认'};
const hasText = value => typeof value === 'string' && !!value.trim();
const revision = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => revision(value) && value > 0;
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const money = value => '¥' + (value / 100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function failure(code,message) { return Object.assign(new Error(message),{code}); }
function check(ok) { if (!ok) throw failure('RESPONSE','主驾数据不完整，请重新读取。'); }
function pathId(id) { if (!hasText(id)) throw failure('VALIDATION','缺少业务编号。'); return encodeURIComponent(id); }
function ready(r) {
  check(typeof r?.ready === 'boolean' && Array.isArray(r.blockers) && r.blockers.every(b=>hasText(b?.code)&&hasText(b.message)) && r.ready === (r.blockers.length===0));
}
// Only display customer-facing descriptions known to this client. The detailed
// policy evidence, timestamps of gaps and other users' holds stay in operations.
const customerReasons=new Set([
 '本车的保险披露资料尚未齐备。','所选时段的保险未连续覆盖首月 30 天。','本车的保险资料待核实。',
 '所选时段车辆已被占用，请更换起租日。','所选时段车辆有维修或保养安排。','车辆供车授权或出租方资料待核实。',
 '车辆状况尚未通过核验。','车型方案正在更新，请稍后重新核对。','车辆交付条件待核实。','暂无已核实的交付车辆，请联系运营核对。',
 '订阅须知和预留规则正在更新，暂不能提交订单。','本车型的合同和换用规则正在更新，暂不能提交订单。','车型方案已变化，请稍后重新选择。',
]);
function customerReason(text,fallback='车辆交付条件待核实。'){
 const parts=typeof text==='string'?text.split('。').filter(Boolean).map(s=>s+'。'):[];
 return parts.length&&parts.every(s=>customerReasons.has(s))?parts.join(''):fallback;
}
function customerReadiness(state,submitted=false) {
  const messages={
    MAINCAR_TRANSACTION_NOT_READY:submitted?'平台正在核对首车及交付安排。请在申请进度中查看后续方案。':'提交申请后，平台会核对首车和交付安排。收到方案后再确认签约。',
    MAINCAR_OFFER_UNAVAILABLE:'本方案暂无可申请车源，请稍后查看或返回展厅选择其他车型。',
    MAINCAR_TRANSACTIONS_DISABLED:'平台暂未开放新主驾订单，请稍后再试。'
  };
  return {...state,blockers:state.blockers.map(b=>({...b,message:b.code==='MAINCAR_OFFER_UNAVAILABLE'?customerReason(b.message,messages[b.code]):Object.prototype.hasOwnProperty.call(messages,b.code)?messages[b.code]:b.message}))};
}
function document(ref) { return hasText(ref?.documentId) && positive(ref.version) && hash(ref.contentHash); }
function sceneScope(s) {
  const {sceneModelDefinitionIds:ids,sceneModels:models}=s;
  if(ids===undefined&&models===undefined)return '';
  check(Array.isArray(ids)&&Array.isArray(models)&&ids.length===models.length&&new Set(ids).size===ids.length);
  check(models.every((m,i)=>hasText(m?.id)&&m.id===ids[i]&&hasText(m.brand)&&hasText(m.name)&&(m.modelYear===null||Number.isInteger(m.modelYear))));
  return models.length?models.map(m=>[m.brand,m.name,m.modelYear?m.modelYear+'款':''].filter(Boolean).join(' ')).join('、'):'仅主驾';
}
function displayTier(months,monthlyFeeAmount,depositAmount){
  const total=monthlyFeeAmount+depositAmount;
  check(validPeriod(months)&&positive(monthlyFeeAmount)&&monthlyFeeAmount<=715827882&&positive(depositAmount)&&total<=2147483647);
  const monthlyFeeText=money(monthlyFeeAmount);
  return {months,monthlyFeeAmount,depositAmount,monthlyFeeText,compactText:monthlyFeeText.replace(/\.00$/,''),depositText:money(depositAmount),totalText:money(total)};
}
function priceTiers(s){
  const fees=s.termMonthlyFees,deposits=s.termDepositAmounts;
  if(fees==null){check(deposits==null);return [];}
  check(s.schema==='LUXURY_MAINCAR_SEGMENTED_V1'&&Object.keys(fees).length===3&&fees[3]>fees[6]&&fees[6]>fees[12]);
  check(s.billingPolicy?fees[s.months]===s.monthlyFeeAmount&&s.baseMonths===3:s.months===3&&fees[3]===s.monthlyFeeAmount);
  check(deposits==null||Object.keys(deposits).length===3);
  return [3,6,12].map(n=>displayTier(n,fees[n],deposits==null?2*fees[n]:deposits[n]));
}
// Historical releases may be compared without acquiring a new billing policy.
function displayPrices(row,terms){
  if(row.publishedTerms==null)return terms.termPrices;
  const rows=row.publishedTerms;
  check(terms.segmented&&!terms.termPrices.length&&!row.billingPolicy&&Array.isArray(rows)&&rows.length>=2&&rows.length<=3);
  check(rows.some(r=>r?.months===terms.months&&r.monthlyFeeAmount===terms.monthlyFeeAmount&&r.depositAmount===terms.depositAmount));
  return rows.map((r,i)=>{
    check(r&&(!i||r.months>rows[i-1].months&&r.monthlyFeeAmount<rows[i-1].monthlyFeeAmount));
    return displayTier(r.months,r.monthlyFeeAmount,r.depositAmount);
  });
}
function snapshot(s) {
  check(['LUXURY_MAINCAR_V1','LUXURY_MAINCAR_SEGMENTED_V1'].includes(s?.schema) && hash(s.snapshotHash) && positive(s.version) && [s.offerId,s.offerVersionId,s.title,s.description,s.conditionStandard,s.specialRestrictions].every(hasText));
  const segmented=s.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
  check(['PERFORMANCE','BUSINESS'].includes(s.category) && positive(s.monthlyFeeAmount) && positive(s.excessMileagePriceAmount));
  const termPrices=priceTiers(s);
  const monthly=s.billingPolicy===monthlyPolicy;
  check(s.billingPolicy===undefined||monthly&&segmented&&termPrices.length===3&&validPeriod(s.months)&&s.firstMonthRentFen===s.monthlyFeeAmount&&hash(s.baseOfferSnapshotHash));
  if(segmented){check(positive(s.months)&&s.months>=3&&s.months<=12&&s.minimumTermMonths===3&&s.validityMonths===12&&s.minimumSegmentMonths===(monthly?0:1)&&positive(s.depositAmount)&&(s.termDepositAmounts?s.depositKind==='FIXED'&&s.depositAmount===s.termDepositAmounts[s.months]:s.depositKind==='TWO_MONTHS'&&s.depositAmount===s.monthlyFeeAmount*2)&&s.mileagePolicy?.policyVersion==='LUXURY_MAINCAR_MONTHLY_V1'&&revision(s.mileagePolicy.monthlyAllowanceKm)&&s.segmentedPolicy?.refundWorkingDays===7&&typeof s.segmentedPolicy.scarceVehicle==='boolean');}
  else check(s.months===3&&s.depositKind==='FIXED'&&s.depositAmount===6000000&&s.mileagePolicy?.policyVersion==='LUXURY_MAINCAR_QUARTER_V1'&&s.mileagePolicy.quarterMonths===3&&s.mileagePolicy.quarterAllowanceKm===4500);
  check(document(s.mileagePolicy.document));
  const currentCommercial=s.segmentedPolicy?.commercialRevision==='LUXURY_MAINCAR_COMMERCIAL_V2';
  check(!s.segmentedPolicy?.commercialRevision||currentCommercial);
  if(currentCommercial){const p=s.segmentedPolicy;check(segmented&&p.temporaryCompensationDailyAmount===0&&p.noCarCompensationDailyAmount===0&&p.restorationCalendarDays===7&&p.restorationHolidayTreatment==='STATE_COUNCIL_HOLIDAY_PAUSE'&&p.incidentRateBasisPoints===3000&&p.severeBreachMonths===2&&p.ordinaryBreachAfterHours===72);}
  check(s.scenePolicy?.policyVersion===(currentCommercial?'LUXURY_SCENE_V2':'LUXURY_SCENE_V1') && document(s.scenePolicy.document));
  check(s.scenePolicy.pricingRule==null||(currentCommercial&&s.scenePolicy.pricingRule==='SCENE_DAILY_RENT_V1'));
  check(Number.isInteger(s.yearMin) && Number.isInteger(s.yearMax) && s.yearMin>=1900 && s.yearMax<=2100 && Array.isArray(s.models) && s.models.length>0 && Array.isArray(s.modelDefinitionIds) && s.modelDefinitionIds.length===s.models.length);
  check(new Set(s.modelDefinitionIds).size===s.models.length && s.models.every((m,i)=>hasText(m?.id) && m.id===s.modelDefinitionIds[i] && hasText(m.brand) && hasText(m.name) && m.brand===s.models[0].brand && m.name===s.models[0].name && Number.isInteger(m.modelYear) && m.modelYear>=s.yearMin && m.modelYear<=s.yearMax));
  const r4=requiresMainCarDisclosure(s.documentRelease);
  check(!r4||currentCommercial&&s.scenePolicy.pricingRule==='SCENE_DAILY_RENT_V1');
  return {...s,segmented,termPrices,lowestMonthlyFeeText:termPrices[2]?.monthlyFeeText||money(s.monthlyFeeAmount),currentCommercial,sceneScopeText:sceneScope(s),restorationText:currentCommercial?'主驾恢复时限7个自然日，国家公布放假期间暂停计时，普通周末计入；无车租费及低价代步差价按实际核退。':'主驾恢复保障按本单签约规则执行。',incidentText:currentCommercial?'有责事故按车辆定损金额的30%核定加速折旧费；全损按同一比例核定重置损失，两项不重复。线下核定后展示账单供支付。':'',breachText:currentCommercial?'严重违约责任以本单签署的合同为准。':'',termText:monthly?'每月30天 · 按月先付 · 首次交车起12个月内使用 · 最低付费3个月':segmented?'12个月内分段使用 · 最低付费3个月':s.months+'个月订阅',depositLabel:'履约保证金',mileageText:segmented?'每服务月 '+s.mileagePolicy.monthlyAllowanceKm+' 公里，不结转':'每3个月 4500公里',modelText:s.models[0].brand+' '+s.models[0].name,categoryText:s.category==='BUSINESS'?'商务':'性能',monthlyFeeText:money(s.monthlyFeeAmount),depositText:money(s.depositAmount),excessText:money(s.excessMileagePriceAmount),yearsText:s.models.map(m=>m.modelYear+' 款').join('、')};
}
function displayName(model){
  return (model.brand==='法拉利'||model.brand==='Ferrari')&&model.name==='Portorfino'?'Portofino':model.name;
}
function offerView(row, apiBase) {
  const {album:source,...terms}=snapshot(row);
  ready(row.applicationReadiness);ready(row.orderReadiness);
  if(row.checkoutMode==='MAINCAR_ORDER_V1'&&row.checkoutReadiness!==undefined)ready(row.checkoutReadiness);
  check(row.status==='PUBLISHED' && row.id===row.offerVersionId && revision(row.revision) && row.canApply===row.applicationReadiness.ready);
  const covers=row.sceneModelCoverImages;
  const sceneModelCards=(terms.sceneModels||[]).map(model=>{
    const hasCover=covers && !Array.isArray(covers) && Object.prototype.hasOwnProperty.call(covers,model.id);
    return {
      id:model.id,
      label:model.brand+' '+displayName(model),
      yearText:model.modelYear ? model.modelYear+' 款' : '',
      coverImageUrl:catalogCoverUrl(hasCover ? covers[model.id] : null,apiBase),
    };
  });
  check(row.sceneDailyRentFen==null||positive(row.sceneDailyRentFen));
  const album=publishedAlbum(source,terms.models,apiBase);
  // Do not rewrite the source models, application hash or any signed record.
  const first=terms.models[0];
  const label=displayName(first);
  const title=label!==first.name?terms.title.replace(/Portorfino/g,label):terms.title;
  const sceneScopeText=terms.sceneModels?.length?terms.sceneModels.map(m=>[m.brand,displayName(m),m.modelYear?m.modelYear+'款':''].filter(Boolean).join(' ')).join('、'):terms.sceneScopeText;
  // Offer descriptions apply to a new subscription, even when stock still uses a V2 source snapshot.
  const breachText='经核实违约事实并履行合同约定的程序，认定构成严重违约的，按合同载明的金额一次性扣收全部履约保证金，不予返还。同一损失或同一未履行部分不重复收取。';
  const monthlyApplication=terms.segmented&&terms.termPrices.length===3&&row.applicationBillingPolicy===monthlyPolicy;
  const termPrices=displayPrices(row,terms),lowest=termPrices[termPrices.length-1];
  return {...terms,termPrices,hasPriceRange:termPrices.length>1,lowestFeeFen:lowest?.monthlyFeeAmount??terms.monthlyFeeAmount,lowestMonthlyFeeText:lowest?.monthlyFeeText??terms.monthlyFeeText,title,breachText,modelText:first.brand+' '+label,sceneScopeText,...(album?{album}:{}),monthlyApplication,directOrder:monthlyApplication&&row.checkoutMode==='MAINCAR_ORDER_V1',
    selectionOnly:monthlyApplication&&row.checkoutMode==='MAINCAR_ORDER_V1'&&row.checkoutReadiness?.ready!==true,
    checkoutBlockers:row.checkoutReadiness?.blockers||[{code:'CHECK',message:'请在选车页查看当前订阅条件。'}],firstUseDateCheck:monthlyApplication&&row.firstUseDateCheck===true,applicationReadiness:customerReadiness(row.applicationReadiness),orderReadiness:customerReadiness(row.orderReadiness),
    coverImageUrl:catalogCoverUrl(row.coverImageUrl,apiBase),sceneDailyRentText:row.sceneDailyRentFen==null?'':money(row.sceneDailyRentFen),sceneModelCards};
}
function requestView(row) {
  check(row && hasText(row.id) && revision(row.revision) && Object.prototype.hasOwnProperty.call(states,row.status) && date(row.requestedStartDate) && typeof row.canCancel==='boolean');
  const terms=snapshot(row.offerSnapshot), app=row.application;
  if(terms.billingPolicy)check(row.requestedMonths===terms.months);
  else if(terms.segmented)check(positive(row.requestedMonths)&&row.requestedMonths<=terms.months);
  ready(row.orderReadiness);
  if (row.status==='FIRST_VEHICLE_CONFIRMED') {
    check(hasText(row.applicationId) && app?.id===row.applicationId && revision(app.revision) && ['SUBMITTED','IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION','FINAL_PLAN_CONFIRMED','REJECTED','CANCELLED'].includes(app.status) && hasText(app.statusText));
    if(app.vehicle) check(hasText(app.vehicle.id) && hasText(app.vehicle.title));
    if(app.order) check(hasText(app.order.id) && app.order.applicationId===app.id && hasText(app.order.status));
    if(app.finalPlan) check(hasText(app.finalPlan.id) && revision(app.finalPlan.revision));
  } else check(app===null && row.applicationId===null);
  check(!row.canCancel || (!app && ['SUBMITTED','IN_REVIEW'].includes(row.status)));
  return {...row,terms,orderReadiness:customerReadiness(row.orderReadiness,true),statusText:app?.statusText||states[row.status],closed:['REJECTED','CANCELLED'].includes(app?.status||row.status)};
}
function submitBody(input) {
  const c=input?.consents;
  if (!hasText(input?.offerVersionId)||!date(input.requestedStartDate)||!Array.isArray(c)||c.length!==1||!hasText(c[0]?.documentId)||!positive(c[0].version)) throw failure('VALIDATION','请选择起租日期并阅读同意当前申请说明。');
  if(input.subscriptionMonths!==undefined||input.billingPolicy!==undefined||input.offerSnapshotHash!==undefined){
    if(input.billingPolicy!==monthlyPolicy||!validPeriod(input.subscriptionMonths)||input.requestedMonths!==undefined||!hash(input.offerSnapshotHash))
      throw failure('VALIDATION','请重新选择订阅周期并核对月付方案。');
    return {revision:0,offerVersionId:input.offerVersionId,requestedStartDate:input.requestedStartDate,subscriptionMonths:input.subscriptionMonths,billingPolicy:monthlyPolicy,offerSnapshotHash:input.offerSnapshotHash,consents:[{documentId:c[0].documentId,version:c[0].version}]};
  }
  if(input.requestedMonths!==undefined&&(!positive(input.requestedMonths)||input.requestedMonths>12))throw failure('VALIDATION','请选择有效的本次用车月数。');
  return {revision:0,offerVersionId:input.offerVersionId,requestedStartDate:input.requestedStartDate,...(input.requestedMonths===undefined?{}:{requestedMonths:input.requestedMonths}),consents:[{documentId:c[0].documentId,version:c[0].version}]};
}
function sameTerm(row,body) {
  if(body.billingPolicy===monthlyPolicy)return row.terms.billingPolicy===monthlyPolicy && row.requestedMonths===body.subscriptionMonths && row.terms.baseOfferSnapshotHash===body.offerSnapshotHash;
  return !row.terms.billingPolicy && (!row.terms.segmented||row.requestedMonths===body.requestedMonths);
}
function sceneTransport(config, request, platform, suffix) {
  const storage=config.storageKey+suffix, running=new Set();
  const session=()=>{const s=platform.getStorageSync(config.storageKey);return s?.token && hasText(s.customer?.id) && Date.parse(s.expiresAt)>Date.now()?s:null;};
  const owner=()=>{const s=session();return s?JSON.stringify([s.customer.id,s.token]):null;};
  function journal() {
    const old=platform.getStorageSync(storage), current=owner();
    if(old && old.owner===current && current) return old;
    if(old) platform.removeStorageSync(storage);
    return {owner:current,commands:{}};
  }
  function save(key,value) {
    const j=journal();
    if(value) j.commands[key]=value;else delete j.commands[key];
    if(Object.keys(j.commands).length) platform.setStorageSync(storage,j);else platform.removeStorageSync(storage);
  }
  function assertOwner(stamp) {if(stamp!==owner()) throw failure('SESSION_CHANGED','登录账户已变化，请重新读取。');}
  async function call(method,path,data,auth=true) {
    const s=auth?session():null,stamp=owner();
    if(auth&&!s) throw failure('AUTH_REQUIRED','请先登录。');
    const r=await new Promise((resolve,reject)=>request({method,url:config.apiBase+'/api'+path,data,timeout:config.requestTimeout||15000,header:s?{Authorization:'Bearer '+s.token}:{},success:resolve,fail:()=>reject(failure('NETWORK','网络连接中断，请重试。'))}));
    if(auth) assertOwner(stamp);
    if(r.statusCode>=200&&r.statusCode<300) return r.data;
    if(auth&&r.statusCode===401) platform.removeStorageSync(config.storageKey);
    throw Object.assign(failure(r.data?.error?.code||'REQUEST_FAILED',r.data?.error?.message||'服务暂时无法读取，请重试。'),{statusCode:r.statusCode});
  }
  return {running,owner,customerId:()=>session()?.customer.id,journal,save,assertOwner,call};
}
function createMainCarApi(config, request, platform) {
  const {running,owner,journal,save,assertOwner,call}=sceneTransport(config,request,platform,':maincar');
  const viewOffer = row => offerView(row,config.apiBase);
  async function list(path,page,view,auth) {
    const result=await call('GET',path,{page,pageSize:20},auth);
    check(result?.page===page && result.pageSize===20 && revision(result.total) && Array.isArray(result.items) && result.items.length<=20);
    return {...result,items:result.items.map(view)};
  }
  async function getMainCarOffer(id) {
    const stamp=owner(), row=viewOffer(await call('GET',offers+'/'+pathId(id),undefined,false));check(row.id===id);
    const cmd=journal().commands.submit;
    if(owner()===stamp && cmd?.phase==='refresh' && cmd.body.offerVersionId===id) save('submit',null);
    return row;
  }
  async function checkMainCarFirstUse(id,requestedStartDate,offerSnapshotHash) {
    check(date(requestedStartDate)&&hash(offerSnapshotHash));
    const row=await call('GET',offers+'/'+pathId(id)+'/first-use-availability',{requestedStartDate,offerSnapshotHash},false);
    check(row?.offerVersionId===id&&row.offerSnapshotHash===offerSnapshotHash&&row.requestedStartDate===requestedStartDate&&typeof row.available==='boolean');
    return row.available;
  }
  async function getMainCarRequest(id) {
    const stamp=owner(),row=requestView(await call('GET',requests+'/'+pathId(id)));assertOwner(stamp);check(row.id===id);
    const key='cancel:'+id,cmd=journal().commands[key];
    if(cmd?.phase==='refresh') save(key,null);
    return row;
  }
  async function command(key,makeBody,path) {
    const stamp=owner();if(!stamp) throw failure('AUTH_REQUIRED','请先登录。');
    const lease=stamp+':'+key;
    if(running.has(lease)) throw failure('BUSY','请求处理中。');
    let cmd=journal().commands[key];
    if(cmd?.phase==='refresh') throw failure('REFRESH_REQUIRED','来源已变化，请刷新后重新核对。');
    if(!cmd) {
      cmd={phase:'unknown',body:{...makeBody(),idempotencyKey:'maincar-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};
      save(key,cmd);
    }
    running.add(lease);
    try {
      if(cmd.phase==='unknown') {
        let result;
        try { result=await call('POST',path,cmd.body); }
        catch(e) {
          if(owner()===stamp && e.statusCode>=400 && e.statusCode<500 && ![408,429].includes(e.statusCode)) save(key,{...cmd,phase:'refresh'});
          throw e;
        }
        assertOwner(stamp);
        const receipt=requestView(result);
        check(key==='submit'?receipt.terms.offerVersionId===cmd.body.offerVersionId && receipt.requestedStartDate===cmd.body.requestedStartDate && sameTerm(receipt,cmd.body):receipt.id===key.slice(7) && receipt.status==='CANCELLED' && receipt.revision>cmd.body.revision);
        cmd={...cmd,phase:'readback',id:receipt.id,minRevision:receipt.revision,sourceHash:receipt.terms.snapshotHash};save(key,cmd);
      }
      const row=await getMainCarRequest(cmd.id);assertOwner(stamp);
      check(row.revision>=cmd.minRevision && row.terms.snapshotHash===cmd.sourceHash && (key==='submit'?sameTerm(row,cmd.body)&&row.requestedStartDate===cmd.body.requestedStartDate:row.status==='CANCELLED'));
      save(key,null);return row;
    } finally { running.delete(lease); }
  }
  return {
    getMainCarOffers:(page=1)=>list(offers,page,viewOffer,false),getMainCarOffer,checkMainCarFirstUse,
    getMainCarRequests:(page=1)=>list(requests,page,requestView,true),getMainCarRequest,
    mainCarPending:key=>journal().commands[key]||null,
    submitMainCar:input=>command('submit',()=>submitBody(input),requests),
    cancelMainCar:(id,rev,reason)=>command('cancel:'+id,()=>{
      if(!revision(rev)||!hasText(reason)||reason.trim().length>1000) throw failure('VALIDATION','请填写取消原因并核对当前版本。');
      return {revision:rev,reason:reason.trim()};
    },requests+'/'+pathId(id)+'/cancel')
  };
}
module.exports={offerView,requestView,createMainCarApi,sceneTransport,customerReason};
