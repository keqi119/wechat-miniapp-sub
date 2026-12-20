import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {monthlyBillingPolicy} from '../src/luxury-maincar/monthly-version';
import {orderRefundProgress,refundSummary,settlementStep} from '../src/maincar-orders/refund-progress';

const amounts={refundAmount:3800000,rentRefundAmount:120001,depositAppliedAmount:100};
const receipt=(kind:'deposit'|'rent',amount:number,completedAmount:number,proof:string)=>({
 kind,id:kind,amount,completedAmount,remainingAmount:amount-completedAmount,
 requiresRefundSourceReview:false,refunds:[{sameDebt:true,amount:completedAmount,receiptIdentity:proof,status:'SUCCEEDED'}]
});
const rent=receipt('rent',120001,120001,'A'),deposit=receipt('deposit',3800000,500000,'B');
test('主驾结算 • 已退只认本次原收款的核实回执，不把处理中或以前的退款算入',()=>{
 const row={...deposit,refunds:[...deposit.refunds,
  {sameDebt:false,status:'SUCCEEDED',amount:1,receiptIdentity:'C'},
  {sameDebt:true,status:'PROCESSING',amount:3300000,receiptIdentity:''}]};
 assert.deepEqual(refundSummary(amounts,[rent,row],false),{state:'PARTIAL',depositAppliedFen:100,remainingFen:3300000,
  rent:{dueFen:120001,refundedFen:120001},deposit:{dueFen:3800000,refundedFen:500000}});
 const waiting={...row,completedAmount:0,remainingAmount:row.amount,refunds:row.refunds.slice(1)};
 assert.equal(refundSummary({...amounts,rentRefundAmount:0},[waiting],false).state,'PENDING');
});
test('主驾结算 • 缺义务、错分项、金额不一致、重复及未核验回执不能显示已退',()=>{
 const altered=[
  {id:'rent'},{kind:'rent'},{remainingAmount:2},{completedAmount:500000.5},{amount:3800001},
  {requiresRefundSourceReview:true},{refunds:[]},{refunds:rent.refunds},
  {refunds:[{...deposit.refunds[0],receiptIdentity:'A'}]},
  {refunds:[{...deposit.refunds[0],receiptIdentity:null}]},
  {refunds:[{...deposit.refunds[0],amount:10}]}
 ];
 for(const change of altered)assert.throws(()=>refundSummary(amounts,[rent,{...deposit,...change}],false));
 assert.throws(()=>refundSummary(amounts,[rent],false));
 assert.throws(()=>refundSummary(amounts,[deposit,rent],true));
 assert.throws(()=>refundSummary({...amounts,depositAppliedAmount:-1},[rent,deposit],false));
 assert.throws(()=>refundSummary({...amounts,rentRefundAmount:null},[rent,deposit],false));
});
test('主驾结算 • 到期无退款与已退清有独立状态，订阅费和保证金的回执先后次序不影响结果',()=>{
 const full=receipt('deposit',3800000,3800000,'X');
 assert.equal(refundSummary({refundAmount:0,depositAppliedAmount:100},[],true).state,'NO_REFUND');
 assert.equal(refundSummary(amounts,[full,rent],false).state,'REFUNDED');
 assert.deepEqual(refundSummary(amounts,[rent,full],true),refundSummary(amounts,[full,rent],false));
});

test('主驾结算 • 同单同版才提示核对，异议未决、多份候选和不一致来源均不催确认',async()=>{
 const s={id:'s',orderId:'o',customerId:'c',snapshotHash:'snapshot',revision:4};
 const source={billingPolicy:monthlyBillingPolicy,subscriptionSnapshotHash:s.snapshotHash,
  subscriptionId:s.id,orderId:s.orderId,customerId:s.customerId,kind:'CUSTOMER_BREACH',
  amounts,subscriptionRevision:s.revision};
 const record={...source,source,sourceHash:canonicalHash(source),status:'REVIEWED'};
 const read=(...rows:any[])=>settlementStep({luxurySubscriptionSettlement:{findMany:async()=>rows}},s);
 assert.equal(await read(),null);
 assert.equal((await read(record))?.settlementStep,'CUSTOMER');
 assert.equal((await read({...record,customerConfirmedAt:new Date()}))?.settlementStep,'PLATFORM');
 assert.equal((await read({...record,resolutionReviewedAt:new Date()}))?.settlementStep,'PLATFORM');
 assert.equal((await read({...record,customerDecision:'OBJECTED'}))?.settlementStep,'DISPUTED');
 for(const rows of [[record,record],[{...record,sourceHash:'wrong'}],
  [{...record,source:{...source,customerId:'another'}}],
  [{...record,source:{...source,subscriptionRevision:3},sourceHash:canonicalHash({...source,subscriptionRevision:3})}]]){
  const value=await read(...rows);
  assert.equal(value?.settlementStep,'REVIEW');
  assert.doesNotMatch(JSON.stringify(value),/customerId|预约恢复|需要确认|已退/);
 }
});

test('主驾结算 • 已起租但结算凭据无法核实时，不返回旧金额或提示退款成功',async()=>{
 const tx={order:{findUnique:async()=>null}};
 const record=await orderRefundProgress(tx,{id:'ours',customerId:'buyer'},'COMPLETED');
 assert.deepEqual(record.refundProgress,{orderId:'ours',state:'REVIEW'});
 assert.doesNotMatch(JSON.stringify(record),/已退|退款已核实|dueFen|remainingFen|已完成/);
 const failed={order:{findUnique:async()=>{throw Error('storage unavailable');}}};
 await assert.rejects(orderRefundProgress(failed,{id:'ours'},'SETTLING'),/storage unavailable/);
});
