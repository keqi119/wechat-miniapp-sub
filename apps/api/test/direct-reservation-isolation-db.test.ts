import test from 'node:test';
import assert from 'node:assert/strict';
import {missingDocuments} from './private-documents';
import {configure,orders,ops,optionRoute,sample,selection} from './direct-order-cases';
import {mainCarCustomer} from './maincar-request-fixture';
import {command} from './seven-module-journey-fixtures';
import {runMainCarJobs} from '../src/maincar-orders/jobs';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('直订预留 · 期限不一致不误报已释放，原证据恢复后同一单恰好释放一次',opts,async t=>sample(t,async(h,c,input)=>{
 await configure(h,2);
 const data=selection(input,await h.get(optionRoute(input),c));
 const placed=await h.post(orders,data,c),id=placed.id;
 const car=()=>h.db.vehicle.findUniqueOrThrow({where:{id:data.vehicleId}});
 const original=await h.db.vehicleHold.findUniqueOrThrow({where:{checkoutId:id}});
 assert.equal((await car()).holdId,original.id);
 await h.db.vehicleHold.update({where:{id:original.id},data:{expiresAt:new Date(+original.expiresAt+1)}});
 const other=await mainCarCustomer(h,'另一客户');
 const count=()=>h.db.auditLog.count({where:{action:'EXPIRE',resourceType:'maincar-orders',resourceId:id}});
 // Keep only the synthetic login sessions alive beyond the two-hour vehicle hold.
 await h.db.customerSession.updateMany({where:{customerId:{in:[c.id,other.id]}},data:{expiresAt:new Date(Date.now()+4*3600000)}});
 t.mock.timers.tick(2*3600000);
 assert.equal((await h.get(orders,other)).total,0);
 assert.equal((await h.get(ops+'?q=NO-SUCH-ORDER')).total,0);
 for(const current of [(await h.get(ops+'?q='+id)).items[0],await h.get(ops+'/'+id),await h.get(orders+'/'+id,c),(await h.get(orders,c)).items[0]]){
  assert.equal(current.phase,'EXCEPTION');assert.equal(current.id,id);
  assert.match(current.issue,/预留.*核对/);assert.doesNotMatch(current.issue,/已释放/);
  assert.equal(current.checks,undefined);
 }
 assert.equal((await car()).holdId,original.id);
 assert.equal((await h.db.mainCarCheckout.findUniqueOrThrow({where:{id}})).phase,'PENDING_REVIEW');
 await h.reject(ops+'/'+id+'/review',{...command(placed.revision),decision:'REJECTED',reason:'合成核对'},h.reviewer,'CHECKOUT_EXPIRED');
 await assert.rejects(runMainCarJobs(h.db,undefined,{only:id}),(e:any)=>e.getResponse().error.code==='MAINCAR_HOLD_MISMATCH');
 assert.equal(await count(),0);
 await h.db.vehicleHold.update({where:{id:original.id},data:{expiresAt:original.expiresAt}});
 await Promise.all([runMainCarJobs(h.db,undefined,{only:id}),h.get(orders+'/'+id,c)]);
 await runMainCarJobs(h.db,undefined,{only:id});
 assert.equal((await h.get(ops+'/'+id)).phase,'EXPIRED');
 assert.equal((await car()).holdId,null);
 assert.equal(await count(),1);
 assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{checkoutId:id}})).status,'RELEASED');
 assert.equal(h.externalCalls,0);
}));
