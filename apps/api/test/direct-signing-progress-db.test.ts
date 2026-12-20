import test from 'node:test';
import assert from 'node:assert/strict';
import {missingDocuments} from './private-documents';
import {sample,orders,ops} from './direct-order-cases';
import {uploadOne} from './direct-sign-cases';
import {command} from './seven-module-journey-fixtures';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('主驾签约 · 本人已签后只等出租方、平台和归档完成，原单不再提示重签',opts,async t=>sample(t,async(h,c,input)=>{
 const {base,active,service,signed,task,count}=await uploadOne(h,c,input);
 const {customer,root,id}=base;
 const queue=async()=>(await h.get('/admin/orders/desk/records?lookup='+id)).items[0];
 const owner=async(ownerId:string)=>{
  const account=await h.db.ownerESignAccount.findUniqueOrThrow({where:{ownerId}});
  return {kind:'OWNER' as const,id:account.managerCustomerId,ownerId};
 };
 const submit=async(actor:any)=>{
  await service.sign(actor,active.id,{...command((await task()).revision),sourceSha256:active.sourceSha256,accepted:true});
  return h.db.electronicSigningParty.findFirstOrThrow({where:{taskId:active.id,subjectId:actor.kind==='CUSTOMER'?c.id:actor.ownerId}});
 };
 const finish=async(party:any)=>{
  signed.add(party.transactionId);
  await service.advance(active.id);
 };
 const pending=await h.get(customer,c);
 assert.equal(pending.phase,'PENDING_SIGNATURE');
 assert.equal(pending.signingReady,true);
 const person=await submit({kind:'CUSTOMER',id:c.id});
 const issued=await h.get(customer,c);
 const reopened=await submit({kind:'CUSTOMER',id:c.id});
 assert.equal(reopened.transactionId,person.transactionId);
 assert.equal(await h.db.electronicSigningOperation.count({where:{taskId:active.id,partyId:person.id,kind:'SIGN'}}),1);
 await finish(person);
 const waiting=await h.get(customer,c);
 assert.equal((await h.db.electronicSigningParty.findUniqueOrThrow({where:{id:person.id}})).status,'SIGNED');
 assert.equal(await count(),0);
 assert.equal(waiting.signingReady,false,'客户签署已经核验，不能继续提示本人签约');
 assert.equal(waiting.signingStep,'OWNER');
 assert.equal((await queue()).status,'SIGN_OWNER');
 assert.equal(waiting.canCancel,false);
 assert.equal(pending.canCancel,true);
 assert.equal(issued.canCancel,false);
 assert.equal(issued.signingReady,true);
 assert.equal(issued.signingStep,'RESUME');
 for(const view of [waiting,await h.get(root), (await h.get(orders,c)).items[0], (await h.get(ops+'?q='+id)).items[0]]){
  assert.equal(view.id,id);assert.equal(view.signingReady,false);
  assert.equal(view.phase,'PENDING_SIGNATURE');
  assert.match(view.label,/出租方/);
  assert.doesNotMatch(view.next,/请.*重新|请.*支付/);
  assert.ok(!JSON.stringify(view).includes(person.transactionId));
  assert.ok(!JSON.stringify(view).includes(person.identityHash));
 }
 await h.reject(customer+'/cancel',command(waiting.revision),c,'CANCELLATION_REVIEW_REQUIRED');
 await finish(await submit(await owner(active.ownerId)));
 assert.equal(await count(),0);
 const platform=await h.get(customer,c);
 assert.equal(platform.signingStep,'PLATFORM');assert.equal(platform.signingReady,false);
 assert.equal((await queue()).status,'SIGN_PLATFORM');
 assert.match((await h.get(root)).label,/平台/);
 await finish(await submit(await owner(active.platformSubjectId)));
 assert.equal((await task()).status,'ARCHIVED');
 assert.equal((await queue()).stage,'pay');
 assert.equal(await count(),2);
 for(const x of [await h.get(root),await h.get(customer,c)]){
  assert.equal(x.id,id);assert.equal(x.phase,'PENDING_PAYMENT');
  assert.equal(x.signingReady,undefined);assert.equal(x.signingStep,undefined);
 }
 assert.equal(h.externalCalls,0);
}));
