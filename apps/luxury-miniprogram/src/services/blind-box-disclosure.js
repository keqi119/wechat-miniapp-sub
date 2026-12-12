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
 const policies=row.policies.map(policy=>{
  check(text(policy.id)&&text(policy.insurer)&&text(policy.number)&&Array.isArray(policy.coverage)&&Array.isArray(policy.files)&&policy.files.length);
  const files=policy.files.map(file=>{check(text(file.id)&&text(file.name)&&sha256(file.sha256));return {id:file.id,name:file.name,mimeType:file.mimeType};});
  const coverage=policy.coverage.map(item=>[item?.label||item?.name||item?.code,item?.deductible,item?.terms].filter(text).join(' · ')).filter(Boolean);
  return {id:policy.id,insurer:policy.insurer,number:policy.number,startText:time(policy.start),endText:time(policy.end),terms:policy.terms,coverage,files};
 });
 return {orderId,allocationId,vin:row.vin,plate:row.plate,model:row.model,year:row.year,condition:row.condition,lessorName:row.lessorName,
  scope:row.scope,policies,fingerprint:row.fingerprint,receiptText:row.receiptAt?time(row.receiptAt):''};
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
 async function openAllocationPolicy(view,fileId){
  const stamp=t.owner();check(stamp);
  const latest=await getAllocationDisclosure(view.orderId,view.allocationId);
  t.assertOwner(stamp);check(latest.fingerprint===view.fingerprint);
  const file=latest.policies.flatMap(p=>p.files).find(f=>f.id===fileId);
  check(file&&Object.hasOwn(types,file.mimeType));
  const session=platform.getStorageSync(config.storageKey);
  const result=await native('downloadFile',{url:config.apiBase+'/api'+base(view.allocationId)+'/disclosure/files/'+id(file.id),
   header:{Authorization:'Bearer '+session.token,'X-Miniapp-Appid':config.appId},timeout:60000});
  t.assertOwner(stamp);
  if(result.statusCode===401){platform.removeStorageSync(config.storageKey);throw Error('登录已过期，请重新登录。');}
  const mime=result.header?.['content-type']||result.header?.['Content-Type'];
  check(result.statusCode===200&&text(result.tempFilePath)&&(!mime||mime.split(';')[0]===file.mimeType));
  return file.mimeType.startsWith('image/')?native('previewImage',{urls:[result.tempFilePath],current:result.tempFilePath}):
   native('openDocument',{filePath:result.tempFilePath,fileType:types[file.mimeType],showMenu:false});
 }
 return {getAllocationDisclosure,acknowledgeAllocationDisclosure,openAllocationPolicy};
}
module.exports={createDisclosureApi,disclosureView};
