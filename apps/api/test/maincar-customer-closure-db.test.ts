import test from 'node:test';
import assert from 'node:assert/strict';
import {exerciseFirstOrder,type MainCarCheck} from './maincar-first-journey';
import {missingDocuments} from './private-documents';

const day=86400000;
for(const overLimit of [false,true]){
 test('主驾客户结算独立验收 · '+(overLimit?'换回后同月只计新增超里程':'首单到原路退回保证金，无需合作商月结'),
  {skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7')},async t=>{
   const trace:MainCarCheck[]=[];
   await exerciseFirstOrder(t,overLimit,{through:'CUSTOMER_CLOSED',async inspect(s){trace.push(s);}});
   const stages=['PAUSE_APPROVED','PAUSED','RESERVED','RESUMED','SCENE_OUT','SCENE_BACK','DUE_2','MONTH_2'];
   if(!overLimit)stages.push('DUE_3','MONTH_3','RETURNED','MATURITY','REFUND_READY','CLOSED');
   assert.deepEqual(trace.map(s=>s.phase),stages);
   assert.equal(new Set(trace.map(s=>s.requestId)).size,1);
   assert.equal(new Set(trace.map(s=>s.orderId)).size,1);
   const at=(phase:MainCarCheck['phase'])=>trace.find(s=>s.phase===phase)!;
   assert.ok(trace[0].requestId&&trace[0].orderId);
   assert.deepEqual(trace.slice(0,4).map(s=>[s.paidMs/day,s.remainingMs/day,s.receivedFen]),[
    [22,82,11699700],[20,80,11699700],[20,80,11699700],[20,80,11699700]
   ]);
   assert.equal(at('SCENE_OUT').model,'Urus');
   assert.equal(at('SCENE_BACK').model,'488 Spider');
   assert.notEqual(at('SCENE_OUT').vehicleId,at('SCENE_BACK').vehicleId);
   assert.equal(at('SCENE_BACK').receivedFen,11699700+240009+80000);
   assert.equal(at('DUE_2').paidMs,3*day);
   assert.equal(at('MONTH_2').paidMs,30*day);
   assert.equal(at('MONTH_2').excessFen,overLimit?45000:0);
   if(overLimit)return;
   assert.equal(at('MONTH_3').paidMs,30*day);
   assert.equal(at('RETURNED').usedMs,90*day);
   assert.equal(at('REFUND_READY').orderStatus,'SETTLING');
   assert.equal(at('REFUND_READY').returnedFen,0);
   assert.equal(at('CLOSED').orderStatus,'COMPLETED');
   assert.equal(at('CLOSED').returnedFen,7799800);
   assert.equal(at('CLOSED').receivedFen-at('CLOSED').returnedFen,12019709);
  });
}
