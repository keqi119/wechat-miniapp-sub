import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {exitRent,verifiedExitReduction} from '../src/luxury-subscription/monthly-exit-value';
import {prepaidMonthMs} from '../src/luxury-subscription/monthly-policy';
import {monthlyBillingPolicy,monthlyExitRule} from '../src/luxury-maincar/monthly-version';

const fee=3899900,unused=2599933;
const receipt={id:'p',amount:fee,billId:'b',status:'SUCCEEDED',customerId:'c',succeededAt:new Date(1),
 providerTransactionId:'proof',appId:'isolated',refunds:[],allocations:[]};
const bill={id:'b',status:'PAID',orderId:'o',customerId:'c',type:'SUBSCRIPTION',sequence:2,amount:fee,paidAmount:fee,
 payments:[receipt],credits:[],adjustments:[],depositApplications:[],segmentReductions:[]};
const period={billId:'b',amount:fee,sequence:2,month:1,usedMs:prepaidMonthMs/3,unusedAmount:unused};
const amount={formula:monthlyBillingPolicy,months:[period]};
const invalid=(e:any)=>e.getResponse?.().error?.code==='TERMINATION_PRICE_SOURCE';
test('仅按确认的未履行量冲减原预付账单，分笔收款顺序不影响核对',()=>{
 const result=exitRent(amount,[bill],[]);
 assert.equal(result?.summary.performedRentAmount,1299967);
 assert.equal(result?.summary.rentRefundAmount,2599933);
 assert.equal(result?.review,false);
 assert.equal(result?.lines[0].month,1);
 assert.equal(result?.lines[0].sequence,2);
 const p=[{...receipt,amount:1200},{...receipt,id:'p2',amount:fee-1200,providerTransactionId:'proof2'}];
 const single=exitRent(amount,[{...bill,payments:p}],[]);
 assert.equal(single.review,false);
 assert.deepEqual(exitRent(amount,[{...bill,payments:[...p].reverse()}],[]),single);
 assert.notEqual(single.lines[0].fundingHash,result.lines[0].fundingHash);
 assert.equal(exitRent({...amount,months:[{...period,usedMs:prepaidMonthMs,unusedAmount:0}]},[bill],[]).lines.length,0);
 assert.equal(exitRent({...amount,months:[]},[],[]).summary.rentRefundAmount,0);
});
test('已有冲减、资金未决、非本账单、重复月份和异常金额不能出具第二笔退款',()=>{
 for(const change of [{paidAmount:0},{status:'PENDING'},{payments:[]},
  {payments:[{...receipt,reconciliationRequired:true}]},{payments:[{...receipt,providerTransactionId:null}]},
  {payments:[{...receipt,billId:'foreign'}]},{payments:[{...receipt,customerId:'other'}]},
  {payments:[{...receipt,refunds:[{status:'PENDING_APPROVAL'}]}]},
  {segmentReductions:[{amount:110}]},{credits:[{}]},{depositApplications:[{}]},{adjustments:[{}]}]){
  const r=exitRent(amount,[{...bill,...change}],[]);
  assert.equal(r.review,true);assert.deepEqual(r.lines,[]);
 }
 assert.equal(exitRent(amount,[bill],['p']).review,true);
 for(const p of [{usedMs:1},{usedMs:-1},{month:0},{sequence:3},{unusedAmount:unused-1},{billId:'other'},{amount:fee+1}])
  assert.throws(()=>exitRent({...amount,months:[{...period,...p}]},[bill],[]),invalid);
 assert.throws(()=>exitRent({...amount,months:[period,period]},[bill,bill],[]),invalid);
 assert.throws(()=>exitRent({...amount,formula:'OTHER'},[bill],[]),invalid);
});
test('退款复核需要匹配原结清单、月费凭据、客户确认及冻结规则',()=>{
 const {lines,summary}=exitRent(amount,[bill],[]);
 const source={monthlyExit:{rule:monthlyExitRule,lines},termination:{amounts:amount},amounts:summary,
  kind:'VOLUNTARY_TERMINATION',orderId:'o',customerId:'c',subscriptionId:'s',billingPolicy:monthlyBillingPolicy};
 const signed={id:'st',orderId:'o',customerId:'c',kind:source.kind,source,sourceHash:canonicalHash(source),status:'EXECUTED',
  subscriptionId:'s',terminalKey:'s',customerConfirmedAt:new Date(2),reviewedAt:new Date(3),executedAt:new Date(4)};
 const reduction={orderId:'o',customerId:'c',amount:unused,billId:'b',confirmedAt:signed.customerConfirmedAt,
  reason:'MONTHLY_EXIT',source:{refs:{settlementHash:signed.sourceHash,settlementId:'st',fundingHash:lines[0].fundingHash}}};
 assert.equal(verifiedExitReduction(signed,reduction,receipt),true);
 for(const p of [{sourceHash:'0'.repeat(64)},{id:'other'},{orderId:'x'},{customerId:'x'},{kind:'MATURITY'},
  {terminalKey:null},{customerConfirmedAt:null},{reviewedAt:null},{status:'REVIEWED'},{executedAt:null}])
  assert.equal(verifiedExitReduction({...signed,...p},reduction,receipt),false);
 assert.equal(verifiedExitReduction(signed,{...reduction,amount:1},receipt),false);
 assert.equal(verifiedExitReduction(signed,reduction,{...receipt,id:'foreign'}),false);
});
