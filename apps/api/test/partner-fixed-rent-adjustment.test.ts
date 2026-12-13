import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedAdjustment,adjustmentClaim,adjustmentInput} from '../src/partners/fixed-rent-adjustment-policy';

const invalid=(code:string)=>(error:any)=>error?.getResponse?.().error?.code===code;
const day=(n:number)=>'2030-11-'+String(n).padStart(2,'0')+'T00:00:00+08:00';
const part=(a:number,b:number,state:string)=>({startsAt:day(a),endsAt:day(b),state});
const old={payableFen:2500000,month:'2030-11',completeMonth:true,monthlyAmountFen:3000000,
 slices:[part(6,10,'SUSPENDED'),part(11,12,'REVIEW'),part(12,13,'REVIEW')]};
const corrected={...old,payableFen:2600000,slices:[part(6,10,'SUSPENDED'),part(11,12,'PAYABLE'),part(12,13,'REVIEW')]};

test('previous payable compared to the new rounded full month only once, keeping debit and credit separate',()=>{
 assert.deepEqual(fixedAdjustment(old,corrected),{previousFen:2500000,updatedFen:2600000,deltaFen:100000,
  increaseFen:100000,decreaseFen:0,customerRefundFen:0,platformRevenueFen:0});
 assert.deepEqual(fixedAdjustment(corrected,{...corrected,payableFen:2399999}),{previousFen:2600000,updatedFen:2399999,deltaFen:-200001,
  increaseFen:0,decreaseFen:200001,customerRefundFen:0,platformRevenueFen:0});
 assert.equal(fixedAdjustment(old,{...old,slices:[part(11,13,'SUSPENDED')]}).deltaFen,0);
});
test('do not remove already confirmed rent on the strength of new uncertainty',()=>{
 assert.throws(()=>fixedAdjustment(corrected,{...old,payableFen:2450000}),invalid('C04_NEW_UNRESOLVED_TIME'));
 assert.throws(()=>fixedAdjustment(old,{...corrected,slices:[part(10,12,'REVIEW')]}),invalid('C04_NEW_UNRESOLVED_TIME'));
 assert.doesNotThrow(()=>fixedAdjustment(old,{...old,slices:[part(11,13,'REVIEW')]}));
 assert.throws(()=>fixedAdjustment({...old,slices:[part(11,12,'REVIEW'),part(13,14,'REVIEW')]},
  {...old,slices:[part(11,14,'REVIEW')]}),invalid('C04_NEW_UNRESOLVED_TIME'));
});
test('same month, complete calculation and bounded integer fen are mandatory',()=>{
 for(const field of [{month:'2030-12'},{completeMonth:false},{monthlyAmountFen:3000001},{payableFen:0.1},{payableFen:3000001},{payableFen:-1}])
  assert.throws(()=>fixedAdjustment(old,{...corrected,...field}),invalid('C04_ADJUSTMENT_SCOPE'));
});
test('adjustment has a single successor slot per line, no caller-supplied money or customer refund',()=>{
 assert.match(adjustmentClaim('line-1'),/^[a-f0-9]{64}$/);
 assert.equal(adjustmentClaim('line-1'),adjustmentClaim('line-1'));
 assert.notEqual(adjustmentClaim('line-1'),adjustmentClaim('line-2'));
 const input={revision:2,idempotencyKey:'new-fact-001',originalLineId:'source',statementHash:'a'.repeat(64),previewDigest:'b'.repeat(64),
  accountVersionId:'account',input:{month:'2030-11',vehicleId:'car',agreementVersionId:'v',deployments:[{id:'entered',startsAt:day(1),endsAt:null}],events:[]},
  occurredOn:'2030-11-29',documentNumber:'WX-1',reason:'合成异议已核定',evidenceFileIds:['evidence']};
 assert.equal(adjustmentInput.parse(input).originalLineId,'source');
 for(const invalid of [{payableAmount:1},{customerRefundFen:5},{decreaseFen:100},{evidenceFileIds:[]},{reason:' '},{occurredOn:'2030-11-31'}])
  assert.equal(adjustmentInput.safeParse({...input,...invalid}).success,false);
});
