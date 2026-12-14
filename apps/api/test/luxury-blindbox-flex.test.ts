import test from 'node:test';
import assert from 'node:assert/strict';
import {flexBalance,flexTerms,flexCanPause,flexDue,flexMillis,flexRule,type FlexEvent} from '../src/luxury-blindbox/flex-policy';

const {day,hour}=flexMillis;
const start=Date.parse('2026-01-31T05:15:27.000Z');
const at=(days:number)=>start+days*day;
const pay=(n:number,d:number):FlexEvent=>({kind:'PAY',sequence:n,at:at(d),billId:'bill'+n});
const car=(vin:string,d:number):FlexEvent=>({kind:'DELIVER',vin,at:at(d),proof:'out'+d});
const back=(d:number):FlexEvent=>({kind:'RETURN',at:at(d),proof:'in'+d});
const pause=(d:number):FlexEvent=>({kind:'PAUSE',at:at(d),requestedAt:at(d-3),plannedAt:at(d),approval:'signed'+d});
const initial=[pay(1,-1),car('A',0)];
const rotated=[...initial,back(30),pay(2,30),car('B',30)];
const paused=[...rotated,back(40),pause(40)];
const resumed=[...paused,car('A',55)];
const read=(events:FlexEvent[],d:number,n=3)=>flexBalance(n,events,at(d));
test('R5 actual time, paid balance, activation and VIN are independent across A B A',()=>{
 const p=read(paused,55);
 assert.deepEqual([p.totalLeftMs,p.paidLeftMs,p.state,p.earliestResumeAt],[50*day,20*day,'PAUSED',at(47)]);
 assert.equal(flexDue(p),null);
 const r=read(resumed,75);
 assert.deepEqual([r.totalLeftMs,r.paidLeftMs,r.continuousMs,r.rotationAt,r.earliestPauseAt],[30*day,0,20*day,at(85),at(85)]);
 assert.equal(flexDue(r),3);
 assert.equal(flexCanPause(r,at(78)),false);
 const renewed=[...resumed,pay(3,75)];
 assert.equal(flexCanPause(read(renewed,82),at(85)),true);
 const last=[...renewed,back(85),car('B',85)];
 assert.equal(read(last,85).continuousMs,30*day);
 assert.equal(read(last,85).totalLeftMs,20*day);
 assert.equal(read([...last,back(105)],105).state,'USED');
});
test('R5 a scheduled return is not a physical return and the last 20 days run together',()=>{
 const e=[...rotated,back(60),pay(3,60),car('C',60),back(70),pause(70)];
 const s=read([...e,car('A',77)],77);
 assert.equal(s.totalLeftMs,20*day);
 assert.equal(s.paidLeftMs,20*day);
 assert.equal(s.earliestPauseAt,null);
 assert.equal(s.state,'ACTIVE');
 assert.equal(flexCanPause(s,at(80)),false);
 assert.equal(read([...e,car('A',77),back(97)],97).state,'USED');
 assert.throws(()=>read([...e,car('A',77-1/day)],78));
 assert.equal(read(initial,29).usedMs,29*day);
 assert.equal(flexCanPause(read(initial,27),at(30)),true);
 assert.equal(flexCanPause(read(initial,27+1/day),at(30)),false);
 assert.equal(flexCanPause(read(initial,26),at(30)-1),false);
});
test('R5 no second bill for a pause on day 30, one prepayment for the next activation',()=>{
 const e=[...initial,back(30),pause(30)];
 assert.equal(flexDue(read(e,37)),null);
 assert.equal(flexDue(read(e,37),true),2);
 assert.throws(()=>read([...e,car('C',37)],37));
 assert.throws(()=>read([...e,pay(2,36)],37));
 assert.equal(read([...e,pay(2,37),car('B',37)],37).continuousMs,0);
 assert.equal(read(e,365).minimumShortfallMonths,2);
 assert.equal(read(e,365).totalLeftMs,0);
 assert.equal(read(e,365).expiredMs,60*day);
});
test('R5 is isolated to the new rule, Shanghai calendar anniversary, no invented billing days',()=>{
 assert.equal(flexRule,'BLIND_BOX_FLEX_30D_V1');
 assert.throws(()=>flexTerms(1));
 assert.throws(()=>flexTerms(9));
 for(const [term,duration,end] of [[3,90,'2027-01-31'],[6,180,'2027-01-31'],[12,360,'2027-04-30']] as const){
  const s=read(initial,0,term);
  assert.equal(s.totalLeftMs,duration*day);
  assert.equal(new Date(s.expiresAt!).toISOString(),end+'T05:15:27.000Z');
 }
 const leap=Date.parse('2028-02-28T16:15:00Z');
 const s=flexBalance(6,[pay(1,-1),{...car('A',0),at:leap}],leap);
 assert.equal(new Date(s.expiresAt!).toISOString(),'2029-02-27T16:15:00.000Z');
 assert.equal(read([pay(1,-1)],-1).expiresAt,null);
 assert.equal(read([pay(1,-1)],-1).paidLeftMs,30*day);
});
test('R5 rejects replay, repeat VIN without pause, early payments and forged backdating',()=>{
 assert.throws(()=>read([...initial,pay(2,5)],30));
 assert.throws(()=>read([...rotated,pay(2,30)],30));
 assert.throws(()=>read([...initial,back(30),pay(2,30),car('A',30)],30));
 assert.throws(()=>read([...initial,back(29),pause(29)],30));
 assert.throws(()=>read([...initial,back(30),{...pause(30),requestedAt:at(27)+1} as FlexEvent],30));
 assert.throws(()=>read([...initial,back(30),{...pause(30),at:at(30)+1} as FlexEvent],31));
 assert.throws(()=>read([...initial,back(31),pay(2,31),car('B',31),back(30)],35));
 assert.throws(()=>read([...paused,car('A',366)],367));
 assert.throws(()=>read([...rotated,back(30)],31));
 assert.equal(read(initial,31).unpaidUsedMs,day);
 assert.equal(read(initial,31).rotationAt,at(30));
 assert.equal(flexDue(read(initial,31)),2);
});
test('R5 swap gap excludes undelivered time, preserves subscription month and last accepted pause time',()=>{
 const split=[...initial,back(10),car('B',11)];
 const s=read(split,28);
 assert.equal(s.continuousMs,27*day);
 assert.equal(s.rotationAt,at(41));
 assert.equal(s.noticeBy,at(38));
 assert.equal(s.earliestPauseAt,at(31));
 assert.equal(s.paidLeftMs,3*day);
 assert.equal(flexCanPause(s,at(31)),true);
 const receipt=at(31)+hour;
 const stopped=flexBalance(3,[...split,pay(2,31),{...back(31),at:receipt},{...pause(31),at:receipt}],receipt);
 assert.equal(stopped.earliestResumeAt,receipt+7*day);
 assert.equal(stopped.paidLeftMs,30*day-hour);
});
test('R5 exceptional collection does not require voluntary 30 days or 72 hours or 7 days',()=>{
 const e:FlexEvent[]=[...initial,back(6),{kind:'EXCUSED',at:at(6),approval:'supplier',reason:'SUPPLIER'}];
 assert.equal(read(e,6).earliestResumeAt,at(6));
 assert.equal(read([...e,car('A',7)],7).paidLeftMs,24*day);
});
