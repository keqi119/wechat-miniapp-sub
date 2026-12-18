import test from 'node:test';
import assert from 'node:assert/strict';
import {sample} from './direct-order-cases';
import {payRequest,paidOrder} from './direct-pay-cases';
const opts={skip:process.env.NODE_ENV!=='test'};
test('直订首期 • 一个微信支付请求分别核销月费与保证金，重放、乱序及原路退款',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,deposit,paymentId,event,billing}=await paidOrder(h,c,input);
 const refund=await h.db.refund.create({data:{paymentId:deposit.id,customerId:c.id,requestedBy:h.maker.id,approvedBy:h.reviewer.id,reason:'合成保证金部分原路退回',status:'PROCESSING',amount:50000},include:{payment:true}});
 const answer={status:'SUCCEEDED' as const,amount:refund.amount,paymentId,providerRefundId:'synthetic-refund-'+refund.id,totalAmount:11699700,merchantId:event.merchantId};
 await assert.rejects(billing.settleRefund(refund.id,{...answer,totalAmount:7799800}));
 await assert.rejects(billing.settleRefund(refund.id,{...answer,paymentId:deposit.id}));
 await billing.dispatchRefund(refund);
 await billing.settleRefund(refund.id,answer);
 const outgoing=h.payment.refunds.get(refund.id);
 assert.equal(outgoing.paymentId,paymentId);
 assert.equal(outgoing.totalAmount,11699700);
 assert.equal(await h.db.depositEntry.count({where:{orderId:id,type:'REFUND',amount:50000}}),1);
}));
test('直订首期 • 一笔应收变更后迟到的真实回执留待两项核对，不能自动安排交车',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,deposit,paymentId,event,billing,receipts,customer}=await payRequest(h,c,input);
 await h.db.bill.update({where:{id:deposit.billId},data:{status:'VOID'}});
 await billing.settle(paymentId,event);
 await billing.settle(paymentId,event);
 assert.ok((await receipts()).every((p:any)=>p.status==='SUCCEEDED'&&p.reconciliationRequired));
 assert.equal(await h.db.bill.count({where:{orderId:id,status:'PAID'}}),0);
 const view=await h.get(customer,c);
 assert.ok(view.issue);
 assert.notEqual(view.phase,'PENDING_ASSIGNMENT');
}));
