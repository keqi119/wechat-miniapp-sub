// Apply after copying shared code. Keep the EV handover flow and package untouched.
const fs=require('node:fs'),path=require('node:path');
function once(s,old,next){
 if(!s.includes(old)||s.lastIndexOf(old)!==s.indexOf(old))throw Error('Shared handover changed: '+old.slice(0,42));
 return s.replace(old,()=>next);
}
function patch(script,template,api){
 script=once(script,'Page({',`const policies=require('../../services/handover-insurance');
Page({
  ...policies.methods(services,toastError),`);
 script=once(script,'data: { loading: true','data: { insurance: null, loading: true');
 script=once(script,'const same = handover &&',`const same = handover &&
       handover.customerId === this.data.handover?.customerId &&
       handover.onlineRecord?.insurance?.hash === this.data.handover?.onlineRecord?.insurance?.hash &&`);
 script=once(script,'return { canRespond:', 'return { insurance:policies.state(handover,same?this.data.insurance:null), canRespond:');
 script=once(script,'this.setData({ decision: e.currentTarget.dataset.value, accepted: false });',
  'this.setData({ decision: e.currentTarget.dataset.value, accepted: false, insurance:this.data.insurance?{...this.data.insurance,received:false}:null });');
 const read='if (!this.data.evidenceRead || !this.data.accepted)';
 script=once(script,read,`if(this.data.decision==='confirm'&&this.data.handover.onlineRecord?.insurance&&!policies.binding(this.data).insuranceReceived)
      return toastError(new Error('请逐份查看本车电子保单并确认接收，或提出异议。'));
    `+read);
 script=once(script,'services.submitHandover({ handoverId:', 'services.submitHandover({ ...policies.binding(this.data), handoverId:');
 const terms='<view wx:if="{{signing.onlineRecord && handover.onlineRecord}}"';
 template=once(template,terms,fs.readFileSync(path.join(__dirname,'handover-insurance.wxml'),'utf8')+terms);
 template=once(template,'disabled="{{busy || !evidenceRead}}"',`disabled="{{busy || !evidenceRead || (decision === 'confirm' && insurance && !insurance.received)}}"`);
 template=once(template,`(decision === 'confirm' && !handover.actualAtValid)`,`(decision === 'confirm' && (!handover.actualAtValid || (insurance && !insurance.received)))`);
 const binding='onlineBinding={revision:current.revision,';
 api=once(api,binding,`if(!objection&&record.insurance&&(payload.insuranceHash!==record.insurance.hash||payload.insuranceReceived!==true))
        throw error('电子保单尚未确认接收或已变更，请重新核对。','HANDOVER_INSURANCE');
      onlineBinding={revision:current.revision,...(!objection&&record.insurance?{insuranceReceived:true,insuranceHash:record.insurance.hash}:{}),`);
 const open='getSignStatus, getSigningBusinessContext, resumePayment, idempotencyKey, openPrivateFile,';
 api=once(api,open,open+`
    openHandoverPolicy(h,f) {
      if(!h?.customerId||session()?.customer.id!==h.customerId||!h.onlineRecord?.insurance||
         ![h.manifestHash,f?.key].every(k=>typeof k==='string'&&/^[0-9a-f]{64}$/.test(k))||
         !h.onlineRecord.insurance.policies.some(p=>p.files.some(doc=>doc.key===f.key&&doc.mimeType===f.mimeType)))
         throw error('请重新进入本人交接单核对。','HANDOVER_INSURANCE');
      return openCustomerFile('/luxury/maincar-orders/'+identifier(h.orderId)+'/handovers/'+identifier(h.id)+'/insurance/'+f.key+'?manifestHash='+h.manifestHash,f.mimeType,true);
    },`);
 api=once(api,"async function openCustomerFile(path,mimeHint='')","async function openCustomerFile(path,mimeHint='',policy=false)");
 const status='if (downloaded.statusCode !== 200) throw failure({ statusCode: downloaded.statusCode }, current.token);';
 api=once(api,status,`if(policy&&downloaded.statusCode===409)throw Object.assign(error('交接单或本车有效保单有变化，请联系交接人员重新核对。','HANDOVER_INSURANCE'),{statusCode:409});
    `+status);
 const type="const contentType = downloaded.header?.['Content-Type'] || downloaded.header?.['content-type'] || '';";
 api=once(api,type,type+`
    if(policy&&contentType.split(';')[0].trim().toLowerCase()!==mimeHint)throw error('保单文件格式有变化，请重新核对。','HANDOVER_INSURANCE');
    if(policy&&mimeHint==='application/pdf')return native('openDocument',{filePath:downloaded.tempFilePath,fileType:'pdf',showMenu:false});`);
 return {script,template,api};
}
function install(root){
 const base=path.join(root,'pages/handover/index'),file=path.join(root,'services/api.js');
 const read=f=>fs.readFileSync(f,'utf8');
 const result=patch(read(base+'.js'),read(base+'.wxml'),read(file));
 fs.writeFileSync(base+'.js',result.script);fs.writeFileSync(base+'.wxml',result.template);fs.writeFileSync(file,result.api);
}
module.exports={patch,install};
