import assert from 'node:assert/strict';
import test from 'node:test';
import {cancelPendingResumption} from '../src/maincar-orders/delivery';
import {usageStep} from '../src/maincar-orders/usage-progress';
import {orderView} from '../src/maincar-orders/views';

const row={id:'o',customerId:'c',orderId:'o',vehicleId:'first',phase:'APPROVED',vehicleSnapshot:{photos:[]},credit:{},
 monthlyFen:3899900,depositFen:7799800,handoverAt:new Date('2026-11-21T02:07:10Z'),activatedAt:new Date('2026-11-21T02:28:00Z')};
const order={id:'o',customerId:'c',vehicleId:'other',businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC',
 status:'AWAITING_HANDOVER',serviceAnchor:{firstStartDay:'2026-11-21'}};

function source(status:string){
 return {order:{findFirstOrThrow:async()=>({...order,status}),findUniqueOrThrow:async()=>({...order,status})},
  fieldHandoverTask:{findMany:async()=>[]},luxuryServiceSegment:{findFirst:async()=>null},customer:{findUniqueOrThrow:async()=>({id:'c'})}};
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

test('直订恢复 · 只有未派发、没有现场凭据的当段自动任务才可随批准的取消一起撤销',async()=>{
 const order={id:'o',businessKind:'LUXURY_MAINCAR',serviceAnchor:{}};
 const segment={id:'next',vehicleId:'other'};
 const writes:any[]=[],logs:any[]=[];
 let status='ASSIGNED',createdBy='maincar-orders';
 const tx={fieldHandoverTask:{
  findUnique:async({where}:any)=>{
   assert.deepEqual(where.orderId_batchKey,{orderId:'o',batchKey:'DELIVERY:SEGMENT:next'});
   return {id:'current',status,createdBy,version:8};
  },
  updateMany:async({where,data}:any)=>{
   assert.deepEqual(where,{orderId:'o',id:'current',batchKey:'DELIVERY:SEGMENT:next',type:'DELIVERY',version:8,
    luxurySegmentId:'next',vehicleId:'other',assigneeId:null,currentHandoverId:null,status:'AWAITING_ASSIGNMENT',files:{none:{}},handovers:{none:{}}});
   assert.equal(data.status,'CANCELLED');assert.deepEqual(data.version,{increment:1});
   if(where.status!==status)return {count:0};
   writes.push(where.id);status=data.status;return {count:1};
  }
 },auditLog:{create:async({data}:any)=>logs.push(data)}};
 await assert.rejects(cancelPendingResumption(tx,order,segment,'maker'),(e:any)=>e.getStatus()===409&&e.getResponse().error.code==='MAINCAR_RESUME_TASK_ACTIVE');
 assert.equal(logs.length,0);
 status='AWAITING_ASSIGNMENT';createdBy='manual';
 await cancelPendingResumption(tx,order,segment,'maker');
 assert.equal(writes.length,0);
 createdBy='maincar-orders';
 await cancelPendingResumption(tx,order,segment,'maker');
 await cancelPendingResumption(tx,order,segment,'maker');
 assert.deepEqual(writes,['current']);
 assert.equal(logs.length,1);
 assert.deepEqual(logs[0].data,{orderId:'o',segmentId:'next',actorId:'maker'});
});

test('直订用车 · 预约取消期间不交车，暂停审批不提前停止计时，归还与结算区分处理',()=>{
 const awaiting={status:'ACTIVE',returnRequestedAt:new Date()};
 assert.equal(usageStep(awaiting,false)?.label,'暂停待审核');
 assert.match(usageStep({...awaiting,pauseApprovedAt:new Date()},false)?.next??'',/继续计时/);
 assert.equal(usageStep({status:'REQUESTED'},true)?.label,'恢复预约待确认');
 assert.match(usageStep({status:'CANCEL_REQUESTED'},true)?.next??'',/不交车/);
 assert.equal(usageStep(null,true,'RETURN_REVIEW')?.phase,'PAUSED');
 for(const exhausted of ['EXHAUSTED','EXPIRED']){
  assert.equal(usageStep(null,true,exhausted)?.phase,'SETTLING');
  assert.equal(usageStep(null,false,exhausted)?.label,'待还车');
 }
 assert.equal(usageStep({status:'CONFIRMED'},true),null);
});
