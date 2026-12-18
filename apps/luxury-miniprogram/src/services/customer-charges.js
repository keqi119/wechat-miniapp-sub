const {sceneTransport}=require('./maincar');
const text=v=>typeof v==='string'&&!!v.trim(),amount=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647,digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function check(v,message='费用或收车资料与本单不一致，请重新读取。'){if(!v)throw Object.assign(Error(message),{code:'CUSTOMER_CHARGE_SOURCE'});}
const money=v=>{check(amount(v));return '¥'+(v/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});};
const time=v=>{check(Number.isFinite(Date.parse(v)));return new Date(Date.parse(v)+8*3600000).toISOString().slice(0,16).replace('T',' ');};
const mimes=['image/jpeg','image/png','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','video/mp4'];
function customerChargesView(raw,orderId){
 check(raw?.orderId===orderId&&Array.isArray(raw.items));const seen=new Set();
 const items=raw.items.map(r=>{
  check(r?.orderId===orderId&&text(r.id)&&!seen.has(r.id)&&amount(r.revision)&&digest(r.sourceHash)&&['ACCIDENT','SERIOUS_BREACH'].includes(r.kind)&&['PROPOSED','REVIEWED','READY','EXECUTED'].includes(r.status)&&amount(r.amount)&&Array.isArray(r.evidence));seen.add(r.id);
  const c=r.calculation;check(c&&amount(c.amount));let formulaText,calculationRows,offlineText='';
  const signedDeposit=r.kind==='SERIOUS_BREACH'&&c.basis==='R4_SIGNED_DEPOSIT';
  if(!signedDeposit)check(c.basis===undefined&&c.depositAmount===undefined);
  if(r.kind==='ACCIDENT'){
   check(['ACCELERATED_DEPRECIATION','REPLACEMENT_LOSS'].includes(c.kind)&&amount(c.assessmentAmount)&&c.assessmentAmount>0&&c.rateBasisPoints===3000&&amount(c.grossAmount)&&c.grossAmount===Math.floor((c.assessmentAmount*3000+5000)/10000)&&amount(c.sameLossRecoveredAmount)&&c.sameLossRecoveredAmount<=c.grossAmount&&c.amount===c.grossAmount-c.sameLossRecoveredAmount&&['CONFIRMED','DISPUTED'].includes(r.offlineHandling?.status));
   formulaText='本次有责事故定损金额 × 30% − 同项已获赔偿。加速折旧费与全损重置损失互不叠加。';
   calculationRows=[{label:'定损金额',value:money(c.assessmentAmount)},{label:'按30%核算',value:money(c.grossAmount)},{label:'同项已获赔偿',value:money(c.sameLossRecoveredAmount)}];offlineText=(r.offlineHandling.status==='CONFIRMED'?'线下已确认':'线下存在争议，待核定')+' · '+time(r.offlineHandling.handledAt);
  }else if(signedDeposit){
   check(amount(c.depositAmount)&&c.depositAmount>0&&c.amount===c.depositAmount&&c.months===undefined&&c.monthlyFeeAmount===undefined);
   // A reviewed resolution can reduce the final amount without changing the signed basis.
   const resolution=r.resolution;
   if(resolution?.reviewedAt!=null){
    check(text(resolution.reviewedAt)&&Number.isFinite(Date.parse(resolution.reviewedAt))&&resolution.amount===r.amount);
   }else check(r.amount===c.amount);
   formulaText='按合同载明的履约保证金核定。同一损失或同一未履行部分不重复收取。';
   calculationRows=[{label:'签约履约保证金',value:money(c.depositAmount)}];
  }else{check(amount(c.monthlyFeeAmount)&&c.monthlyFeeAmount>0&&c.months===2&&c.amount===c.monthlyFeeAmount*2);formulaText='两个锁定主驾月费。与普通提前解约补偿、未履行最低承诺费用不重复收取。';calculationRows=[{label:'锁定主驾月费',value:money(c.monthlyFeeAmount)},{label:'约定月份',value:'2 个月'}];}
  check(r.amount<=c.amount&&(!r.billId||text(r.billId))&&(!r.customerDecision||['ACCEPTED','OBJECTED'].includes(r.customerDecision)));
  const files=new Map();for(const f of r.evidence){check(text(f?.id));const prior=files.get(f.id);check(!prior||prior.mimeType===f.mimeType);files.set(f.id,{id:f.id,name:f.name||'核定依据',mimeType:f.mimeType,canOpen:mimes.includes(f.mimeType)});}
  return{id:r.id,orderId,kind:r.kind,revision:r.revision,sourceHash:r.sourceHash,status:r.status,title:signedDeposit?'严重违约履约保证金扣收':r.title|| (r.kind==='SERIOUS_BREACH'?'严重违约违约金':c.kind==='REPLACEMENT_LOSS'?'全损车辆重置损失':'有责事故加速折旧费'),amount:r.amount,amountText:money(r.amount),calculationRows,formulaText,offlineText,offlineNote:r.offlineHandling?.note||'',note:r.note||'',billId:r.status==='EXECUTED'?r.billId||null:null,evidence:[...files.values()],customerDecision:r.customerDecision||null,customerReason:r.customerReason||'',responseText:r.customerDecision==='ACCEPTED'?'已确认本版费用':r.customerDecision==='OBJECTED'?'已提交异议':'',canRespond:r.kind==='SERIOUS_BREACH'&&r.status==='REVIEWED'&&r.canRespond===true,statusText:({PROPOSED:'待独立复核',REVIEWED:r.kind==='ACCIDENT'?'线下核定待完成':'待核对费用或提出异议',READY:'费用依据已核定',EXECUTED:'已生成核定账单'})[r.status],resolutionText:r.resolution?(r.resolution.reviewedAt?'解决依据已核验':'解决依据待核验')+' · '+r.resolution.reference:''};
 });return {orderId,items};
}
function recoveriesView(raw,orderId){check(raw?.orderId===orderId&&Array.isArray(raw.items));const seen=new Set();return {orderId,items:raw.items.map(r=>{check(r?.orderId===orderId&&text(r.id)&&!seen.has(r.id)&&text(r.segmentId)&&text(r.handoverId)&&text(r.terminationId)&&amount(r.revision)&&digest(r.sourceHash)&&['PROPOSED','COMPLETED'].includes(r.status)&&amount(r.readingKm));seen.add(r.id);return{id:r.id,orderId,segmentId:r.segmentId,handoverId:r.handoverId,status:r.status,receivedText:time(r.receivedAt),readingKm:r.readingKm,statusText:r.status==='COMPLETED'?'收回事实已独立核验':'收回事实待独立核验',reviewedText:r.reviewedAt?time(r.reviewedAt):''};})};}
function createCustomerChargesApi(config,request,platform){
 const t=sceneTransport(config,request,platform,':customer-charges'),uri=v=>{check(text(v));return encodeURIComponent(v);},path=o=>'/customer/luxury/subscriptions/'+uri(o),charges=o=>path(o)+'/customer-charges';
 async function getLuxuryCustomerCharges(orderId){const stamp=t.owner(),r=customerChargesView(await t.call('GET',charges(orderId)),orderId);t.assertOwner(stamp);return r;}
 async function getLuxuryRecoveries(orderId){const stamp=t.owner(),r=recoveriesView(await t.call('GET',path(orderId)+'/recoveries'),orderId);t.assertOwner(stamp);return r;}
 async function respondLuxuryCharge(orderId,row,decision,reason){
  const stamp=t.owner(),lease=stamp+':'+orderId;check(!!stamp&&!t.running.has(lease),'请先登录并等待上次请求完成。');let c=t.journal().commands[orderId];if(c?.phase==='refresh')throw Error('费用来源已变化，请重新读取本单。');
  if(!c){check(row?.orderId===orderId&&row.kind==='SERIOUS_BREACH'&&row.canRespond===true&&row.status==='REVIEWED'&&text(row.id)&&amount(row.revision)&&digest(row.sourceHash),'请先核对可回应的本单严重违约费用。');check(['ACCEPTED','OBJECTED'].includes(decision)&&text(reason)&&reason.trim().length<=2000,'请填写确认或异议说明。');c={phase:'unknown',orderId,id:row.id,kind:'SERIOUS_BREACH',body:{revision:row.revision,sourceHash:row.sourceHash,decision,reason:reason.trim(),idempotencyKey:'charge-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};t.save(orderId,c);}
  check(c.orderId===orderId&&c.kind==='SERIOUS_BREACH');const verified=r=>{check(r?.orderId===orderId&&r.id===c.id&&r.kind==='SERIOUS_BREACH'&&r.sourceHash===c.body.sourceHash&&r.revision>c.body.revision&&r.customerDecision===c.body.decision&&r.customerReason===c.body.reason);};
  t.running.add(lease);try{
   if(c.phase==='unknown'){let receipt;try{receipt=await t.call('POST',charges(orderId)+'/'+uri(c.id)+'/respond',c.body);}catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode))t.save(orderId,{...c,phase:'refresh'});throw e;}t.assertOwner(stamp);verified(receipt);c={...c,phase:'readback',minRevision:receipt.revision};t.save(orderId,c);}
   const result=await getLuxuryCustomerCharges(orderId);t.assertOwner(stamp);const fresh=result.items.find(r=>r.id===c.id);verified(fresh);check(fresh.revision>=c.minRevision);t.save(orderId,null);return result;
  }finally{t.running.delete(lease);}
 }
 async function openLuxuryChargeEvidence(orderId,id,fileId){
  const stamp=t.owner(),view=await getLuxuryCustomerCharges(orderId);t.assertOwner(stamp);const file=view.items.find(r=>r.id===id)?.evidence.find(f=>f.id===fileId);check(file?.canOpen,'核定依据的格式尚未核实。');
  const native=(name,input)=>new Promise((resolve,reject)=>{check(typeof platform[name]==='function','当前微信版本暂不支持打开此类依据。');platform[name]({...input,success:resolve,fail:()=>reject(Error('核定依据暂时无法打开，请重试。'))});});
  const session=platform.getStorageSync(config.storageKey),result=await native('downloadFile',{url:config.apiBase+'/api'+charges(orderId)+'/'+uri(id)+'/files/'+uri(fileId),header:{Authorization:'Bearer '+session.token,'X-Miniapp-Appid':config.appId},timeout:60000});t.assertOwner(stamp);
  if(result.statusCode===401){platform.removeStorageSync(config.storageKey);throw Object.assign(Error('登录已失效，请重新登录。'),{statusCode:401});}check(result.statusCode===200&&text(result.tempFilePath),'核定依据下载未完成。');
  const mime=result.header?.['content-type']||result.header?.['Content-Type'];check(!mime||mime.split(';')[0]===file.mimeType,'核定依据格式与登记不符。');
  return file.mimeType.startsWith('image/')?native('previewImage',{current:result.tempFilePath,urls:[result.tempFilePath]}):file.mimeType==='video/mp4'?native('previewMedia',{sources:[{url:result.tempFilePath,type:'video'}]}):native('openDocument',{filePath:result.tempFilePath,fileType:file.mimeType==='application/pdf'?'pdf':'docx',showMenu:false});
 }
 return{getLuxuryCustomerCharges,getLuxuryRecoveries,respondLuxuryCharge,openLuxuryChargeEvidence,luxuryChargePending:id=>t.journal().commands[id]||null,refreshLuxuryCustomerCharges:async id=>{const r=await getLuxuryCustomerCharges(id);if(t.journal().commands[id]?.phase==='refresh')t.save(id,null);return r;}};
}
module.exports={customerChargesView,recoveriesView,createCustomerChargesApi};
