import assert from 'node:assert/strict';
import test from 'node:test';
import {segmentLedger,serviceBounds,voluntaryKilometers,type SegmentFacts} from '../src/luxury-blindbox/segment-policy';

const at=(s:string)=>Date.parse(s+'+08:00');
const day=86400000;
const effective=at('2027-01-01T08:00:00'),start=at('2027-01-31T00:15:00.456'),end=at('2027-04-30T00:15:00.456');
const base:SegmentFacts={effective,total:6,kilometers:1500,asOf:end,segments:[
 {id:'r',months:3,start,end,drives:[{assignmentId:'a',start,end,kind:'SEGMENT_RETURN'}]},
]};
function early(stop:number,now=end):SegmentFacts{
 return {...base,asOf:now,segments:[{...base.segments[0],drives:[{assignmentId:'a',start,end:stop,kind:'SEGMENT_RETURN'}]}]};
}
const rows=(s:SegmentFacts)=>segmentLedger(s).segments[0];
const fails=(s:SegmentFacts)=>assert.throws(()=>segmentLedger(s),(e:any)=>e.getResponse?.().error.code==='BLIND_BOX_SEGMENT_EVIDENCE');

test('B08 boundaries follow the original Shanghai day and instant through short months and leap years',()=>{
 assert.deepEqual(serviceBounds(start,3).map(m=>[m.end,m.days]),[
  [at('2027-02-28T00:15:00.456'),28],[at('2027-03-31T00:15:00.456'),31],[end,30]]);
 assert.equal(serviceBounds(at('2028-02-29T23:59:59.123'),12).at(-1)!.end,at('2029-02-28T23:59:59.123'));
 assert.equal(rows(base).state,'RETURNED');
 assert.equal(rows(base).full,3);assert.equal(rows(base).voluntary!.used,3);
 assert.equal(segmentLedger(base).expiresAt,effective+365*day);
 assert.equal(segmentLedger(base).minimum,3);
});
test('actual vehicle delivery fixes the month anchor and cannot extend the reservation',()=>{
 const s=early(end);s.segments[0].drives[0].start+=60000;
 const r=rows(s);assert.equal(r.months[0].from,start+60000);assert.equal(r.months[2].to,end+60000);
 assert.equal(r.limit,end);assert.ok(r.flags.includes('SHORT_WINDOW'));assert.equal(r.voluntary,null);
 assert.equal(r.months[2].allowance,null);
});
test('early return discloses the voluntary scenario only, eligible full days are rounded up to a kilometer',()=>{
 const r=rows(early(start+10*day));
 assert.equal(r.state,'EARLY_RETURN');assert.equal(r.full,0);
 assert.deepEqual(r.voluntary,{used:1,balance:5});assert.equal(r.months[0].allowance,536);
 assert.equal(r.months[0].serviceDays,10);assert.equal(r.months[1].allowance,null);
 assert.equal(r.months[1].state,'UNUSED');
 assert.equal(rows(early(start+28*day)).voluntary!.used,1);
 assert.equal(rows(early(start+28*day+1)).voluntary!.used,2);
 const fraction=rows(early(start+10*day+1));
 assert.equal(fraction.months[0].allowance,null);assert.equal(fraction.months[0].serviceDays,null);
 assert.equal(voluntaryKilometers(1500,30,31),1452);
 assert.throws(()=>voluntaryKilometers(1500,30.5,31));assert.throws(()=>voluntaryKilometers(1500,32,31));
});
test('a physical rotation or a designation does not close the segment or restart a month',()=>{
 const s=early(start+30*day);
 const d=s.segments[0].drives;d[0].kind='ROTATION';
 assert.equal(rows(s).state,'BETWEEN_CARS');assert.equal(rows(s).voluntary,null);
 d.push({assignmentId:'b',start:start+30*day,end:start+31*day,kind:'EXCHANGE_RETURN'},
 {assignmentId:'c',start:start+31*day,end:start+35*day,kind:'DESIGNATED_RETURN'},
 {assignmentId:'d',start:start+35*day,end:null,kind:null});
 s.asOf=start+45*day;
 assert.equal(rows(s).state,'IN_USE');assert.equal(rows(s).full,1);assert.equal(rows(s).months[1].drives,4);
 assert.equal(rows(s).months[1].from,start+28*day);assert.equal(rows(s).months[1].allowance,1500);
 assert.equal(rows(s).voluntary,null);
 d[1].start++;
 assert.ok(rows(s).flags.includes('GAP'));assert.equal(rows(s).months[1].allowance,null);
});
test('a later segment gets a new boundary, while expiry and prior closed months survive',()=>{
 const resume=at('2027-06-20T10:10:00'),stop=at('2027-07-20T10:10:00');
 const s:SegmentFacts={...base,asOf:stop,segments:[{...base.segments[0],confirmedUsed:3},
  {id:'s',months:1,start:resume,end:stop,drives:[{assignmentId:'b',start:resume,end:stop,kind:'SEGMENT_RETURN'}]}]};
 const ledger=segmentLedger(s);
 assert.equal(ledger.segments[1].months[0].from,resume);assert.deepEqual(ledger.segments[1].voluntary,{used:1,balance:2});
 assert.equal(ledger.expiresAt,effective+365*day);
 fails({...s,total:3});delete s.segments[0].confirmedUsed;fails(s);
});
test('pending delivery, late return and expiry create no extra month or renewal',()=>{
 const empty={...base,segments:[{...base.segments[0],drives:[]}]};
 assert.equal(rows(empty).state,'NOT_DELIVERED');assert.equal(rows(empty).months.length,0);
 const r=early(end+day,end+day);assert.equal(rows(r).full,3);
 assert.equal(rows(r).months.length,3);assert.ok(rows(r).flags.includes('LATE_RETURN'));
 assert.equal(rows(r).voluntary,null);
 assert.equal(segmentLedger({...base,asOf:effective+365*day}).expired,true);
 assert.equal(rows({...base,asOf:effective+365*day}).voluntary,null);
 assert.equal(segmentLedger({...base,asOf:effective+365*day-1}).expired,false);
});
test('contradictory stock, scope, overlap, empty use, future facts and lost receipt are rejected',()=>{
 fails({...base,total:2});fails({...base,asOf:end-1});fails(early(start));
 for(const m of [{start:start-1},{end:end+1},{kind:null},{end:null},{kind:'UNKNOWN'}]){
  const s=early(end);Object.assign(s.segments[0].drives[0],m);fails(s);
 }
 const s=early(start+day),d=s.segments[0].drives;
 d.push({assignmentId:'b',start:start+day,end,kind:'SEGMENT_RETURN'});fails(s);
 d[0].kind='ROTATION';d[1].start--;fails(s);d[1].start++;d[1].assignmentId='a';fails(s);
});
