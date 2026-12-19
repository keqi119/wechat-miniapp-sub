import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sample,orders,ops} from './direct-order-cases';
import {archiveOne} from './direct-sign-cases';

import {payRequest} from './direct-pay-cases';
import {retryAssignments} from '../src/maincar-orders/delivery';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('直订首期 · 同号订单的列表、详情与实际支付拦截一致，读取不写入付款或交付',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,root,customer,bills}=await archiveOne(h,c,input);
 const initial=await h.get(customer,c);
 assert.deepEqual(initial.fees,{monthlyFen:3899900,depositFen:7799800,totalFen:11699700});
 const deposit=bills.find((b:any)=>b.type==='DEPOSIT');
 const closed=await h.db.bill.update({where:{id:deposit.id},data:{status:'VOID'}});
 await h.db.wechatIdentity.create({data:{customerId:c.id,appId:c.headers['x-miniapp-appid'],openId:'synthetic-'+randomUUID()}});
 const url=customer+'/initial-payment';
 await h.reject(url,{idempotencyKey:randomUUID(),totalFen:11699700},c,'BILL_NOT_PAYABLE');
 const customerList=await h.get(orders+'?q='+id,c),staffList=await h.get(ops+'?q='+id);
 assert.equal(customerList.total,1);assert.equal(staffList.total,1);
 for(const view of [await h.get(customer,c),customerList.items[0],await h.get(root),staffList.items[0]]){
  assert.equal(view.id,id);assert.equal(view.phase,'EXCEPTION');
  assert.deepEqual(view.fees,initial.fees);
  assert.doesNotMatch(JSON.stringify(view),/providerTransactionId|reconciliationRequired|receiptPaymentId|payments|commercialHash/);
  assert.doesNotMatch(view.next,/核对并支付/);
  assert.match(view.issue,view.customer?/履约保证金.*作废/:/请勿重复支付/);
 }
 assert.deepEqual(await h.db.bill.findUniqueOrThrow({where:{id:deposit.id}}),closed);
 assert.equal(await h.db.payment.count({where:{bill:{orderId:id}}}),0);
 assert.equal(await h.db.fieldHandoverTask.count({where:{orderId:id}}),0);
 assert.equal((await h.db.order.findUniqueOrThrow({where:{id}})).status,'AWAITING_PAYMENT');
 assert.equal(h.externalCalls,0);
}));
test('直订首期 · 已收齐后保险出现缺口时仅后台展示核验区间，恢复后原任务推进一次',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,customer,root,billing,paymentId,event}=await payRequest(h,c,input);
 const order=await h.db.order.findUniqueOrThrow({where:{id}});
 const file=await h.db.insurancePolicyFile.findFirstOrThrow({where:{vehicleIds:{has:order.vehicleId}}});
 const cover=await h.db.insurancePolicyVersion.findFirstOrThrow({where:{policyId:file.policyId}});
 const where={id:cover.id};
 await h.db.insurancePolicyVersion.update({where,data:{endAt:new Date('2026-12-20T00:00:01+08:00')}});
 await billing.settle(paymentId,event);
 const member=await h.get(customer,c),staff=await h.get(root);
 assert.equal(staff.phase,'EXCEPTION');assert.equal(member.phase,staff.phase);
 assert.match(staff.issue,/首期已核清/);
 assert.match(staff.issue,/(交强险|商业险)保障缺口.*2026-12-20 00:00:01/);
 assert.match(member.issue,/首期已核清/);
 assert.doesNotMatch(member.issue,/商业险|交强险|2026-|INSURANCE|DELIVERY/);
 assert.equal(JSON.stringify(member).includes(file.policyId),false);
 assert.equal((await h.db.fieldHandoverTask.count({where:{orderId:id}})),0);
 assert.equal(await h.db.bill.count({where:{orderId:id,status:'PAID'}}),2);
 const lookup={checkoutId_action:{checkoutId:id,action:'ARRANGE_DELIVERY'}};
 const job=await h.db.mainCarOrderJob.findUniqueOrThrow({where:lookup});
 assert.equal(job.phase,'RETRY');
 await h.db.insurancePolicyVersion.update({where,data:{endAt:cover.endAt}});
 assert.doesNotMatch((await h.get(root)).issue,/保障缺口/);
 t.mock.timers.setTime(+job.runAfter+1);
 await retryAssignments(h.db,id);
 await retryAssignments(h.db,id);
 assert.equal((await h.get(customer,c)).phase,'PENDING_ASSIGNMENT');
 assert.equal((await h.get(root)).phase,'PENDING_ASSIGNMENT');
 assert.equal(await h.db.fieldHandoverTask.count({where:{orderId:id}}),1);
 assert.equal(await h.db.payment.count({where:{bill:{orderId:id}}}),2);
 assert.equal(h.externalCalls,0);
}));
