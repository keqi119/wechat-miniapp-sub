const {sceneTransport}=require('./maincar');
const {sha256,shanghai}=require('./blind-box-requests');
const text=value=>typeof value==='string' && value.trim().length>0;
function check(value){if(!value)throw Error('本次配车披露资料不完整或已变化，请重新读取。');}
function id(value){check(text(value)&&value.length<=128);return encodeURIComponent(value);}
function time(value){const t=Date.parse(value);check(Number.isFinite(t));return shanghai(t);}
const types={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'};
function disclosureView(row,orderId,allocationId){
 check(row?.allocationId===allocationId && row.orderId===orderId && sha256(row.fingerprint) &&
  [row.vin,row.plate,row.model,row.condition,row.lessorName,row.scope].every(text) && Number.isInteger(row.year) &&
  Array.isArray(row.policies) && row.policies.length);
 const policies=policyRows(row.policies);
 return {orderId,allocationId,vin:row.vin,plate:row.plate,model:row.model,year:row.year,condition:row.condition,lessorName:row.lessorName,
  scope:row.scope,policies,fingerprint:row.fingerprint,receiptText:row.receiptAt?time(row.receiptAt):''};
}
function policyRows(policies){
 check(Array.isArray(policies)&&policies.length);
 return policies.map(policy=>{
  check(text(policy.id)&&text(policy.insurer)&&text(policy.number)&&Array.isArray(policy.coverage)&&Array.isArray(policy.files)&&policy.files.length);
  const files=policy.files.map(file=>{check(text(file.id)&&text(file.name)&&sha256(file.sha256));return {id:file.id,name:file.name,mimeType:file.mimeType};});
  const coverage=policy.coverage.map(item=>[item?.label||item?.name||item?.code,item?.deductible,item?.terms].filter(text).join(' · ')).filter(Boolean);
  return {id:policy.id,insurer:policy.insurer,number:policy.number,startText:time(policy.start),endText:time(policy.end),terms:policy.terms,coverage,files};
 });
}
function createDisclosureApi(config,request,platform){
 const t=sceneTransport(config,request,platform,':blind-box-allocations');
 const base=a=>'/customer/luxury/blind-box/allocations/'+id(a);
 const native=(name,args)=>new Promise((resolve,reject)=>platform[name]({...args,success:resolve,fail:()=>reject(Error('文件暂时无法打开，请重试。'))}));
 async function getAllocationDisclosure(orderId,a){return disclosureView(await t.call('GET',base(a)+'/disclosure'),orderId,a);}
 async function acknowledgeAllocationDisclosure(a,fingerprint){
  check(sha256(fingerprint));
  const response=await t.call('POST',base(a)+'/acknowledge-disclosure',{acknowledged:true,fingerprint});
  return time(response?.receiptAt);
 }
 function path(v){
  const {orderId:o,designationId:d,offerId:q}=v;
  check([o,d,q].every(s=>text(s)&&/^[\w-]{1,128}$/.test(s)));
  return '/customer/luxury/blind-box/orders/'+o+'/designations/'+d+'/offers/'+q+'/disclosure';
 }
 async function getDesignationDisclosure(v){
  const r=await t.call('GET',path(v));
  check(path(r)===path(v)&&sha256(r.fingerprint));
  return r;
 }
 async function getDesignationSigning(v){
  check(sha256(v.fingerprint));
  const row=await t.call('GET',path(v).replace(/\/disclosure$/,'/signing'));
  check(row&&path(row)===path(v)&&row.fingerprint===v.fingerprint);
  return row;
 }
 async function checkoutDesignation(v,s){
  check(sha256(v.fingerprint)&&s?.canPay===true&&s.ready===true&&typeof s.id==='string'&&/^[\w-]{1,128}$/.test(s.id));
  const body={signingId:s.id,fingerprint:v.fingerprint,idempotencyKey:'exchange-'+v.fingerprint};
  return t.call('POST',path(v).replace(/\/disclosure$/,'/checkout'),body);
 }
 async function acknowledgeDesignation(v){
  check(sha256(v.fingerprint));
  const r=await t.call('POST',path(v)+'/receipt',{acknowledged:true,reviewedQuote:true,fingerprint:v.fingerprint});
  check(r?.fingerprint===v.fingerprint&&text(r.receiptAt));return r.receiptAt;
 }
 function openDesignationPolicy(v,id){
  return openPolicy(v,id,()=>getDesignationDisclosure(v),path(v),'?fingerprint='+v.fingerprint);
 }
 function openAllocationPolicy(v,id){
  return openPolicy(v,id,()=>getAllocationDisclosure(v.orderId,v.allocationId),base(v.allocationId)+'/disclosure','');
 }
 async function openPolicy(view,fileId,read,path,query){
  const stamp=t.owner();check(stamp&&sha256(view.fingerprint)&&text(fileId)&&/^[\w-]{1,128}$/.test(fileId));
  const latest=await read();
  t.assertOwner(stamp);check(latest.fingerprint===view.fingerprint);
  const file=latest.policies.flatMap(p=>p.files).find(f=>f.id===fileId);
  check(file&&Object.hasOwn(types,file.mimeType));
  const session=platform.getStorageSync(config.storageKey);
  const result=await native('downloadFile',{url:config.apiBase+'/api'+path+'/files/'+id(file.id)+query,
   header:{Authorization:'Bearer '+session.token,'X-Miniapp-Appid':config.appId},timeout:60000});
  t.assertOwner(stamp);
  if(result.statusCode===401){platform.removeStorageSync(config.storageKey);throw Error('登录已过期，请重新登录。');}
  const mime=result.header?.['content-type']||result.header?.['Content-Type'];
  check(result.statusCode===200&&text(result.tempFilePath)&&(!mime||mime.split(';')[0]===file.mimeType));
  return file.mimeType.startsWith('image/')?native('previewImage',{urls:[result.tempFilePath],current:result.tempFilePath}):
   native('openDocument',{filePath:result.tempFilePath,fileType:types[file.mimeType],showMenu:false});
 }
 return {getAllocationDisclosure,acknowledgeAllocationDisclosure,openAllocationPolicy,getDesignationDisclosure,getDesignationSigning,checkoutDesignation,acknowledgeDesignation,openDesignationPolicy};
}
module.exports={createDisclosureApi,disclosureView,policyRows};
