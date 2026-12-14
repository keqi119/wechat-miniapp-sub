import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flexBalance,flexMillis,type FlexEvent} from '../src/luxury-blindbox/flex-policy';
import {pauseWindow,proposal,pausePlan,pausedEvent,flexPauseBody} from '../src/luxury-blindbox/flex-pause-policy';

const {day,hour,period}=flexMillis;
const start=Date.parse('2027-01-31T00:00:00Z');
const end=start+period;
const first:FlexEvent[]=[{kind:'PAY',at:start,sequence:1,billId:'b1'},{kind:'DELIVER',at:start,proof:'a1',vin:'A'}];
const second:FlexEvent[]=[...first,{kind:'RETURN',at:end,proof:'r1'},{kind:'PAY',at:end,billId:'b2',sequence:2},
 {kind:'DELIVER',at:end,proof:'a2',vin:'B'}];
const at=(d:number)=>start+day*d;
const quote=flexBalance(3,first,at(27));

test('R5 voluntary pause can be requested 72 hours ahead of the first 720 hour rotation, no new draw required',()=>{
 assert.equal(pauseWindow(quote)?.from,end);
 assert.equal(pauseWindow(quote)?.through,at(90)-1);
 assert.throws(()=>proposal(quote,end-1));
 assert.throws(()=>proposal(flexBalance(3,first,at(27)+1),end));
 const ready=proposal(quote,end);
 assert.equal(ready.requestedAt,at(27));
 assert.equal(ready.plannedAt,end);
 assert.equal(pauseWindow(flexBalance(3,second,at(37)))?.from,at(40));
 assert.doesNotThrow(()=>proposal(flexBalance(3,second,at(37)),at(40)));
 assert.throws(()=>proposal(quote,at(90)));
});

test('a pause agreement alone cannot stop the clock, real receipt lets the 7-day minimum begin',()=>{
 const request=proposal(flexBalance(3,second,at(36)),at(40));
 const approved=pausePlan(request,at(37),'station','desk');
 assert.equal(pausedEvent(approved,null),null);
 const atReceipt=at(40)+hour;
 const receipt={receivedAt:atReceipt,proof:'r2',id:'receipt'};
 const stopped=pausedEvent(approved,receipt)!;
 assert.equal(stopped.at,atReceipt);
 const events:FlexEvent[]=[...second,{kind:'RETURN',at:atReceipt,proof:receipt.proof},stopped];
 const b=flexBalance(3,events,at(45));
 assert.equal(b.state,'PAUSED');
 assert.equal(b.earliestResumeAt,atReceipt+7*day);
 assert.equal(b.paidMonths,2);
 assert.equal(b.totalLeftMs,50*day-hour);
 assert.equal(b.paidLeftMs,20*day-hour);
 assert.equal(pausedEvent(approved,{...receipt,receivedAt:at(36)}),null);
 assert.equal(pauseWindow(b),null);
});

test('leave less than 30 days for the last activation, keep its real balance, never offer another voluntary pause',()=>{
 const third:FlexEvent[]=[...second,{kind:'RETURN',at:at(60),proof:'r2'},
  {kind:'PAY',at:at(60),billId:'b3',sequence:3},{kind:'DELIVER',at:at(60),vin:'C',proof:'a3'}];
 const request=proposal(flexBalance(3,third,at(65)),at(70));
 const approved=pausePlan(request,at(66),'station','desk');
 const pause=pausedEvent(approved,{receivedAt:at(70),proof:'r3',id:'receipt'})!;
 const events:FlexEvent[]=[...third,{kind:'RETURN',at:at(70),proof:'r3'},pause];
 const final=(n:number)=>flexBalance(3,[...events,{kind:'DELIVER',at:n,proof:'a4',vin:'C'}],n);
 assert.throws(()=>final(at(77)-1));
 assert.equal(final(at(77)).totalLeftMs,20*day);
 assert.equal(final(at(77)).continuousMs,0);
 assert.equal(pauseWindow(final(at(77))),null);
});

test('only customers may request or withdraw, approval must name the place and receiving team',()=>{
 const basic={idempotencyKey:'1234567890',sourceHash:'a'.repeat(64),revision:0};
 const request={...basic,action:'REQUEST',plannedAt:end};
 const approve={...basic,action:'APPROVE',location:'交接点',receiver:'接收人员'};
 assert.deepEqual(flexPauseBody(request,false),request);
 assert.deepEqual(flexPauseBody(approve,true),approve);
 const cause={...basic,action:'EXCUSE',cause:'SUPPLIER',reason:'供方中断服务，已核实',fileIds:['rec']};
 assert.deepEqual(flexPauseBody(cause,true),cause);
 assert.throws(()=>flexPauseBody(cause,false));
 assert.throws(()=>flexPauseBody({...cause,fileIds:[]},true));
 // Pausing may not terminate a contract or create a claim.
 assert.throws(()=>flexPauseBody({...cause,cause:'TERMINATION'},true));
 for(const v of [approve,{...request,amountFen:0},{...request,requestedAt:1},{...request,revision:-1},{...request,plannedAt:end+0.5}])
  assert.throws(()=>flexPauseBody(v,false));
 for(const v of [request,{...approve,receiver:'  '},{...approve,action:'DECLINE'}])assert.throws(()=>flexPauseBody(v,true));
});
