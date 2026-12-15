import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flexBalance,flexMillis,type FlexEvent} from '../src/luxury-blindbox/flex-policy';
import {expiryStage,expiryMessage,expiryBalance} from '../src/luxury-blindbox/expiry-policy';

const {day,period}=flexMillis,first=Date.parse('2028-02-29T16:15:00+08:00');
const start:FlexEvent[]=[{kind:'PAY',at:first,sequence:1,billId:'payment1'},
 {kind:'DELIVER',at:first,vin:'A',proof:'delivery'}];
const confirmed:FlexEvent[]=[...start,{kind:'RETURN',at:first+period,proof:'received'},
 {kind:'PAUSE',at:first+period,plannedAt:first+period,requestedAt:first+27*day,approval:'review'}];
const due=Date.parse('2029-02-28T16:15:00+08:00');

test('expiry reminders are bounded by actual delivery, include the boundary, and never backfill both messages',()=>{
 assert.equal(expiryStage(due,due-30*day-1),null);
 assert.equal(expiryStage(due,due-30*day),30);
 assert.equal(expiryStage(due,due-7*day-1),30);
 assert.equal(expiryStage(due,due-7*day),7);
 assert.equal(expiryStage(due,due-1),7);
 assert.equal(expiryStage(due,due),null);
 assert.equal(expiryStage(null,due),null);
 assert.equal(expiryBalance(flexBalance(3,start.slice(0,1),first)),null);
 assert.equal(expiryBalance(flexBalance(3,confirmed,due)),null);
 assert.equal(expiryBalance(flexBalance(3,start,due-day)),null);
 assert.equal(expiryBalance(flexBalance(12,confirmed,due-day)),null);
});

test('a reminder freezes two independent balances and never asserts a charge or receipt',()=>{
 const row=expiryBalance(flexBalance(6,confirmed,due-8*day))!;
 assert.equal(row.stage,30);assert.equal(row.totalLeftMs,150*day);assert.equal(row.paidLeftMs,0);
 const message=expiryMessage(row);
 assert.match(message.content,/2029-02-28 16:15/);
 assert.match(message.content,/总剩余 150天/);
 assert.match(message.content,/已付可用 0天/);
 assert.match(message.content,/预约/);assert.match(message.content,/3 个工作日/);
 assert.match(message.content,/7 个自然日/);assert.match(message.content,/可用履约保证金/);
 assert.match(message.content,/先.*告知/);assert.match(message.content,/不产生积分/);
 assert.doesNotMatch(message.content,/已扣|自动扣|已确认|同意|应付金额|年费/);
 assert.throws(()=>expiryMessage({...row,paidLeftMs:row.totalLeftMs+1}));
 assert.throws(()=>expiryMessage({...row,expiresAt:row.asOf}));
 assert.throws(()=>expiryMessage({...row,stage:7}));
});

test('expiry snapshot respects a partial month across a rotation, paid use does not expire at the 12-month anniversary of the long tier',()=>{
 const events:FlexEvent[]=[...start,{kind:'RETURN',at:first+period,proof:'r1'},
  {kind:'PAY',at:first+period,sequence:2,billId:'bill2'},
  {kind:'DELIVER',at:first+period,proof:'d2',vin:'B'},
  {kind:'RETURN',at:first+40*day,proof:'r2'},
  {kind:'PAUSE',at:first+40*day,plannedAt:first+40*day,requestedAt:first+37*day,approval:'p2'}];
 const snap=expiryBalance(flexBalance(3,events,due-2*day))!;
 assert.deepEqual([snap.stage,snap.paidLeftMs,snap.totalLeftMs],[7,20*day,50*day]);
 const longDue=Date.parse('2029-05-29T16:15:00+08:00');
 assert.equal(expiryBalance(flexBalance(12,events,due)),null);
 const long=expiryBalance(flexBalance(12,events,longDue-day))!;
 assert.equal(long.expiresAt,longDue);
 assert.match(expiryMessage(long).content,/已付可用 20天/);
});
