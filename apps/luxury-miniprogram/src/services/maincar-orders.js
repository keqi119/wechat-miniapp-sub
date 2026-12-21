const {sceneTransport,customerReason}=require('./maincar');
const {catalogCoverUrl}=require('./luxury-media');
const root='/customer/luxury/maincar-orders';
const orderId=id=>typeof id==='string'&&/^MC\d{8}[A-F0-9]{16}$/.test(id);
const checksum=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const key=()=>['mc',Date.now().toString(36),Math.random().toString(36).slice(2),Math.random().toString(36).slice(2)].join('-');
const amount=n=>Number.isSafeInteger(n)&&n>=0;
const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function check(value,message='订单信息已更新，请重新核对。'){
 if(!value)throw Object.assign(Error(message),{code:'ORDER_DATA'});
}
function validateFees(f){
 check(f&&amount(f.monthlyFen)&&f.monthlyFen>0&&amount(f.depositFen)&&f.monthlyFen+f.depositFen===f.totalFen&&f.totalFen<=2147483647);
}
function coveragePeriod(day,range){
 // Older offers only provide nominal service dates. Never convert those
 // calendar labels to an invented handover time.
 if(range===undefined)return '';
 const start=Date.parse(range?.startsAt),end=Date.parse(range?.endsAt);
 check(Number.isFinite(start)&&Number.isFinite(end)&&end-start===30*86400000&&
  [range.startsAt,range.endsAt].every(v=>typeof v==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(v)));
 const local=ms=>new Date(ms+8*3600000).toISOString().slice(0,19).replace('T',' ');
 check(local(start).slice(0,10)===day);
 return local(start)+' 至 '+local(end);
}
function validateView(offer,months,day,data){
 check(data&&validDay(day)&&data.requestedStartDate===day&&data.subscriptionMonths===months&&[3,6,12].includes(months));
 const price=offer.termPrices.find(v=>v.months===months);
 validateFees(data.fees);
 check(price&&price.monthlyFeeAmount===data.fees.monthlyFen&&price.depositAmount===data.fees.depositFen,'费用有变化，请返回订阅方案重新核对。');
 check(Array.isArray(data.items)&&Array.isArray(data.blockers)&&typeof data.canSubmit==='boolean');
 if(!data.canSubmit)return;
 check(amount(data.minimumFeeFen)&&data.minimumFeeFen===3*data.fees.monthlyFen&&
    amount(data.firstMonthKm)&&data.firstMonthKm>0&&amount(data.excessKmFen));
 for(const {insurance:v} of data.items){
  check(v?.startDay===day&&validDay(v.throughDay)&&Date.parse(v.throughDay)-Date.parse(day)===29*86400000&&
   Array.isArray(v.lines)&&v.lines.every(line=>typeof line?.insurer==='string'&&line.insurer.trim()&&
    Array.isArray(line.kinds)&&line.kinds.length&&line.kinds.every(k=>k==='交强险'||k==='商业险'))&&
   ['交强险','商业险'].every(kind=>v.lines.some(line=>line.kinds.includes(kind))));
 }
 check(!data.blockers.length&&data.items.length&&data.notice?.id&&data.credit?.id&&
    checksum(data.notice.contentHash)&&checksum(data.credit.contentHash)&&
    [data.reviewHours,data.signingHours].every(n=>Number.isInteger(n)&&n>0&&n<=720));
}
function createMainCarOrdersApi(config,request,platform){
 const io=sceneTransport(config,request,platform,':main-orders');
 const {running,owner,save,call,assertOwner}=io;
 function vehicle(row){
  check(row?.id&&Number.isInteger(row.year)&&Array.isArray(row.photos));
  return {...row,photos:row.photos.map(s=>catalogCoverUrl(s,config.apiBase)).filter(Boolean)};
 }
 function record(row,id){
  check(orderId(row?.id)&&row.id===row.number&&(!id||id===row.id)&&(!row.orderId||row.orderId===row.id)&&row.phase&&row.label&&amount(row.revision));
  validateFees(row.fees);
  return {...row,vehicle:vehicle(row.vehicle)};
 }
 async function mainCarVehicles(offer,months,day){
  check(offer?.id&&checksum(offer.snapshotHash)&&[3,6,12].includes(months)&&validDay(day));
  const params={offerVersionId:offer.id,offerSnapshotHash:offer.snapshotHash,subscriptionMonths:months,requestedStartDate:day};
  const q=Object.keys(params).map(k=>k+'='+encodeURIComponent(params[k])).join('&');
  const data=await call('GET',root+'/vehicles?'+q);
  validateView(offer,months,day,data);
  check(data.transactionsEnabled===undefined||typeof data.transactionsEnabled==='boolean');
  const blockers=[...new Set(data.blockers.map(message=>customerReason(message)))];
  if(!data.canSubmit&&!blockers.length)blockers.push('车辆交付条件待核实。');
  return {...data,coveragePeriod:coveragePeriod(day,data.coverageWindow),blockers,items:data.items.map(v=>{check(checksum(v.selectionHash)&&v.availableDate===day&&checksum(v.sharing?.lessorHash)&&checksum(v.sharing?.noticeHash));return vehicle(v);})};
 }
 const pendingMainCarOrder=()=>io.journal().commands.place||null;
 async function exclusive(name,action){
  const stamp=owner();check(stamp,'请先登录。');
  check(!running.has(name),'正在处理，请稍候。');
  running.add(name);
  try{return await action(stamp);}finally{running.delete(name);}
 }
 function send(body){
  return exclusive('place',async stamp=>{
   save('place',body);
   try{
    const r=await call('POST',root,body);
    check(orderId(r?.id)&&r.id===r.number&&r.phase==='PENDING_REVIEW');
    assertOwner(stamp);save('place',null);return r;
   }catch(e){
    if(owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode))save('place',null);
    throw e;
   }
  });
 }
 async function placeMainCarOrder(offer,view,vehicleId,consent){
  check(!pendingMainCarOrder(),'上一次提交结果待核对，请先查看订单。');
  validateView(offer,view.subscriptionMonths,view.requestedStartDate,view);
  const v=view.items.find(item=>item.id===vehicleId);
  check(view.canSubmit&&v&&v.availableDate===view.requestedStartDate&&checksum(v.selectionHash)&&consent?.notice===true&&consent.sharing===true&&
   ['ACCEPT','DECLINE'].includes(consent.credit),'请核对所选车辆、须知和各项授权。');
  return send({offerVersionId:offer.id,offerSnapshotHash:offer.snapshotHash,subscriptionMonths:view.subscriptionMonths,requestedStartDate:view.requestedStartDate,
    vehicleId,selectionHash:v.selectionHash,revision:0,idempotencyKey:key(),
    consents:[{documentId:view.notice.id,version:view.notice.version}],
    ownerSharing:{accepted:true,lessorHash:v.sharing.lessorHash,noticeHash:v.sharing.noticeHash},
    credit:{documentId:view.credit.id,version:view.credit.version,decision:consent.credit}});
 }
 async function retryMainCarOrder(){
  const body=pendingMainCarOrder();check(body?.idempotencyKey,'没有待确认的提交。');return send(body);
 }
 async function getCreditAuthorizations(page=1){
  check(Number.isSafeInteger(page)&&page>=1);
  const r=await call('GET',root+'/credit-authorizations?page='+page);
  check(Array.isArray(r?.items)&&r.items.length<=15&&amount(r.total)&&r.page===page);
  const items=r.items.map(row=>{
   check(orderId(row?.id)&&amount(row.revision)&&typeof row.canAuthorize==='boolean'&&
    ['ACCEPT','DECLINE','WITHDRAW'].includes(row.creditDecision)&&
    (row.creditDecision!=='ACCEPT'||!row.canAuthorize)&&typeof row.credit?.documentId==='string'&&row.credit.documentId&&
    Number.isSafeInteger(row.credit.version)&&row.credit.version>0&&typeof row.model==='string'&&
    Number.isFinite(Date.parse(row.createdAt)));
   const {id,revision,model,createdAt,creditDecision,acceptedAt,withdrawnAt,canAuthorize}=row;
   const {documentId,version}=row.credit;
   return {id,revision,model,createdAt,creditDecision,acceptedAt,withdrawnAt,canAuthorize,credit:{documentId,version}};
  });
  check(new Set(items.map(v=>v.id)).size===items.length);
  return {items,page,total:r.total};
 }
 async function getMainCarOrders(page=1){
  check(Number.isSafeInteger(page)&&page>=1);
  const r=await call('GET',root+'?page='+page+'&pageSize=15');
  check(Array.isArray(r?.items)&&amount(r.total)&&r.page===page);
  return {...r,items:r.items.map(item=>record(item))};
 }
 async function getMainCarOrder(id){check(orderId(id));return record(await call('GET',root+'/'+id),id);}
 async function updateMainCarOrder(row,action,extra={}){
  check(orderId(row?.id)&&['credit','cancel','resubmit'].includes(action));
  return exclusive(row.id,async()=>{
   const r=await call('POST',root+'/'+row.id+'/'+action,{...extra,revision:row.revision,idempotencyKey:key()});
   check(r?.id===row.id);return r;
  });
 }
 async function payMainCarInitial(row){
  check(orderId(row?.id)&&row.phase==='PENDING_PAYMENT'&&row.orderId===row.id&&!row.issue);
  validateFees(row.fees);
  return exclusive(row.id,async stamp=>{
   const token=await call('POST',root+'/'+row.id+'/initial-payment',{idempotencyKey:key(),totalFen:row.fees.totalFen});
   const fields=['nonceStr','timeStamp','signType','package','paySign'];
   check(token?.paymentId&&token.signType==='RSA'&&fields.every(k=>typeof token[k]==='string'&&token[k]),'微信支付参数暂未就绪。');
   assertOwner(stamp);
   const params={};fields.forEach(k=>{params[k]=token[k];});
   const outcome=await new Promise(resolve=>platform.requestPayment({...params,success:()=>resolve('RETURNED'),fail:e=>resolve(/cancel/.test(e?.errMsg)?'CANCELLED':'UNKNOWN')}));
   assertOwner(stamp);
   const event=await call('GET','/customer/payments/'+encodeURIComponent(token.paymentId));
   check(event?.id===token.paymentId&&typeof event.status==='string','支付结果核对中，请稍后查看订单。');
   return {status:event.status,outcome};
  });
 }
 return {mainCarVehicles,pendingMainCarOrder,placeMainCarOrder,retryMainCarOrder,getCreditAuthorizations,getMainCarOrders,getMainCarOrder,updateMainCarOrder,payMainCarInitial};
}
module.exports={createMainCarOrdersApi};
