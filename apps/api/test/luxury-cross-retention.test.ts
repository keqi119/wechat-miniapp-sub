import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../src/customers/types';
import {projectRetentionSettlement} from '../src/luxury-blindbox/retention-projection';
import {assertElectronicParties,requiredSignerRoles} from '../src/electronic-documents/policy';
import {companySigningReference} from '../src/electronic-documents/access';
import {retentionRoles,retentionSigners,requireDeliverySupply} from '../src/luxury-blindbox/retention-supply';

test('按同一次交付归并留用结算，只在最后一段显示实际费用，不向取消单或其他订单返回账单',()=>{
 const row={status:'EFFECTIVE',orderId:'o',customerId:'c',custodyId:'used',archiveVersionId:'b',sourceHash:'hash-b',
  vehicleId:'v',source:{vin:'VIN'},startsAt:new Date(20000),endsAt:new Date(3620000)};
 const source={kind:'BLIND_BOX_RETENTION_RENT',orderId:'o',customerId:'c',custodyId:'used',vehicleId:'v',vin:'VIN',
  terms:[{confirmationId:'a',availabilityEvidenceId:'hash-a',vehicleId:'v',startAt:0,endAt:10000},
   {confirmationId:'b',availabilityEvidenceId:'hash-b',vehicleId:'v',startAt:20000,endAt:3620000}],
  amount:2081,actualMinutes:30};
 const record={orderId:'o',customerId:'c',custodyId:'used',source,sourceHash:canonicalHash(source),billId:'bill'};
 assert.deepEqual(projectRetentionSettlement(row,record),{settled:true,billId:'bill',statement:{amountFen:2081,actualMinutes:30,termCount:2}});
 assert.deepEqual(projectRetentionSettlement({...row,archiveVersionId:'a',sourceHash:'hash-a',startsAt:new Date(0),endsAt:new Date(10000)},record),{settled:true,billId:null});
 assert.deepEqual(projectRetentionSettlement({...row,status:'CANCELLED'},record),{settled:false,billId:null});
 assert.deepEqual(projectRetentionSettlement(row,null),{settled:false,billId:null});
 for(const patch of [{orderId:'other'},{customerId:'other'},{sourceHash:'other'},{billId:null},{custodyId:'other'}])
  assert.throws(()=>projectRetentionSettlement(row,{...record,...patch}));
 assert.throws(()=>projectRetentionSettlement({...row,sourceHash:'changed'},record));
 const zero={...source,amount:0,actualMinutes:0};
 assert.deepEqual(projectRetentionSettlement(row,{...record,source:zero,sourceHash:canonicalHash(zero),billId:null}),
  {settled:true,billId:null,statement:{amountFen:0,actualMinutes:0,termCount:2}});
});

const owners={id:'B',name:'实际供车公司',subjectType:'ENTERPRISE',creditCode:'actual-code'};
const original={role:'OWNER',partyId:'A',name:'原出租方',subjectType:'ENTERPRISE',creditCode:'original-code'};
const actual={role:'ACTUAL_OWNER',partyId:'B',name:owners.name,subjectType:'ENTERPRISE',creditCode:owners.creditCode};
const parties=[original,{role:'CUSTOMER',partyId:'C',name:'测试客户'},{role:'PLATFORM',partyId:'P',name:'平台'}];
const custody={id:'custody',vehicleId:'vehicle',vin:'VIN',assignmentId:'drive'};
const supply={custodyId:'custody',vehicleId:'vehicle',vin:'VIN',assignmentId:'drive',lessorId:'B',allocationId:'allocation',
 cooperationVersionId:'signed-on-handover',allocationArchiveId:'B02',crossArchiveId:'B03',actualOwner:actual};
const cross='BLIND_BOX_CROSS_RETENTION';
const fails=(e:any)=>e?.getResponse?.().error?.code==='BLIND_BOX_RETENTION_LESSOR';

test('留用核对在用实车、本人交接、实际供车方与四方承接，禁止凭当前绑定代替签署证据',()=>{
 const expected=requireDeliverySupply(supply,custody,original,owners);
 assert.equal(expected?.crossArchiveId,'B03');
 assert.equal(expected?.allocationArchiveId,'B02');
 assert.equal(expected?.actualOwner.partyId,'B');
 for(const missing of ['vehicleId','vin','assignmentId','custodyId','allocationId','allocationArchiveId','crossArchiveId','actualOwner','lessorId','cooperationVersionId']){
  assert.throws(()=>requireDeliverySupply({...supply,[missing]:null},custody,original,owners),fails);
 }
 for(const change of [{id:'A'},{id:'new-owner'},{name:'新主体'},{creditCode:'changed'}])
  assert.throws(()=>requireDeliverySupply(supply,custody,original,{...owners,...change}),fails);
 assert.throws(()=>requireDeliverySupply({...supply,crossArchiveId:'B02'},custody,original,owners),fails);
 assert.throws(()=>requireDeliverySupply(null,custody,original,owners),fails);
});

test('原出租方供车维持三方，不得凭管理员传入资料改变实际出租方',()=>{
 const same={id:'A',name:original.name,creditCode:original.creditCode,subjectType:'ENTERPRISE'};
 const sameSupply={...supply,lessorId:'A',crossArchiveId:null,actualOwner:original};
 assert.equal(requireDeliverySupply(sameSupply,custody,original,same),null);
 assert.equal(retentionRoles(null),'VEHICLE_SWAP');
 assert.deepEqual(retentionSigners(parties,{ownerId:'A'}),parties);
 assert.throws(()=>retentionSigners(parties,{ownerId:'B'}),fails);
 assert.throws(()=>retentionSigners(parties,{ownerId:'A',crossSupply:supply}),fails);
});

test('B04 跨出租方专用签署任务保留原甲方，另需实际出租方且不可由平台或甲方替签',()=>{
 const crossSupply=requireDeliverySupply(supply,custody,original,owners);
 assert.equal(retentionRoles(crossSupply),cross);
 const list=retentionSigners(parties,{ownerId:'B',crossSupply});
 assert.equal(list.length,4);assert.equal(parties.length,3);
 assert.deepEqual(requiredSignerRoles(cross),['CUSTOMER','OWNER','ACTUAL_OWNER','PLATFORM']);
 const signatures=list.map((p:any)=>({role:p.role,subjectId:p.partyId}));
 assert.doesNotThrow(()=>assertElectronicParties(signatures,cross));
 assert.throws(()=>assertElectronicParties(signatures,'VEHICLE_SWAP'));
 for(const role of ['OWNER','CUSTOMER','ACTUAL_OWNER','PLATFORM'])assert.throws(()=>assertElectronicParties(signatures.filter((p:any)=>p.role!==role),cross));
 for(const id of ['A','C','P'])assert.throws(()=>assertElectronicParties(signatures.map((p:any)=>p.role==='ACTUAL_OWNER'?{...p,subjectId:id}:p),cross));
 const task={kind:cross,ownerId:'A',platformSubjectId:'P',parties:signatures,snapshot:{context:{blindBoxRetention:true}}};
 const project=(ownerId:string)=>companySigningReference(task,{kind:'OWNER',id:'manager',ownerId});
 assert.deepEqual(project('outsider'),{});
 assert.equal(JSON.stringify(project('B')).includes('ACTUAL_OWNER'),true);
 assert.equal(JSON.stringify(project('A')).includes('ACTUAL_OWNER'),false);
});
