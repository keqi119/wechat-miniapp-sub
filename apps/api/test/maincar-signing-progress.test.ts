import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {frozenParty} from '../src/electronic-documents/repository';
import {orderView} from '../src/maincar-orders/views';
import {signingContext,signingParties,sha} from './electronic-fixtures';

function sample(){
 const now=Date.now(),id='direct';
 const parties:any[]=signingParties().map(p=>{
  const certificate={...p.certificate,validFrom:new Date(now-60000).toISOString(),validUntil:new Date(now+3600000).toISOString(),checkedAt:new Date(now-10).toISOString()};
  return {...p,identitySnapshot:{...p,certificate},certSerialNo:certificate.serialNo,mode:'MANUAL',
   status:'PENDING',transactionId:'private-'+p.role};
 });
 const context={...signingContext(),orderId:id,signaturePolicy:'MANUAL_ONLY'};
 const source={archiveVersionId:'version',sourceFileId:'file',contractId:'contract',businessHash:sha('a'),sourceSha256:sha('b')};
 const snapshot={...source,context,schema:'NINDA_ELECTRONIC_V1',cooperationVersionId:null,parties:parties.map(frozenParty)};
 const task:any={...source,id:'task',orderId:id,kind:'SUBSCRIPTION',customerId:'customer',ownerId:'owner',platformSubjectId:'ninda',
  contract:{sourceFileId:source.sourceFileId,orderId:id,customerId:'customer',documentHash:source.businessHash,executionMode:'ELECTRONIC',kind:'SUBSCRIPTION'},
  snapshot,snapshotHash:canonicalHash(snapshot),approvedBy:'staff',approvedAt:new Date(now-4000),uploadStatus:'UPLOADED',
  uploadedAt:new Date(now-3000),uploadEvidenceHash:sha('c'),filingStatus:'NOT_STARTED',status:'SIGNING',parties};
 const row:any={id,orderId:id,customerId:'customer',applicationId:'request',vehicleId:'vehicle-a',phase:'APPROVED',vehicleSnapshot:{photos:[]},
  monthlyFen:10000,depositFen:20000,credit:{},expiresAt:new Date(now+3600000),reviewSnapshot:{commercialHash:source.businessHash}};
 const order={id,customerId:row.customerId,applicationId:row.applicationId,vehicleId:row.vehicleId,
  businessKind:'LUXURY_MAINCAR',status:'AWAITING_SIGNATURE',contractMode:'ELECTRONIC',finalPlanSnapshot:{commercialHash:source.businessHash}};
 const job:any={phase:'DONE',action:'START_SIGNATURE',checkoutId:id};
 const tasks:any[]=[task];
 const tx:any={order:{findFirstOrThrow:async()=>order},customer:{findUniqueOrThrow:async()=>({id:'customer'})},
  mainCarOrderJob:{findUnique:async()=>job},electronicSigningTask:{findMany:async()=>tasks}};
 const read=async(staff=false):Promise<any>=>orderView(tx,row,staff,true);
 function sign(n:number){
  Object.assign(parties[n],{status:'SIGNED',attemptedAt:new Date(now-2500),providerSignedAt:new Date(now-2000),
   providerSignedAtRaw:'synthetic',providerSignedAtPrecisionMs:1000,queryEvidenceHash:sha('e'),verifiedAt:new Date(now-1200)});
 }
 return {parties,task,tasks,job,row,order,read,sign,tx};
}
test('签约进度 · 合同上传后依次等待本人、出租方、平台和核验归档',async()=>{
 const {read,sign,task}=sample();
 for(const [i,step]of ['CUSTOMER','OWNER','PLATFORM','ARCHIVING'].entries()){
  if(i>0)sign(i-1);
  if(i===3)task.status='SIGNED';
  for(const staff of [true,false]){
   const r=await read(staff);
   assert.equal(r.phase,'PENDING_SIGNATURE');assert.equal(r.signingStep,step);
   assert.equal(r.signingReady,i===0);
   assert.doesNotMatch(JSON.stringify(r),/private-|providerCustomerId|snapshotHash|identityHash/);
   if(i)assert.doesNotMatch(r.next,/请.*签署合同|请.*支付/);
  }
 }
 task.filingStatus='CONFIRMED';task.status='ARCHIVING';
 assert.equal((await read()).signingStep,'ARCHIVING');
 task.status='ARCHIVED';
 assert.equal((await read()).phase,'EXCEPTION','归档与订单状态不一致不可提前收款');
});
test('签约进度 · 未知回执和缺原始签署时间均待核验，不诱导再签',async()=>{
 const {parties,sign,read}=sample();
 Object.assign(parties[0],{status:'UNKNOWN',attemptedAt:new Date()});
 assert.equal((await read()).signingStep,'CHECKING');assert.equal((await read()).signingReady,false);
 sign(0);delete parties[0].providerSignedAtRaw;
 assert.equal((await read()).signingStep,'CHECKING');assert.equal((await read()).signingReady,false);
});
test('签约进度 · 原链接缺少匹配的本人授权时不提供继续签署入口',async()=>{
 const {parties,read}=sample();
 Object.assign(parties[0],{status:'ISSUED',attemptedAt:new Date(),manualConsent:{actorId:'other'},manualConsentHash:sha('f')});
 assert.equal((await read()).signingReady,false);
});
test('签约进度 · 已到期、撤回、终止或缺任务不直接签约和释放',async()=>{
 for(const edit of [
  (x:any)=>x.row.expiresAt=new Date(Date.now()-1),(x:any)=>x.task.status='DECLINED',
  (x:any)=>x.task.withdrawnAt=new Date(),(x:any)=>x.task.stopStatus='NEEDS_REVIEW',
  (x:any)=>x.tasks.length=0,(x:any)=>x.tasks.push(x.task),(x:any)=>x.task.status='RETIRED',
  (x:any)=>x.task.parties[0].status='EXPIRED',(x:any)=>x.job.phase='BLOCKED']){
  const x=sample();edit(x);
  const r=await x.read();assert.equal(r.phase,'EXCEPTION');
  assert.ok(!r.signingReady);assert.ok(!r.canCancel);
  assert.doesNotMatch(r.issue,/已释放|已扣款|private-/);
 }
});
test('签约进度 · 原单、首车、客户、签署快照和合同不匹配不显示错误入口',async()=>{
 for(const edit of [
  (x:any)=>x.task.orderId='another',(x:any)=>x.task.customerId='another',(x:any)=>x.task.kind='VEHICLE_SWAP',
  (x:any)=>x.task.snapshotHash=sha('e'),(x:any)=>x.task.parties[0].transactionId='modified',
  (x:any)=>x.order.vehicleId='changed',(x:any)=>x.row.reviewSnapshot.commercialHash='changed',
  (x:any)=>x.task.contract.documentHash='changed',(x:any)=>x.task.ownerId='unrelated']){
  const x=sample();edit(x);
  const r=await x.read();assert.equal(r.phase,'EXCEPTION');
  assert.ok(!r.signingReady);assert.doesNotMatch(JSON.stringify(r),/private-|another|modified|unrelated/);
 }
});
test('签约进度 · 任务准备或自动重试时保留签约阶段，不对外抛出内部错误',async()=>{
 const {tasks,job,read}=sample();tasks.length=0;
 for(const phase of ['PENDING','RUNNING','RETRY']){
  Object.assign(job,{phase,lastError:phase==='RETRY'?'PRIVATE_PROVIDER_DETAIL':null});
  for(const staff of [true,false]){
   const s=await read(staff);assert.equal(s.signingStep,'PREPARING');assert.equal(s.signingReady,false);
   assert.doesNotMatch(JSON.stringify(s),/PRIVATE_PROVIDER/);
  }
 }
});

