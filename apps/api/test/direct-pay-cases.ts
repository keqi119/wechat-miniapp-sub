import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {BillingService} from '../src/billing/billing';
import {archiveOne} from './direct-sign-cases';

export async function payRequest(h:any,c:any,input:any){
 const base=await archiveOne(h,c,input);
 const {customer,id,bills}=base;
 const appId=c.headers['x-miniapp-appid'],openId='synthetic-'+randomUUID();
 await h.db.wechatIdentity.create({data:{customerId:c.id,appId,openId}});
 const identity={merchantId:'synthetic-merchant',payerOpenId:openId,appId};
 h.payment.identityForApp=(app:string)=>({merchantId:identity.merchantId,appId:app});
 const create=h.payment.create.bind(h.payment),refund=h.payment.refund.bind(h.payment);
 h.payment.create=async(data:any)=>{
  const result=await create(data);
  assert.deepEqual([data.payerOpenId,data.appId,data.merchantId],[openId,appId,identity.merchantId]);
  Object.assign(h.payment.payments.get(data.paymentId),identity);
  return result;
 };
 h.payment.refund=async(data:any)=>{
  assert.equal(data.merchantId,identity.merchantId);
  assert.equal(data.totalAmount,h.payment.payments.get(data.paymentId)?.amount);
  const result=await refund(data);
  Object.assign(h.payment.refunds.get(data.refundId),{merchantId:identity.merchantId});
  return {...result,merchantId:identity.merchantId};
 };
 const url=customer+'/initial-payment',body={idempotencyKey:randomUUID(),totalFen:11699700};
 await h.reject(url,{...body,totalFen:3899900},c,'MAINCAR_PAYMENT_TOTAL');
 for(const b of bills)await h.reject('/customer/bills/'+b.id+'/pay',{idempotencyKey:randomUUID()},c,'MAINCAR_INITIAL_PAYMENT_REQUIRED');
 const intent=await h.post(url,body,c);
 assert.deepEqual(await h.post(url,body,c),intent);
 assert.deepEqual(await h.post(url,{...body,idempotencyKey:randomUUID()},c),intent);
 assert.equal(h.payment.payments.size,1);
 const {paymentId}=intent;
 assert.equal(h.payment.payments.get(paymentId).amount,11699700);
 const billing=new BillingService(h.db,h.payment);
 const receipts=()=>h.db.payment.findMany({where:{bill:{orderId:id}},orderBy:{amount:'asc'}});
 const [rent,deposit]=await receipts();
 assert.deepEqual([rent.amount,deposit.amount],[3899900,7799800]);
 assert.equal(rent.id,paymentId);
 assert.equal(deposit.receiptPaymentId,rent.id);
 h.payment.capture(paymentId);
 const event={...await h.payment.query(paymentId),...identity,succeededAt:new Date().toISOString()};
 return {...base,identity,url,body,billing,receipts,deposit,rent,paymentId,event};
}
export async function paidOrder(h:any,c:any,input:any){
 const base=await payRequest(h,c,input);
 const {id,customer,root,receipts,deposit,billing,paymentId,event}=base;
 const settle=(extras={})=>billing.settle(paymentId,{...event,...extras});
 await assert.rejects(settle({amount:3899900}));
 await assert.rejects(settle({appId:'other-app'}));
 await assert.rejects(settle({payerOpenId:'other-user'}));
 await assert.rejects(billing.settle(deposit.id,{...event,amount:deposit.amount}));
 await assert.rejects(billing.settle(deposit.id,event));
 assert.equal((await h.get(customer,c)).phase,'PENDING_PAYMENT');
 assert.equal(await h.db.depositEntry.count({where:{orderId:id}}),0);
 await Promise.all([settle(),settle()]);
 await settle({status:'PENDING',transactionId:undefined});
 await assert.rejects(settle({transactionId:'different'}));
 const posted=await receipts();
 assert.equal(posted.length,2);
 for(const p of posted)assert.ok(p.status==='SUCCEEDED'&&!p.reconciliationRequired&&p.providerTransactionId===event.transactionId);
 const bills=await h.db.bill.findMany({where:{orderId:id},orderBy:{sequence:'asc'}});
 assert.deepEqual(bills.map((b:any)=>[b.type,b.paidAmount,b.status]),[['DEPOSIT',7799800,'PAID'],['SUBSCRIPTION',3899900,'PAID']]);
 const entries=await h.db.depositEntry.findMany({where:{orderId:id}});
 assert.deepEqual(entries.map((e:any)=>[e.type,e.amount]),[['RECEIPT',7799800]]);
 assert.equal((await h.get(root)).phase,'PENDING_ASSIGNMENT');
 assert.equal((await h.get(customer,c)).phase,'PENDING_ASSIGNMENT');
 assert.equal(await h.db.usageAccount.count({where:{orderId:id}}),0);
 assert.equal(h.externalCalls,0);
 return base;
}
