import test from 'node:test';
import assert from 'node:assert/strict';
import {orderAccess,orderDesk,reviewPayload,reviewProblems,deliveryCommand,settingPayload,initialReview,type DirectOrder} from './maincar-order-model.ts';

const id='MC20261217AABBCC0011223344';
const key='fixed-request-for-retry-01';
const checks={realName:true,transactions:true,noticeValid:true,qualified:true,contactAddress:'测试地址',profileHash:'a'.repeat(64),
 documents:{identityFront:'front',identityBack:'back',drivingLicense:'drive'},qualification:{revision:4,status:'APPROVED'},
 insurance:{covered:true,disclosureHash:'3'.repeat(64)},credit:{authorized:true},stock:{available:true,issues:[]}};
const row={id,phase:'PENDING_REVIEW',revision:3,customer:{},requestedStartDate:'2026-12-21',checks} as unknown as DirectOrder;
test('主驾订单列表只由授权后台角色办理，独立路由保留历史记录、待办及原订单详情',()=>{
 assert.equal(orderAccess('ADMIN',['*']).write,true);
 assert.equal(orderAccess('SUPPORT',['*']).read,false);
 assert.equal(orderAccess('OPERATIONS',['luxury.read','orders.read']).write,false);
 assert.equal(orderAccess('OPERATIONS',['luxury.read']).read,false);
 assert.equal(orderDesk('#orders?line=maincar&order='+id)?.order,id);
 assert.equal(orderDesk('#orders?record=other'),null);
 assert.equal(orderDesk('#orders?line=maincar&order=../../files')?.order,'');
 assert.equal(orderDesk('#orders?line=maincar')?.order,'');
 assert.equal(orderDesk('#applications'),null);
});
test('审核核对不提交金额，不代勾授权、信用、保险；资料不全可退补，不能误签',()=>{
 const edited={...initialReview(row),customerPresented:true,identityChecked:true,drivingQualificationChecked:true,
  band:'B650_699',platformContact:'平台联系方式',collectionChannel:'收款方',refundPayer:'退款方',handoverArrangement:'交车安排'};
 assert.throws(()=>reviewPayload(row,'APPROVED',initialReview(row),key));
 const good=reviewPayload(row,'APPROVED',edited,key);
 assert.equal(good.revision,3);
 assert.equal(good.idempotencyKey,key);
 assert.equal('depositFen' in good,false);
 assert.equal('monthlyFen' in good,false);
 assert.equal('qualification' in good,false);
 assert.ok('disclosures' in good);
 assert.deepEqual(Object.keys(good.disclosures).sort(),['collectionChannel','platformContact','refundPayer']);
 assert.equal('insuranceChecked' in good,false);
 assert.equal(good.insuranceHash,checks.insurance.disclosureHash);
 assert.equal('confirmSigningReview' in good,false);
 const scoped={...row,checks:{...row.checks!,transactions:false,signingReview:true}};
 const limited=reviewPayload(scoped,'APPROVED',edited,key);
 assert.ok('confirmSigningReview' in limited&&limited.confirmSigningReview===true);
 assert.equal('confirmSigningReview' in reviewPayload(scoped,'REJECTED',{...edited,reason:'撤销'},key),false);
 for(const band of ['LT650','UNVERIFIABLE',''])assert.throws(()=>reviewPayload(row,'APPROVED',{...edited,band},key));
 for(const change of [{transactions:false},{stock:{available:false,issues:['停供']}},{credit:{authorized:false}},{realName:false},{insurance:{covered:false}},{insurance:{covered:true}},{noticeValid:false}]){
   const bad={...row,checks:{...checks,...change}} as unknown as DirectOrder;
   assert.ok(reviewProblems(bad).length);
   assert.throws(()=>reviewPayload(bad,'APPROVED',edited,key));
   assert.deepEqual(reviewPayload(bad,'NEEDS_INFO',{...edited,reason:' 补驾驶证 '},key),{revision:3,idempotencyKey:key,decision:'NEEDS_INFO',reason:'补驾驶证'});
 }
 assert.throws(()=>reviewPayload({...row,phase:'NEEDS_INFO'},'APPROVED',edited,key));
 const pending={...row,checks:{...row.checks!,qualified:false,qualification:null}};
 const payload=reviewPayload(pending,'APPROVED',{...edited,identityValidity:'long-term',drivingLicenseValidity:'fixed',drivingLicenseExpiresAt:'2031-11-30'},key);
 assert.ok('qualification' in payload&&payload.qualification?.identityLongTerm);
 assert.deepEqual(payload.qualification.identityFileIds,['front','back']);
});
test('交接任务版本、交车记录版本和订单版本独立，确认起租不可覆写实际交车时间',()=>{
 const order={...row,phase:'PENDING_ASSIGNMENT',delivery:{taskId:'t',taskVersion:6}};
 const a=deliveryCommand(order,'field-user','核对车况',key);
 assert.equal(a.path,'/admin/handover-tasks/t/assign');assert.equal(a.body.revision,6);
 assert.throws(()=>deliveryCommand({...order,phase:'CONFIRM_HANDOVER'},'','',key));
 const delivery={handoverId:'h',revision:10,actualAt:'2026-12-21T09:00:00Z',readingKm:0};
 for(const extra of [{canStart:false},{status:'OBJECTION_SUBMITTED'},{status:'SUPERSEDED'},{status:'PUBLISHED'},{status:'CUSTOMER_CONFIRMED',canStart:true}]){
  assert.throws(()=>deliveryCommand({...row,phase:'CONFIRM_START',delivery:{...delivery,...extra}},'','',key));
 }
 const b=deliveryCommand({...row,phase:'CONFIRM_START',delivery:{handoverId:'h',revision:10,actualAt:'2026-12-21T09:00:00Z',readingKm:0}},'','',key);
 assert.deepEqual(b,{path:'/admin/handovers/h/complete',body:{revision:10,idempotencyKey:key}});
});
test('预留时限配置绑定当前文书，禁止越界或用旧须知',()=>{
 const conf={revision:8,ready:false,compatible:true,reviewHours:24,signingHours:24,notice:{id:'n',contentHash:'a'.repeat(64),version:2,title:'主驾须知'}};
 for(const n of [0,721,1.5])assert.throws(()=>settingPayload(conf,n,24,key));
 assert.throws(()=>settingPayload({...conf,compatible:false},24,24,key));
 assert.equal(settingPayload(conf,12,36,key).noticeHash,conf.notice.contentHash);
});
