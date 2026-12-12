import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rotationTask,rotationIssue,deliveryProof} from '../src/luxury-blindbox/rotation-notice-policy';

const hr=3600000,deadline=new Date('2027-02-01T01:00:00Z');
const before=(hours:number)=>new Date(+deadline-hours*hr);
const base={deadlineAt:deadline,segmentEndAt:before(-30),returnedAt:null,exchangeAt:deadline,allocationStatus:'READY',
 issuedAt:before(80),receivedAt:null,timely:null};
test('the duty queue separates arranging, publication, receipt, free draw and actual return',()=>{
 const at=before(73);
 assert.equal(rotationTask({...base,exchangeAt:null,allocationStatus:null,issuedAt:null},at)?.state,'PLAN');
 assert.equal(rotationTask({...base,issuedAt:null},at)?.state,'VERIFY');
 assert.equal(rotationTask(base,at)?.state,'AWAITING_RECEIPT');
 assert.equal(rotationTask({...base,receivedAt:before(74),timely:true},at)?.state,'AWAITING_DRAW');
 assert.equal(rotationTask({...base,allocationStatus:'DRAWN'},at)?.state,'AWAITING_CONFIRMATION');
 assert.equal(rotationTask({...base,allocationStatus:'CONFIRMED'},at)?.state,'AWAITING_RETURN');
 assert.equal(rotationTask({...base,returnedAt:at},at),null);
 assert.equal(rotationTask({...base,segmentEndAt:deadline},at),null);
});
test('72-hour warning is exact; insufficient supply or late receipt can never be called customer default',()=>{
 assert.equal(rotationTask(base,before(72))?.risk,'DUE_SOON');
 assert.equal(rotationTask(base,new Date(+before(72)+1))?.risk,'UNPROVEN');
 assert.equal(rotationTask({...base,receivedAt:before(72),timely:true},before(70))?.risk,'NONE');
 assert.equal(rotationTask({...base,receivedAt:before(71),timely:false},before(70))?.risk,'UNPROVEN');
 assert.equal(rotationTask({...base,exchangeAt:before(-1)},before(75))?.risk,'UNPROVEN');
 assert.equal(rotationTask({...base,allocationStatus:'CONFIRMED',receivedAt:before(73),timely:true},before(-1))?.risk,'CHECK_RETURN');
});
const fingerprint='a'.repeat(64);
const src={orderId:'o',customerId:'c',appId:'a',allocationId:'x',custodyId:'u',revision:1,packageHash:'f'.repeat(64),
 deadlineAt:deadline,exchangeAt:deadline,endsAt:before(-30),handoverLocation:'现场',candidateFingerprint:fingerprint,
 items:[{key:'G',label:'示例车型',years:[2019],probability:{numerator:1,denominator:1}}]};
test('publication is immutable and bound to the disclosed cars, order, customer, deadline and actual exchange',()=>{
 const issue=rotationIssue(src,before(80));
 assert.equal(+issue.noticeDueAt,+before(72));
 assert.equal(rotationIssue(src,before(79)).contentHash,issue.contentHash);
 for(const edit of [{orderId:'foreign'},{appId:'foreign'},{revision:2},{customerId:'foreign'},{handoverLocation:'新地点'},
   {deadlineAt:before(-2)},{exchangeAt:before(2)},{candidateFingerprint:'b'.repeat(64)}])
  assert.notEqual(rotationIssue({...src,...edit},before(80)).contentHash,issue.contentHash);
 assert.throws(()=>rotationIssue({...src,items:[]},before(80)));
 assert.throws(()=>rotationIssue({...src,handoverLocation:'   '},before(80)));
 assert.throws(()=>rotationIssue(src,before(-1)));
 const record={...issue,id:'notice',withdrawnAt:null};
 const accepted=deliveryProof(record,before(72));
 assert.equal(accepted.timely,true);
 assert.equal(+accepted.receivedAt,+before(72));
 assert.equal(deliveryProof(record,before(71)).timely,false);
 assert.throws(()=>deliveryProof({...record,withdrawnAt:before(73)},before(72)));
 assert.throws(()=>deliveryProof({...record,contentHash:'a'.repeat(64)},before(72)));
 assert.throws(()=>deliveryProof(record,before(81)));
 assert.throws(()=>deliveryProof(record,before(-1)));
});
