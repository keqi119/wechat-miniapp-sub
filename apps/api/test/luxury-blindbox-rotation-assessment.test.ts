import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rotationAssessment,rotationReviewInput} from '../src/luxury-blindbox/rotation-assessment';

const min=60000,due=Date.parse('2027-01-31T10:00:00Z'),before=due-72*60*min;
const use={vehicleId:'v',handoverId:'handover',returnId:'return',deliveredAt:due-720*60*min,actualReturnAt:due+180*min,
 serviceEndAt:due+30*24*60*min,retentions:[]};
const proof={dueAt:due,noticeReceiptId:'notice',noticeDeliveredAt:before,eligibleCandidateSnapshotId:'snapshot',
 drawEntryEvidenceId:'entry',exchangeArrangementId:'plan',usableUntil:due+180*min};
const time=(n:number)=>new Date(due+n*min).toISOString();
function fact(a:number,b:number,kind='CUSTOMER'){
 return {startsAt:time(a),endsAt:time(b),kind,reason:'已向交接双方核对实际情况',evidenceFileId:'record-1'};
}
function read(rows:unknown[]){return rotationReviewInput.parse({intervals:rows}).intervals;}
test('B08 uses one hour across overlapping customer facts and excludes supplier, paid and unknown periods first',()=>{
 const rows=read([fact(0,100),fact(45,160),fact(20,40,'NO_STOCK'),fact(30,50,'ENTRY_OUTAGE'),fact(100,120,'CANNOT_RECEIVE'),fact(115,130,'SETTLED')]);
 const result=rotationAssessment(use,[proof],rows);
 const [e]=result.events;
 assert.deepEqual([e.attributableMinutes,e.excludedMinutes,e.graceMinutes,e.billableMinutes],[100,80,60,40]);
 assert.equal(result.amountFen,2775);
 assert.equal(result.feeKind,'BLIND_BOX_ROTATION_OVERDUE');
 assert.equal(rotationAssessment(use,[proof],[...rows].reverse()).amountFen,result.amountFen);
});
test('no charging without independent delivery, supply, usable entry, arrangement and actual occupancy',()=>{
 const rows=read([fact(0,180)]);
 assert.equal(rotationAssessment(use,[],rows).amountFen,0);
 for(const missing of ['noticeReceiptId','eligibleCandidateSnapshotId','drawEntryEvidenceId','exchangeArrangementId']){
  assert.equal(rotationAssessment(use,[{...proof,[missing]:''}],rows).amountFen,0);
 }
 assert.equal(rotationAssessment(use,[{...proof,noticeDeliveredAt:before+1}],rows).amountFen,0);
 assert.equal(rotationAssessment(use,[proof],[]).amountFen,0);
 assert.equal(rotationAssessment(use,[{...proof,usableUntil:due+60*min}],rows).amountFen,0);
 assert.equal(rotationAssessment(use,[{...proof,usableUntil:due+61*min}],rows).amountFen,69);
 assert.equal(rotationAssessment(use,[proof],read([fact(0,180),fact(0,180,'SUPPLIER')])).amountFen,0);
 assert.equal(rotationAssessment({...use,actualReturnAt:due},[proof],[]).amountFen,0);
});
test('each real retention breaks a continuous overdue period and needs new notice for its own expiry',()=>{
 const use2={...use,actualReturnAt:due+270*min,retentions:[{vehicleId:'v',startAt:due+90*min,endAt:due+180*min,
 confirmedAt:due-10*min,confirmationId:'r',availabilityEvidenceId:'approval'}]};
 const rows=read([fact(0,90),fact(180,270)]);
 assert.equal(rotationAssessment(use2,[proof],rows).amountFen,2081);
 const next={...proof,dueAt:due+180*min,noticeReceiptId:'notice-2',usableUntil:due+270*min};
 const result=rotationAssessment(use2,[proof,next],rows);
 assert.deepEqual(result.events.map(e=>e.billableMinutes),[30,30]);
 assert.equal(result.amountFen,4162);
 assert.throws(()=>rotationAssessment(use2,[proof,next],read([fact(90,180)])));
});
test('return time, inclusive first minute, and attribution evidence are fixed server inputs',()=>{
 assert.equal(rotationAssessment(use,[proof],read([fact(0,60)])).amountFen,0);
 assert.equal(rotationAssessment(use,[proof],read([fact(0,61)])).amountFen,69);
 for(const invalid of [fact(-1,10),fact(40,181),fact(10,10),fact(40,12)])
  assert.throws(()=>rotationAssessment(use,[proof],read([invalid])));
 for(const invalid of [{...fact(0,40),evidenceFileId:''},{...fact(0,40),reason:''},{...fact(0,30),kind:'PAID_EXTRA'}])
  assert.throws(()=>read([invalid]));
 assert.throws(()=>rotationReviewInput.parse({intervals:[fact(0,1)],amount:100000}));
});
