const {createTransport}=require('../../services/luxury');
const {sceneTransport}=require('../../services/maincar');
const {read}=require('./model');
const {id}=require('../request/model');
function check(ok){if(!ok)throw Error('请刷新本次结算记录后重试。');}
function path(s){
 check(id(s.orderId)&&id(s.designationId));
 return '/customer/luxury/blind-box/orders/'+s.orderId+'/designations/'+s.designationId+'/settlements';
}
function create(config,platform){
 const transport=createTransport(config,platform);
 const t=sceneTransport(config,transport.request,platform,':designation-settlement');
 const load=async scope=>read(await t.call('GET',path(scope)),scope);
 async function send(scope,v,cmd,note,key,owner){
  t.assertOwner(owner);
  check(owner&&id(v.paymentId)&&(cmd==='request'&&v.canRequest||cmd==='opinion'&&v.canComment)&&note.trim()&&note.trim().length<=240);
  const r=await t.call('POST',path(scope)+'/'+v.paymentId+'/'+cmd,{note:note.trim(),revision:v.revision,idempotencyKey:key});
  t.assertOwner(owner);check(id(r.id)&&r.kind===cmd.toUpperCase()&&r.revision===v.revision+1);
 }
 async function open(scope,v,fileId,owner){
  t.assertOwner(owner);check(owner&&id(v.paymentId)&&id(fileId)&&v.files.includes(fileId));
  const session=platform.getStorageSync(config.storageKey);
  const result=await new Promise((success,reject)=>transport.downloadFile({
   url:config.apiBase+'/api'+path(scope)+'/'+v.paymentId+'/evidence/'+fileId,header:{Authorization:'Bearer '+session.token},
   timeout:60000,success,fail:()=>reject(Error('凭证下载失败，请重试。'))}));
  t.assertOwner(owner);
  const mime=(result.header?.['content-type']||result.header?.['Content-Type']||'').split(';')[0],filePath=result.tempFilePath;
  check(result.statusCode===200&&filePath&&['image/png','image/jpeg','application/pdf'].includes(mime));
  await new Promise((success,reject)=>{
   const fail=()=>reject(Error('暂时无法打开凭证，请重试。'));
   if(mime==='application/pdf')platform.openDocument({filePath,fileType:'pdf',showMenu:false,success,fail});
   else platform.previewImage({urls:[filePath],current:filePath,success,fail});
  });
 }
 return {load,send,open,owner:t.owner};
}
module.exports={create};
