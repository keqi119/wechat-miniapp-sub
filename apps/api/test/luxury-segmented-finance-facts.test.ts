import test from 'node:test';import assert from 'node:assert/strict';
import {readSubscriptionFinancials} from '../src/luxury-subscription/finance';
const payment=(id:string,billId:string,amount:number)=>({id,billId,customerId:'c',amount,status:'SUCCEEDED',providerTransactionId:'wx-'+id,succeededAt:new Date('2026-12-03T00:00:00Z'),reconciliationRequired:false,refunds:[],allocations:[]});
test('paid commitment uses verified cash amount and never used month counters',async()=>{
 const bills=[{id:'rent',orderId:'o',customerId:'c',type:'SUBSCRIPTION',amount:3000000,paidAmount:2500000,status:'PENDING',payments:[payment('r','rent',2500000)],adjustments:[],credits:[],depositApplications:[]},{id:'deposit',orderId:'o',customerId:'c',type:'DEPOSIT',amount:6000000,paidAmount:6000000,status:'PAID',payments:[payment('d','deposit',6000000)],adjustments:[],credits:[],depositApplications:[]}];
 const tx:any={bill:{findMany:async()=>bills},depositApplication:{findMany:async()=>[]},refundObligation:{findMany:async()=>[]},luxurySegmentResponsibilitySettlement:{findMany:async()=>[]}};
 const s={id:'s',orderId:'o',customerId:'c',monthlyFeeAmount:3000000,minimumPaidMonths:3};
 const v=await readSubscriptionFinancials(tx,s);assert.equal(v.paidRentAmount,2500000);assert.equal(v.minimumShortfallAmount,6500000);assert.equal(v.minimumUnpaidMonths,3);assert.equal(v.depositAvailableAmount,6000000);
});
test('confirmed but undispatched deposit refund is unavailable for another segment',async()=>{
 const source={originalPaymentAmount:6000000};
 const {canonicalHash}=await import('../src/customers/types');
 const b={id:'deposit',orderId:'o',customerId:'c',type:'DEPOSIT',amount:6000000,paidAmount:6000000,status:'PAID',payments:[payment('d','deposit',6000000)],adjustments:[],credits:[],depositApplications:[]};
 const tx:any={bill:{findMany:async()=>[b]},depositApplication:{findMany:async()=>[]},refundObligation:{findMany:async()=>[{paymentId:'d',orderId:'o',customerId:'c',amount:6000000,source,sourceHash:canonicalHash(source),refunds:[]}]},luxurySegmentResponsibilitySettlement:{findMany:async()=>[]}};
 assert.equal((await readSubscriptionFinancials(tx,{id:'s',orderId:'o',customerId:'c',monthlyFeeAmount:3000000,minimumPaidMonths:3})).depositAvailableAmount,0);
});
