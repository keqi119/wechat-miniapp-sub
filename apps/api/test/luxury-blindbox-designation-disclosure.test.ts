import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmationInput,documentedPolicy,checkReservedStock} from '../src/luxury-blindbox/designation-disclosure';
const fingerprint='a'.repeat(64),owner={id:'lessor',lessorName:'签约方',lessorId:'lessor',modelId:'m',agreementHash:fingerprint,agreementVersionId:'agreement'};
test('designation requires affirmative receipt for this disclosure and price, no client-side stock, order, amount or consent shortcuts',()=>{
 const input={acknowledged:true,reviewedQuote:true,fingerprint};
 assert.ok(confirmationInput.safeParse(input).success);
 for(const x of [{acknowledged:false},{reviewedQuote:false},{acknowledged:1},{fingerprint:'x'},{total:0},{vehicleId:'car'},{orderId:'other'},{canPay:true}]){
  assert.ok(!confirmationInput.safeParse({...input,...x}).success);
 }
});
test('a refreshed hold must still cover the full window through the original vehicle and binding',()=>{
 checkReservedStock(owner,[{...owner}]);
 for(const changed of [{id:'another'},{lessorName:'不同名称'},{agreementHash:'b'.repeat(64)},{modelId:'new'},{agreementVersionId:'different'}]){
  assert.throws(()=>checkReservedStock(owner,[{...owner,...changed}]));
 }
 assert.throws(()=>checkReservedStock(owner,[]));
 assert.throws(()=>checkReservedStock(owner,[owner,owner]));
});
test('policy download verifies both the current document manifest and its exact per-vehicle file',()=>{
 const data={fingerprint,manifest:{policies:[{files:[{id:'policy',sha256:fingerprint}]}]}};
 assert.equal(documentedPolicy(data,fingerprint,'policy').id,'policy');
 assert.throws(()=>documentedPolicy(data,'b'.repeat(64),'policy'));
 assert.throws(()=>documentedPolicy(data,fingerprint,'other'));
});
