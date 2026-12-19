import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import test from 'node:test';
import {sample} from './direct-order-cases';
import {submitOne} from './direct-approval-cases';
import {payRequest} from './direct-pay-cases';
import {CustomerESignOnboardingService} from '../src/esign/customer-esign-onboarding.service';
import {runMainCarJobs} from '../src/maincar-orders/jobs';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
async function stale(h:any,c:any,certificate=false){
 const accounts=h.app.get(CustomerESignOnboardingService);
 const expired=new Date(Date.now()-86400001);
 await h.db.eSignAccount.update({where:{customerId:c.id},data:{checkedAt:expired,...(certificate?{certCheckedAt:expired}:{})}});
 let calls=0;
 accounts.refresh=async(customerId:string,identityOnly:boolean)=>{
  assert.equal(customerId,c.id);
  assert.equal(identityOnly,!certificate);
  if(++calls===1)throw new Error('synthetic channel timeout');
  await h.db.eSignAccount.update({where:{customerId},data:{checkedAt:new Date(),...(certificate?{certCheckedAt:new Date()}:{})}});
 };
 return {accounts,calls:()=>calls};
}
test('直订审核 • 证书与实名回查须在权限、版本和授权核对之后，失败不产生半单',opts,async t=>sample(t,async(h,c,input)=>{
 const {data,root,placed}=await submitOne(h,c,input);
 const url=root+'/review';
 const {calls}=await stale(h,c,true);
 await h.reject(url,data,h.finance,'FORBIDDEN');
 await h.reject(url,{...data,revision:placed.revision+1},h.reviewer,'REVISION_CONFLICT');
 await h.reject(url,{...data,profileHash:'b'.repeat(64)},h.reviewer,'REVISION_CONFLICT');
 assert.equal(calls(),0);
 await h.reject(url,data,h.reviewer,'MAINCAR_IDENTITY_REFRESH_PENDING');
 assert.equal(calls(),1);
 assert.equal((await h.get(root)).phase,'PENDING_REVIEW');
 assert.equal(await h.db.order.count({where:{id:placed.id}}),0);
 const approved=await h.post(url,data,h.reviewer);
 assert.equal(approved.phase,'PENDING_SIGNATURE');
 assert.deepEqual(await h.post(url,data,h.reviewer),approved);
 assert.equal(calls(),2);
}));
test('直订交付 • 核销完成但实名结果超时，后台保留付款事实，自动重新查询后创建唯一任务',opts,async t=>sample(t,async(h,c,input)=>{
 const {billing,event,paymentId,id,root}=await payRequest(h,c,input);
 const {accounts,calls}=await stale(h,c);
 await billing.settle(paymentId,event);
 assert.equal(calls(),0);
 const where={orderId:id};
 assert.equal(await h.db.bill.count({where:{...where,status:'PAID'}}),2);
 assert.equal(await h.db.fieldHandoverTask.count({where}),0);
 const retry=async()=>{
  await h.db.mainCarOrderJob.updateMany({where:{checkoutId:id,action:'ARRANGE_DELIVERY'},data:{runAfter:new Date()}});
  await runMainCarJobs(h.db,undefined,{only:id,accounts});
 };
 await retry();
 assert.equal(calls(),1);
 assert.equal(await h.db.fieldHandoverTask.count({where}),0);
 await retry();await retry();
 assert.equal(calls(),2);
 assert.equal(await h.db.fieldHandoverTask.count({where}),1);
 assert.equal((await h.get(root)).phase,'PENDING_ASSIGNMENT');
}));
