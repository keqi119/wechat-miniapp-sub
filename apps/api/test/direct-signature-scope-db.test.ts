import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import test from 'node:test';
import {sample} from './direct-order-cases';
import {submitOne} from './direct-approval-cases';
import {virtualSigningHarness} from './v31-virtual-fixture';
import {runMainCarJobs} from '../src/maincar-orders/jobs';
import {requireMainCarTransactions} from '../src/luxury-maincar/readiness';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('one checkout, one reviewer, one review deadline, no general transaction access',opts,async t=>sample(t,async(h,c,input)=>{
 const {placed,root,data,customer}=await submitOne(h,c,input);
 const id=placed.id,row=await h.db.mainCarCheckout.findUniqueOrThrow({where:{id}});
 const scope={checkoutId:id,reviewerId:h.reviewer.id,selectionHash:row.selectionHash,deadline:row.expiresAt.toISOString()};
 const gate='LUXURY_MAINCAR_SIGNING_REVIEW',globalGate='LUXURY_MAINCAR_TRANSACTIONS_ENABLED';
 const saved=[gate,globalGate].map(k=>process.env[k]);
 const url=root+'/review';
 try{
  process.env[globalGate]='false';
  for(const bad of [{...scope,checkoutId:'MC20990101ABCDEF0123456789'},{...scope,reviewerId:h.maker.id},
   {...scope,selectionHash:'0'.repeat(64)},{...scope,deadline:new Date(+row.expiresAt+1).toISOString()},
   {...scope,deadline:new Date().toISOString()},{...scope,extra:true},'*',null]){
   process.env[gate]=JSON.stringify(bad);
   assert.ok(!(await h.get(root,h.reviewer)).checks.signingReview);
   await h.reject(url,data,h.reviewer,'MAINCAR_TRANSACTIONS_DISABLED');
  }
  process.env[gate]=JSON.stringify(scope);
  const {checks}=await h.get(root,h.reviewer);
  assert.equal(checks.transactions,false);
  assert.equal(checks.signingReview,true);
  assert.ok(!(await h.get(root,h.maker)).checks.signingReview);
  assert.equal((await h.get(customer,c)).checks,undefined);
  await h.reject(url,data,h.reviewer,'SIGNING_REVIEW_CONFIRM');
  await h.reject(url,{...data,confirmSigningReview:true},h.maker,'MAINCAR_TRANSACTIONS_DISABLED');
  const cmd={...data,confirmSigningReview:true};
  const approved=await h.post(url,cmd,h.reviewer);
  assert.equal(approved.phase,'PENDING_SIGNATURE');
  assert.deepEqual(await h.post(url,cmd,h.reviewer),approved);
  assert.throws(()=>requireMainCarTransactions());
  const {service}=virtualSigningHarness(h);
  const count=()=>h.db.electronicSigningTask.count({where:{orderId:id}});
  const invoke=()=>runMainCarJobs(h.db,service,{only:id});
  const expectNoIssue=async()=>{await invoke();assert.equal(await count(),0);};
  delete process.env[gate];await expectNoIssue();
  process.env[gate]=JSON.stringify({...scope,reviewerId:h.maker.id});await expectNoIssue();
  process.env[gate]=JSON.stringify(scope);
  await runMainCarJobs(h.db,service,{only:'other-checkout'});
  assert.equal(await count(),0);
  await invoke();await invoke();
  assert.equal(await count(),1);
  assert.equal((await h.db.mainCarOrderJob.findFirstOrThrow({where:{checkoutId:id}})).phase,'DONE');
  assert.throws(()=>requireMainCarTransactions());
  assert.equal(await h.db.bill.count({where:{orderId:id}}),0);
 }finally{[gate,globalGate].forEach((key,i)=>{if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i];});}
}));
