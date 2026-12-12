import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {recordFadadaQuery} from '../src/esign/fadada-query-binding';
import {verifiedOriginalFailure} from '../src/electronic-documents/provider';
import {failedQuerySource,terminationFailedAction} from '../src/electronic-documents/termination-failed-query';
import {terminationSigningSettled} from '../src/luxury-scenarios/replacement-termination-signing';
test('a draft can expire, a dispatched or merely withdrawn 06 cannot, and a verified non-effective stop can',()=>{
 const txid='original',party={id:'customer',transactionId:txid,providerCustomerId:'person',attemptedAt:null};
 const task:any={id:'task',contractId:'doc',providerContractId:'provider',sourceSha256:'c'.repeat(64),status:'PREPARED',parties:[party],operations:[]};
 assert.equal(terminationSigningSettled(task,[]),true);
 party.attemptedAt=new Date() as any;task.status='SIGNING';assert.equal(terminationSigningSettled(task,[]),false);
 task.status='WITHDRAWN';task.withdrawnAt=new Date();task.stopStatus='STOPPED_LOCAL_ONLY';assert.equal(terminationSigningSettled(task,[]),false);
 task.stopStatus='PROVIDER_CLOSED';assert.equal(terminationSigningSettled(task,[]),false);
 Object.assign(task,{kind:'EARLY_TERMINATION',archiveVersionId:'ver',orderId:'order',customerId:'client',businessHash:'b'.repeat(64)});
 Object.assign(party,{role:'CUSTOMER',subjectId:'client',status:'ISSUED'});
 const identity={contractId:task.providerContractId,customerId:party.providerCustomerId,transactionId:party.transactionId};
 for(const code of ['3001','3002','3003']){
  const raw={code:1,data:{result:code}},response={raw,status:'FAILED',resultCode:code};
  assert.equal(verifiedOriginalFailure(response,identity),null);
  recordFadadaQuery(raw,identity);
  assert.equal(verifiedOriginalFailure(response,{...identity,transactionId:'wrong'}),null);
  const result=verifiedOriginalFailure(response,identity);assert.ok(result);
  const source=failedQuerySource(task,party,result),row={actorType:'SYSTEM',actorId:'SYSTEM',action:terminationFailedAction,resourceType:'electronic-documents',resourceId:task.id,data:{source,sourceHash:canonicalHash(source)}};
  assert.equal(terminationSigningSettled(task,[row]),true);
  assert.equal(terminationSigningSettled({...task,parties:[{...party,transactionId:'wrong'}]},[row]),false);
  assert.equal(terminationSigningSettled({...task,legalCompletedAt:new Date()},[row]),false);
  assert.equal(terminationSigningSettled({...task,parties:[party,{...party,id:'owner',transactionId:'owner'}]},[row]),false);
 }
 assert.equal(failedQuerySource(task,party,{status:'FAILED',evidenceHash:'a'.repeat(64)}),null);
});
