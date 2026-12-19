import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyMeterProblem} from '../src/luxury-blindbox/terminal-meter';
import {meterWindow} from '../src/luxury-blindbox/terminal-boundary';
import {flexMillis,flexRule} from '../src/luxury-blindbox/flex-policy';
const month={month:2,usedMs:flexMillis.period,allowance:1500,verifiedKm:1530,readingPending:false};
const period={status:'SETTLED',usedKm:1530,baseUsedKm:1500,packUsedKm:0,excessKm:30,excessAmount:45000,billId:'fee',sequence:2};
const fee={id:'fee',sequence:2,amount:45000,type:'MILEAGE_EXCESS',status:'PAID'};
test('a returned car and deposit refund do not substitute for monthly verification',()=>{
 for(const state of ['READY','AWAITING_READING','REVIEW_PENDING','OPEN']){
  assert.equal(monthlyMeterProblem(month,{...period,status:state},1500,null),'METER_PENDING');
 }
 assert.equal(monthlyMeterProblem(month,period,1500,fee),null);
 assert.equal(monthlyMeterProblem({...month,readingPending:true},period,1500,fee),'METER_CHANGED');
});
test('the original allowance applies once across cars and a fee belongs to this verified month',()=>{
 for(const update of [{amount:45001},{id:'else'},{sequence:3},{status:'VOID'},{type:'SUBSCRIPTION'}])
  assert.equal(monthlyMeterProblem(month,period,1500,{...fee,...update}),'METER_CHANGED');
 for(const update of [{billId:null},{usedKm:1531},{sequence:1},{baseUsedKm:1499},{packUsedKm:1},{excessKm:29},{excessAmount:0}])
  assert.equal(monthlyMeterProblem(month,{...period,...update},1500,fee),'METER_CHANGED');
 assert.equal(monthlyMeterProblem(month,period,1500,null),'METER_CHANGED');
 for(const status of ['DRAFT','REVIEWED','PENDING'])
  assert.equal(monthlyMeterProblem(month,period,1500,{...fee,status}),'METER_PENDING');
});
test('a zero excess month needs no bill but a mistaken extra one blocks closure',()=>{
 const m={...month,verifiedKm:600},p={...period,billId:null,usedKm:600,baseUsedKm:600,excessKm:0,excessAmount:0};
 assert.equal(monthlyMeterProblem(m,p,1500,null),null);
 assert.equal(monthlyMeterProblem(m,p,1500,fee),'METER_CHANGED');
});
test('the final receipt must match the signed posting and all actual assignment intervals',()=>{
 const from=Date.parse('2027-01-01T00:00:00Z'),ms=10*86400000,end=from+ms;
 const m={...month,from,to:from+flexMillis.period,usedMs:ms};
 const r={id:'use',start:from,end,delivered:'d',received:'r'};
 const use={assignments:[{id:r.id,startAt:new Date(from),endAt:new Date(end),deliveryHandoverId:'d',returnHandoverId:'r'}],
  order:{status:'SETTLING',id:'order',customerId:'owner'},r:{id:'booking'},
  signed:{ruleVersionId:flexRule,packageHash:'pack',contractId:'contract'}} as any;
 const basis={state:'EXPIRED',contractId:'contract',packageHash:'pack',receivedAt:end,reservationId:'booking',receipts:[r]};
 const post={ctx:{basis},row:{orderId:'order',customerId:'owner'},
  source:{confirmedAt:end+1,amounts:{paidMonths:2,usedMs:flexMillis.period+ms}}} as any;
 assert.deepEqual(meterWindow(use,m,post),{end,allowance:1500,short:true});
 assert.throws(()=>meterWindow(use,m));
 for(const change of [{state:'PAUSED'},{receivedAt:end-1},{receipts:[{...r,received:'other'}]},
  {contractId:'old'},{packageHash:'changed'},{reservationId:'different'}])
  assert.throws(()=>meterWindow(use,m,{...post,ctx:{basis:{...basis,...change}}}));
 for(const change of [{currentAssignmentId:'live'},{status:'ACTIVE'},{customerId:'other'},{id:'different'}])
  assert.throws(()=>meterWindow({...use,order:{...use.order,...change}},m,post));
 assert.throws(()=>meterWindow(use,m,{...post,source:{...post.source,confirmedAt:end-1}}));
 assert.throws(()=>meterWindow(use,{...m,usedMs:ms-1},post));
 assert.throws(()=>meterWindow(use,{...m,from:from+1},post));
 assert.throws(()=>meterWindow(use,{...m,month:1},post));
 assert.deepEqual(meterWindow(use,{...m,usedMs:flexMillis.period}),{end:m.to,allowance:1500,short:false});
});
