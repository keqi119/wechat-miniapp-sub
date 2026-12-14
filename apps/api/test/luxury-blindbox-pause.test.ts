import {test} from 'node:test';
import assert from 'node:assert/strict';
import {segmentLedger,serviceBounds,type SegmentFacts} from '../src/luxury-blindbox/segment-policy';
import {pauseNumbers,pauseNext,pauseInput} from '../src/luxury-blindbox/pause-policy';

const d=(s:string)=>Date.parse(s+'T09:00:00+08:00');
const start=d('2027-01-31'),limit=d('2027-04-30'),day=86400000,monthly=3000001;
function ledger(at:number|null,edit?:(s:SegmentFacts)=>void){
 const facts:SegmentFacts={effective:d('2027-01-01'),asOf:at??start,total:6,kilometers:1500,segments:[
  {id:'S',start,end:limit,months:3,drives:[{assignmentId:'A',start,end:at,kind:at?'SEGMENT_RETURN':null}]}]};
 edit?.(facts);return segmentLedger(facts);
}
const preview=(value:ReturnType<typeof ledger>)=>pauseNumbers(value,monthly*3);
const base={revision:0,sourceHash:'c'.repeat(64),idempotencyKey:'pause-key'};
test('R4 B08 keeps original-paid months separate from actual usage, allowance and unpaid commitment',()=>{
 const v=preview(ledger(d('2027-03-10')))!;
 assert.equal(v.used,2);assert.equal(v.balance,4);assert.equal(v.monthlyFen,monthly);
 assert.equal(v.consumedRentFen,2*monthly);assert.equal(v.heldRentFen,monthly);assert.equal(v.paidUnusedMonths,1);
 assert.equal(v.monthDays,31);assert.equal(v.usedDays,10);assert.equal(v.allowance,484);
 assert.equal(v.depositReview,false);assert.equal(v.returnedAt,d('2027-03-10'));
 assert.equal(v.expiresAt,d('2028-01-01'));
 assert.equal(preview(ledger(d('2027-02-28')))!.used,1);
 assert.equal(preview(ledger(d('2027-02-28')))!.allowance,1500);
 assert.equal(preview(ledger(limit))!.depositReview,true);
 assert.equal(preview(ledger(limit))!.heldRentFen,0);
 assert.throws(()=>pauseNumbers(ledger(limit),monthly*3-1));
});
test('do not assign supplier gaps, fractions of a day, corrections, expired or exhausted time to voluntary pause',()=>{
 assert.equal(preview(ledger(null)),null);
 assert.equal(preview(ledger(start+day-1)),null);
 assert.equal(preview(ledger(d('2027-02-28')+1)),null);
 assert.equal(preview(ledger(limit+1)),null);
 assert.equal(preview(ledger(limit,s=>s.total=3)),null);
 assert.equal(preview(ledger(start+day,s=>s.asOf=serviceBounds(s.effective,12).at(-1)!.end)),null);
 assert.equal(preview(ledger(start+day*10,s=>{
  s.segments[0].drives[0].start+=1;
 })),null);
 assert.equal(preview(ledger(start+day*10,s=>{
  s.segments[0].drives=[{assignmentId:'A',start,end:start+day,kind:'ROTATION'},
   {assignmentId:'B',start:start+day+1,end:start+10*day,kind:'SEGMENT_RETURN'}];
 })),null);
 const altered=ledger(start+day*10);altered.segments[0].voluntary!.used=2;
 assert.throws(()=>preview(altered));
});
test('only actual return, voluntary confirmation and staff review lead to a pause',()=>{
 assert.equal(pauseNext('NONE','REQUEST',false,true),'REQUESTED');
 assert.equal(pauseNext('REQUESTED','ARRANGE',false,true),'ARRANGED');
 for(const s of ['NONE','REQUESTED','ARRANGED','DECLINED','WITHDRAWN'] as const){
  assert.throws(()=>pauseNext(s,'CONFIRM',false,true));
  assert.throws(()=>pauseNext(s,'APPROVE',true,true));
  assert.equal(pauseNext(s,'CONFIRM',true,true),'SUBMITTED');
 }
 assert.equal(pauseNext('ARRANGED','WITHDRAW',false,true),'WITHDRAWN');
 assert.equal(pauseNext('SUBMITTED','WITHDRAW',false,false),'WITHDRAWN');
 assert.equal(pauseNext('SUBMITTED','DECLINE',false,false),'DECLINED');
 assert.throws(()=>pauseNext('SUBMITTED','APPROVE',false,true));
 assert.throws(()=>pauseNext('SUBMITTED','APPROVE',true,false));
 assert.equal(pauseNext('SUBMITTED','APPROVE',true,true),'APPROVED');
 for(const a of ['WITHDRAW','DECLINE','APPROVE','CONFIRM','REQUEST'] as const)assert.throws(()=>pauseNext('APPROVED',a,true,true));
});
test('a user cannot forge approval or a balance, consent is explicit, review is version-bound',()=>{
 assert.throws(()=>pauseInput({...base,action:'CONFIRM'},false));
 assert.throws(()=>pauseInput({...base,action:'CONFIRM',voluntary:false},false));
 assert.doesNotThrow(()=>pauseInput({...base,action:'CONFIRM',voluntary:true},false));
 assert.throws(()=>pauseInput({...base,action:'CONFIRM',voluntary:true,used:1},false));
 assert.throws(()=>pauseInput({...base,action:'APPROVE',reason:'已收车'},false));
 assert.throws(()=>pauseInput({...base,action:'REQUEST'},true));
 assert.throws(()=>pauseInput({...base,action:'DECLINE',reason:' '},true));
 assert.throws(()=>pauseInput({...base,action:'APPROVE',reason:'已收车',revision:-1},true));
});
