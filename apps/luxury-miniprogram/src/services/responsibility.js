const {sceneTransport}=require('./maincar');
const {accountFingerprint}=require('../utils/account-fingerprint');
const text=v=>typeof v==='string'&&!!v.trim(),count=v=>Number.isSafeInteger(v)&&v>=0,hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function check(v,message='本段责任退补来源尚未核实，请重新读取。'){if(!v)throw Error(message);}
const money=v=>'¥'+(v/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function responsibilityView(v,orderId,segmentId){
 check(v?.orderId===orderId&&v.segmentId===segmentId&&count(v.revision)&&hash(v.sourceHash)&&['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(v.reason)&&count(v.startedMonths)&&Number.isFinite(Date.parse(v.actualDeliveryAt))&&Number.isFinite(Date.parse(v.actualReturnAt))&&Array.isArray(v.bills)&&v.bills.every(b=>text(b.id)&&count(b.amount)));
 const s=v.settlement,labels={originalRentAmount:'原租金',rentReductionAmount:'核定减记租金',commitmentCreditAmount:'减免中计入最低付费承诺',retainedRentAmount:'核定保留租金',compensationAmount:'应付本人补偿'};
 if(s)check(s.orderId===orderId&&s.segmentId===segmentId&&text(s.id)&&count(s.revision)&&hash(s.sourceHash)&&s.amounts&&count(s.amounts.chargedMonths)&&Object.keys(labels).every(k=>count(s.amounts[k]))&&Array.isArray(s.evidence)&&s.evidence.every(f=>text(f.id)&&text(f.name)&&['application/pdf','image/jpeg','image/png'].includes(f.mimeType))&&(!s.recipient||hash(s.recipient.recipientHash)&&/^\*+\d{4}$/.test(s.recipient.maskedNumber)));
 return {...v,reasonText:v.reason==='PROVIDER_FAULT'?'出租方原因归还':'依法解除归还',settlement:s?{...s,statusText:({PROPOSED:'待独立复核',REVIEWED:s.customerConfirmedAt?'本人已确认，待执行':'待本人核对',EXECUTED:'已执行，退补以实际到账为准'})[s.status]||s.status,payoutStatusText:({RESERVED:'待支付补偿',RECORDED:'银行回单待独立核验',CONFIRMED:'补偿到账已核验'})[s.payoutStatus]||'',amountRows:Object.entries(labels).map(([key,label])=>({label,value:money(s.amounts[key])})),deadlineText:s.deadline?.dueAt?new Date(Date.parse(s.deadline.dueAt)+8*3600000).toISOString().slice(0,10):'确认后7个工作日，具体日期待核定'}:null};
}
function createResponsibilityApi(config,request,platform){
 const t=sceneTransport(config,request,platform,':responsibility'),bank=new Map(),uri=v=>{check(text(v));return encodeURIComponent(v);},path=(o,s)=>'/customer/luxury/subscriptions/'+uri(o)+'/segments/'+uri(s)+'/responsibility';
 async function getResponsibility(o,s){return responsibilityView(await t.call('GET',path(o,s)),o,s);}
 function pending(s){const c=t.journal().commands[s];return c?{phase:c.phase,kind:c.kind,needsAccount:c.kind==='payout-account'&&c.phase==='unknown'&&!bank.has(t.owner()+':'+s)}:null;}
 async function command(o,s,kind,settlement,input={}){
  const stamp=t.owner(),lease=stamp+':'+s;check(!!stamp&&!t.running.has(lease),'请登录并等待当前请求完成。');let c=t.journal().commands[s];if(c?.phase==='refresh')throw Error('来源已变化，请先重新核对。');
  if(!c){check(settlement?.orderId===o&&settlement.segmentId===s&&text(settlement.id)&&count(settlement.revision)&&hash(settlement.sourceHash)&&(['confirm','payout-account'].includes(kind)));check(kind==='confirm'?settlement.canConfirm:settlement.canBindAccount);c={phase:'unknown',kind,orderId:o,segmentId:s,id:settlement.id,body:{revision:settlement.revision,sourceHash:settlement.sourceHash,idempotencyKey:'responsibility-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};
   if(kind==='payout-account'){check(text(input.accountName)&&input.accountName.length<=100&&/^\d{12,30}$/.test(input.accountNumber)&&input.accepted===true,'请核对本人户名、银行卡号并明确同意用于本笔补偿。');const body={...c.body,accountName:input.accountName.trim(),accountNumber:input.accountNumber,accepted:true};c.fingerprint=accountFingerprint(body);bank.set(lease,body);}t.save(s,c);
  }
  check(c.orderId===o&&c.segmentId===s);t.running.add(lease);
  try{if(c.phase==='unknown'){let body=c.body;if(c.kind==='payout-account'){body=bank.get(lease);if(!body&&input.accepted===true&&/^\d{12,30}$/.test(input.accountNumber))body={...c.body,accountName:input.accountName?.trim(),accountNumber:input.accountNumber,accepted:true};check(body&&accountFingerprint(body)===c.fingerprint,'请重新输入同一笔收款账户资料，按原内容核对。');}
   let raw;try{raw=await t.call('POST',path(o,s)+'/'+c.kind,body);}catch(e){if(t.owner()===stamp&&e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode)){t.save(s,{...c,phase:'refresh'});bank.delete(lease);}throw e;}t.assertOwner(stamp);const row=responsibilityView(raw,o,s).settlement;check(row?.id===c.id&&row.sourceHash===c.body.sourceHash&&row.revision>c.body.revision&&(c.kind==='confirm'?!row.canConfirm:!!row.recipient));c={...c,phase:'readback',minRevision:row.revision,recipientHash:row.recipient?.recipientHash};t.save(s,c);bank.delete(lease);}
   const v=await getResponsibility(o,s);t.assertOwner(stamp);check(v.settlement?.id===c.id&&v.settlement.sourceHash===c.body.sourceHash&&v.settlement.revision>=c.minRevision&&(c.kind==='confirm'?!v.settlement.canConfirm:v.settlement.recipient?.recipientHash===c.recipientHash));t.save(s,null);return v;
  }finally{t.running.delete(lease);if(t.owner()!==stamp)bank.delete(lease);}
 }
 async function openResponsibilityEvidence(o,s,id){
  const stamp=t.owner(),v=await getResponsibility(o,s);t.assertOwner(stamp);const file=v.settlement?.evidence.find(f=>f.id===id);check(file);const session=platform.getStorageSync(config.storageKey),native=(name,args)=>new Promise((resolve,reject)=>platform[name]({...args,success:resolve,fail:()=>reject(Error('暂时无法打开本段依据，请重试。'))}));
  const result=await native('downloadFile',{url:config.apiBase+'/api'+path(o,s)+'/files/'+uri(id),header:{Authorization:'Bearer '+session.token,'X-Miniapp-Appid':config.appId},timeout:60000});t.assertOwner(stamp);if(result.statusCode===401){platform.removeStorageSync(config.storageKey);throw Object.assign(Error('登录已失效，请重新登录。'),{statusCode:401});}check(result.statusCode===200&&text(result.tempFilePath));const mime=result.header?.['content-type']||result.header?.['Content-Type'];check(!mime||mime.split(';')[0]===file.mimeType);
  return file.mimeType.startsWith('image/')?native('previewImage',{current:result.tempFilePath,urls:[result.tempFilePath]}):native('openDocument',{filePath:result.tempFilePath,showMenu:false});
 }
 return {getResponsibility,responsibilityPending:pending,responsibilityCommand:command,openResponsibilityEvidence,clearResponsibilitySecrets:()=>bank.clear(),refreshResponsibility:async(o,s)=>{const v=await getResponsibility(o,s);if(t.journal().commands[s]?.phase==='refresh')t.save(s,null);return v;}};
}
module.exports={createResponsibilityApi,responsibilityView};
