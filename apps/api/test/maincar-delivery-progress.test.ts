import assert from 'node:assert/strict';
import test from 'node:test';
import {orderView} from '../src/maincar-orders/views';

const row={id:'o',customerId:'c',orderId:'o',vehicleId:'first',phase:'APPROVED',vehicleSnapshot:{photos:[]},credit:{},
 monthlyFen:3899900,depositFen:7799800,handoverAt:new Date('2026-11-21T02:07:10Z'),activatedAt:new Date('2026-11-21T02:28:00Z')};
const order={id:'o',customerId:'c',vehicleId:'other',businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC',
 status:'AWAITING_HANDOVER',serviceAnchor:{firstStartDay:'2026-11-21'}};

function source(status:string){
 return {order:{findFirstOrThrow:async()=>({...order,status}),findUniqueOrThrow:async()=>({...order,status})},
  fieldHandoverTask:{findMany:async()=>[]},customer:{findUniqueOrThrow:async()=>({id:'c'})}};
}
test('直订恢复 · 后续交付未指派，不把首车已完成的任务当成当前交接或遗失的首单任务',async()=>{
 for(const staff of [false,true]){
  const view:any=await orderView(source('AWAITING_HANDOVER'),row,staff,true);
  assert.equal(view.phase,'PENDING_ASSIGNMENT');
  assert.match(view.label,/恢复/);
  assert.equal(view.activeSince,row.handoverAt);
  assert.equal(view.delivery,undefined);
  assert.ok(!view.issue);
 }
});
test('直订恢复 · 后续用车费用走本次用车账单，不能再发起首期合计支付',async()=>{
 for(const staff of [false,true]){
  const view:any=await orderView(source('AWAITING_PAYMENT'),row,staff,true);
  assert.equal(view.phase,'PAUSED');
  assert.match(view.label,/恢复/);
  assert.match(view.next,/账单/);
  assert.ok(!view.bills&&!view.delivery);
 }
});