test('签约进度 · 原文文件未绑定、签署页上传结果不明或原车范围不同均停止引导签署',async()=>{
 for(const edit of [(x:any)=>x.task.contract.sourceFileId='changed',
  (x:any)=>x.task.uploadEvidenceHash=null,(x:any)=>x.task.uploadedAt=null,
  (x:any)=>{x.task.snapshot.context.vehicleIds.push('extra');x.task.snapshotHash=canonicalHash(x.task.snapshot);} ]){
  const x=sample();edit(x);
  const detail=await x.read();
  assert.equal(detail.phase,'EXCEPTION');assert.notEqual(detail.signingReady,true);
 }
});
test('签约进度 · 已核验本人的原签署时，发起任务重试不应退回准备合同',async()=>{
 const x=sample();
 x.sign(0);x.job.phase='RETRY';
 const r=await x.read();
 assert.equal(r.signingStep,'OWNER');
 assert.equal(r.signingReady,false);
});
test('签约进度 · 原签署核对只读，证书问题按实际原因提示，查询失败传出',async()=>{
 const x=sample();
 x.parties[0].identitySnapshot.certificate.status='EXPIRED';
 const r=await x.read(true);
 assert.equal(r.phase,'EXCEPTION');assert.match(r.issue,/证书/);
 assert.doesNotMatch((await x.read()).issue,/PRIVATE|certificate-/);
 x.tx.electronicSigningTask.findMany=async()=>{throw Error('synthetic read error');};
 await assert.rejects(x.read(),/synthetic read error/);
});
