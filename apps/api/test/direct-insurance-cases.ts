import assert from 'node:assert/strict';
import {mainCarCustomer} from './maincar-request-fixture';

export async function receivePolicies(h:any,c:any,form:any,consent:any,exercise=false){
 const path='/customer/handovers/'+form.id;
 const insurance=form.onlineRecord.insurance;
 assert.equal(insurance?.actualAt,form.actualAt);
 assert.match(insurance.hash,/^[a-f0-9]{64}$/);
 const lines=insurance.policies;
 assert.deepEqual([...new Set(lines.flatMap((p:any)=>p.kinds))].sort(),['交强险','商业险'].sort());
 assert.ok(lines.every((p:any)=>p.files.length>0&&p.version>0&&p.insurer&&p.number));
 assert.doesNotMatch(JSON.stringify(insurance),/fileId|policyId|storagePath|uploadedBy|policyholder|insuredParty|customerId|sha256|filename/i);
 const files=lines.flatMap((p:any)=>p.files);
 const link=(key:string)=>'/customer/luxury/maincar-orders/'+form.orderId+'/handovers/'+form.id+'/insurance/'+key+'?manifestHash='+form.manifestHash;
 const ack={insuranceHash:insurance.hash,insuranceReceived:true};
 if(exercise){
  const another=await mainCarCustomer(h,'另一位客户');
  await h.reject(link(files[0].key),undefined,another,'NOT_FOUND');
  await h.reject(link(files[0].key).replace(form.orderId,form.orderId+'0'),undefined,c,'NOT_FOUND');
  await h.reject(link('a'.repeat(64)),undefined,c,'NOT_FOUND');
  await h.reject(link(files[0].key).replace(form.manifestHash,'e'.repeat(64)),undefined,c,'MANIFEST_CONFLICT');
  await h.reject(path+'/confirm',consent,c,'MAINCAR_INSURANCE_RECEIPT');
  await h.reject(path+'/confirm',{...consent,...ack},c,'MAINCAR_INSURANCE_UNREAD');
  const version=await h.db.insurancePolicyVersion.findFirstOrThrow({where:{vehicleIds:{has:form.vehicleId},status:'APPROVED'}});
  const binding=await h.db.insurancePolicyFile.findFirstOrThrow({where:{policyId:version.policyId}});
  await h.db.insurancePolicyFile.update({where:{id:binding.id},data:{vehicleIds:[form.vehicleId,'unrelated']}});
  await h.reject(link(files[0].key),undefined,c,'MAINCAR_INSURANCE_COVERAGE');
  await h.db.insurancePolicyFile.update({where:{id:binding.id},data:{vehicleIds:binding.vehicleIds}});
  await h.db.insurancePolicyVersion.update({where:{id:version.id},data:{terms:'变更后的合成免赔条款'}});
  await h.reject(link(files[0].key),undefined,c,'MAINCAR_DISCLOSURE_CHANGED');
  await h.db.insurancePolicyVersion.update({where:{id:version.id},data:{terms:version.terms}});
 }
 for(const file of files){
  const result=await h.raw(link(file.key),undefined,c);
  assert.equal(result.status,200);
  if(file.mimeType==='application/pdf')assert.equal(result.data.slice(0,4),'%PDF');
 }
 if(exercise){
  await h.reject(path+'/confirm',{...consent,...ack,insuranceHash:'4'.repeat(64)},c,'MAINCAR_INSURANCE_RECEIPT');
  await h.reject(path+'/confirm',{...consent,...ack,insuranceReceived:false},c,'MAINCAR_INSURANCE_RECEIPT');
  assert.equal((await h.db.handover.findUniqueOrThrow({where:{id:form.id}})).confirmedAt,null);
 }
 return {...consent,...ack};
}
