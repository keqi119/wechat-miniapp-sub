import test from 'node:test';
import assert from 'node:assert/strict';
import {exerciseFirstOrder,type MainCarCheck} from './maincar-first-journey';
import {missingDocuments} from './private-documents';

const skip=process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice');
test('直订同单 • 场景用车跨续月后换回，分车读数、同月里程、单次服务费及原路退款',{skip},async t=>{
 const trace:MainCarCheck[]=[];
 await exerciseFirstOrder(t,false,{through:'CUSTOMER_CLOSED',directCheckout:true,crossRenewal:true,
  async inspect(row){trace.push(row);}});
 assert.deepEqual(trace.map(x=>x.phase),['PAUSE_APPROVED','PAUSED','RESERVED','RESUMED','SCENE_OUT',
  'DUE_2','MONTH_2','SCENE_BACK','DUE_3','MONTH_3','RETURNED','MATURITY','REFUND_READY','CLOSED']);
 assert.equal(new Set(trace.map(x=>x.orderId)).size,1);
 assert.ok(trace.every(x=>x.requestId===x.orderId&&x.excessFen===0));
 const day=86400000,fee=3899900,deposit=7799800,scene=3*80003+80000;
 const [delivered,due,renewed,back]=trace.slice(4,8);
 assert.equal(delivered.model,'Urus');
 assert.equal(due.vehicleId,delivered.vehicleId);
 assert.equal(renewed.vehicleId,delivered.vehicleId);
 assert.equal(renewed.usedMs,30*day);
 assert.equal(renewed.paidMs,30*day);
 assert.equal(back.vehicleId,trace[3].vehicleId);
 assert.equal(back.model,'488 Spider');
 assert.equal(back.usedMs,31*day+60000);
 assert.equal(back.paidMs,29*day-60000);
 assert.equal(due.receivedFen,deposit+fee+scene);
 assert.equal(back.receivedFen,due.receivedFen+fee);
 assert.equal(trace[10].usedMs,90*day);
 assert.equal(trace[13].orderStatus,'COMPLETED');
 assert.equal(trace[13].returnedFen,deposit);
 assert.equal(trace[13].receivedFen-trace[13].returnedFen,3*fee+scene);
});
