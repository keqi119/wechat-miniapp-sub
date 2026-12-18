import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {JourneyHarness} from './seven-module-journey-fixtures';
import {legalContentHash} from '../src/operations/legal-template';
import notices from '../src/luxury-maincar/application-notices.json';

test('luxury notice drafts require authorization, separate activation and confirmed public content, EV unaffected',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 try{
  await h.start();
  // JourneyHarness creates distinct synthetic published versions per run. Isolate this
  // activation check from versions left by earlier scenarios in the same test database.
  for(const {type} of Object.values(notices)){
   await h.db.legalDocument.updateMany({where:{type,status:'PUBLISHED',id:{not:h.docs[type].id}},data:{status:'RETIRED'}});
  }
  const endpoint='/admin/luxury/application-notices/drafts';
  const anon={id:'anonymous',headers:{}};
  const ev=await h.get('/public/legal/application',anon);
  const input={idempotencyKey:randomUUID()};
  assert.equal((await h.raw(endpoint,input,h.finance)).status,403);
  assert.equal((await h.raw(endpoint,{...input,publish:true})).status,400);
  // The single-document command may not create a credit notice or activate anything.
  const scoped='/admin/luxury/application-notices/maincar-draft';
  const before=await h.db.legalDocument.findMany({where:{type:{not:notices.application.type}},orderBy:{id:'asc'}});
  const first={idempotencyKey:randomUUID()};
  assert.equal((await h.raw(scoped,first,h.finance)).status,403);
  assert.equal((await h.raw(scoped,{...first,type:notices.credit.type})).status,400);
  const one=await h.post(scoped,first);
  assert.equal(one.items.length,1);assert.equal(one.items[0].type,'luxury-application');
  assert.equal(one.items[0].status,'DRAFT');
  assert.deepEqual(await h.post(scoped,first),one);
  assert.deepEqual(await h.post(scoped,{idempotencyKey:randomUUID()}),one);
  assert.deepEqual(await h.db.legalDocument.findMany({where:{type:{not:notices.application.type}},orderBy:{id:'asc'}}),before);
  const pending=await h.db.legalDocument.findUniqueOrThrow({where:{id:one.items[0].id}});
  assert.equal(pending.content,notices.application.content);assert.equal(pending.confirmedAt,null);
  assert.equal((await h.get('/public/legal/luxury-application',anon)).id,h.docs[notices.application.type].id);
  const result=await h.post(endpoint,input);
  assert.equal(result.items.length,2);
  assert.deepEqual(await h.post(endpoint,input),result);
  assert.deepEqual(await h.post(endpoint,{idempotencyKey:randomUUID()}),result);
  for(const expected of Object.values(notices)){
   const draft=result.items.find((item:any)=>item.type===expected.type);
   assert.equal(draft.status,'DRAFT');
   const row=await h.db.legalDocument.findUniqueOrThrow({where:{id:draft.id}});
   assert.equal(row.content,expected.content);
   assert.equal(row.title,expected.title);
   const active=h.docs[expected.type];
   assert.equal((await h.get('/public/legal/'+expected.type,anon)).id,active.id);
   const activate={expectedVersion:row.version,expectedContentHash:legalContentHash(row),confirmed:true,expectedActiveVersionId:active.id,idempotencyKey:randomUUID()};
   const path='/admin/legal-documents/'+draft.id+'/activate';
   await h.reject(path,{...activate,expectedContentHash:'0'.repeat(64)},h.reviewer,'REVISION_CONFLICT');
   await h.post(path,activate,h.reviewer);
   const pub=await h.get('/public/legal/'+expected.type,anon);
   assert.equal(pub.id,draft.id);assert.equal(pub.status,'PUBLISHED');assert.ok(pub.confirmedAt);
   assert.equal(pub.content,expected.content);
   const directory=await h.get('/admin/legal-documents?productType=LUXURY_SUBSCRIPTION&type='+expected.type);
   assert.ok(directory.items.some((v:any)=>v.id===draft.id));
  }
  const repeat=await h.post(endpoint,{idempotencyKey:randomUUID()});
  assert.ok(repeat.items.every((v:any)=>v.status==='PUBLISHED'));
  assert.deepEqual(await h.get('/public/legal/application',anon),ev);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls,0);
 }finally{await h.close();}
});
