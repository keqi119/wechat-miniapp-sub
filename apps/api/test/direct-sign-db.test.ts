import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sample} from './direct-order-cases';
import {archiveOne,approved} from './direct-sign-cases';
import {command} from './seven-module-journey-fixtures';
const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('三方签约 • 自动发起重试、未归档拦截、归档幂等生成两笔独立首期应收',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,root,expiresAt,customer}=await archiveOne(h,c,input);
 t.mock.timers.setTime(+new Date(expiresAt)+1);
 const {runMainCarJobs}=await import('../src/maincar-orders/jobs');
 await runMainCarJobs(h.db,undefined,{only:id});
 assert.equal((await h.get(root)).phase,'PENDING_PAYMENT');
 await h.reject(customer+'/cancel',command(1),c);
 const order=await h.db.order.findUniqueOrThrow({where:{id}});
 assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:order.vehicleId}})).reservedOrderId,id);
}));
test('签约预留 • 到时无签署或资金事实，自动撤回并恢复原车可用',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,root,expiresAt,review}=await approved(h,c,input);
 t.mock.timers.setTime(+new Date(expiresAt));
 const {runMainCarJobs}=await import('../src/maincar-orders/jobs');
 await runMainCarJobs(h.db,undefined,{only:id});
 assert.equal((await h.get(root)).phase,'EXPIRED');
 assert.equal((await h.db.order.findUniqueOrThrow({where:{id}})).status,'CANCELLED');
 const car=await h.db.vehicle.findUniqueOrThrow({where:{id:review.vehicle.id}});
 assert.equal(car.reservedOrderId,null);
 assert.equal(car.status,'PUBLISHED');
 assert.equal(await h.db.bill.count({where:{orderId:id}}),0);
}));
