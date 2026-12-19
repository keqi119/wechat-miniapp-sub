import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sample,optionRoute} from './direct-order-cases';
import {uploadOne} from './direct-sign-cases';
import {command} from './seven-module-journey-fixtures';
import {runMainCarJobs} from '../src/maincar-orders/jobs';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
for(const action of ['CANCELLED','EXPIRED'] as const){
 test('直订签约预留 • 仅上传草稿，尚无人发起签署时安全关闭 '+action,opts,async t=>sample(t,async(h,c,input)=>{
  const {base,active,task,count,service}=await uploadOne(h,c,input);
  const {id,review,customer,root,expiresAt}=base,owner=h.db.vehicle;
  const view=await h.get(customer,c);
  const oldOperation=()=>h.db.electronicSigningOperation.count({where:{taskId:active.id,kind:'SIGN'}});
  assert.equal(await oldOperation(),0);
  if(action==='EXPIRED'){
   t.mock.timers.setTime(+new Date(expiresAt));
   await assert.rejects(service.sign({kind:'CUSTOMER',id:c.id},active.id,{...command(active.revision),sourceSha256:active.sourceSha256,accepted:true}),
      (e:any)=>e?.getResponse?.().error?.code==='MAINCAR_SIGNING_EXPIRED');
   await runMainCarJobs(h.db,undefined,{only:id});
  }else{
   const cancel=customer+'/cancel',body=command(view.revision);
   const result=await h.post(cancel,body,c);
   assert.deepEqual(await h.post(cancel,body,c),result);
  }
  assert.equal((await h.get(root)).phase,action);
  const stopped=await task();
  assert.equal(stopped.status,'WITHDRAWN');
  assert.equal(stopped.stopStatus,'STOPPED_LOCAL_ONLY');
  assert.equal(stopped.uploadEvidenceHash,active.uploadEvidenceHash);
  assert.equal(await oldOperation(),0);
  assert.equal(await count(),0);
  const car=await owner.findUniqueOrThrow({where:{id:review.vehicle.id}});
  assert.equal(car.reservedOrderId,null);
  assert.equal(car.status,'PUBLISHED');
  const again=await h.get(optionRoute(input,3,'2026-12-21'),c);
  assert.ok(again.items.some((v:any)=>v.id===car.id),'取消后可按档期再选本车');
 }));
}
test('直订签约预留 • 已经发出签署请求时，超时和重复取消不释放车辆或丢失原签署事实',opts,async t=>sample(t,async(h,c,input)=>{
 const {base,active,service,signed,task,count}=await uploadOne(h,c,input);
 const {id,customer,review,root,expiresAt}=base;
 await service.sign({kind:'CUSTOMER',id:c.id},active.id,{...command(active.revision),sourceSha256:active.sourceSha256,accepted:true});
 const view=await h.get(customer,c);
 await h.reject(customer+'/cancel',command(view.revision),c,'CANCELLATION_REVIEW_REQUIRED');
 const party=await h.db.electronicSigningParty.findFirstOrThrow({where:{taskId:active.id,role:'CUSTOMER'}});
 assert.ok(party.attemptedAt);
 t.mock.timers.setTime(+new Date(expiresAt)+1);
 await runMainCarJobs(h.db,undefined,{only:id});
 assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:review.vehicle.id}})).reservedOrderId,id);
 assert.equal((await task()).withdrawnAt,null);
 assert.equal(await count(),0);
 assert.ok((await h.get(root)).issue);
 signed.add(party.transactionId);
 await service.advance(active.id);
 assert.equal((await h.db.electronicSigningParty.findUniqueOrThrow({where:{id:party.id}})).status,'SIGNED');
 await runMainCarJobs(h.db,undefined,{only:id});
 assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:review.vehicle.id}})).reservedOrderId,id);
}));
