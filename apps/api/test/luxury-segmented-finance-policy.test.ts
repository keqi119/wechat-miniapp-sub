import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyReturnAllowance} from '../src/usage/segmented';
import {subscriptionSettlementAmounts} from '../src/luxury-subscription/finance-policy';
import {earlyReturnScenarioPrice} from '../src/luxury-scenarios/early-return';
import {projectBillBalance} from '../src/billing/bill-balance';
import {settlementDeadline} from '../src/luxury-scenarios/deadlines';

test('monthly allowance is configurable, only voluntary partial months prorate upwards',()=>{
 assert.equal(monthlyReturnAllowance(1800,31,10,true),581);
 assert.equal(monthlyReturnAllowance(1800,31,10,false),1800);
 assert.equal(monthlyReturnAllowance(1800,31,31,true),1800);
 assert.equal(monthlyReturnAllowance(0,28,1,true),0);
 assert.throws(()=>monthlyReturnAllowance(1800,28,29,true));
});
const amounts={monthlyFeeAmount:3000000,minimumPaidMonths:3,paidRentAmount:3000000,remainingUnperformedRentAmount:6000000,depositAvailableAmount:6000000,priorTerminal:false};
test('maturity consumes deposit against missing minimum paid rent without inventing cash',()=>{
 const v=subscriptionSettlementAmounts({...amounts,kind:'MATURITY'});
 assert.equal(v.chargeAmount,6000000);assert.equal(v.depositAppliedAmount,6000000);assert.equal(v.additionalPaymentAmount,0);assert.equal(v.refundAmount,0);
 assert.equal(subscriptionSettlementAmounts({...amounts,kind:'MATURITY',paidRentAmount:2500000}).additionalPaymentAmount,500000);
 const b=projectBillBalance({grossAmount:6000000,netCashAppliedAmount:0,serviceReductionAmount:0,creditAmount:0,depositAppliedAmount:6000000});
 assert.equal(b.payableAmount,0);assert.equal(b.netCashAppliedAmount,0);
 assert.throws(()=>projectBillBalance({grossAmount:100,netCashAppliedAmount:50,serviceReductionAmount:0,creditAmount:0,depositAppliedAmount:51}));
});
test('termination caps compensation and excludes later maturity of the same commitment',()=>{
 assert.equal(subscriptionSettlementAmounts({...amounts,kind:'VOLUNTARY_TERMINATION'}).chargeAmount,3000000);
 assert.equal(subscriptionSettlementAmounts({...amounts,kind:'VOLUNTARY_TERMINATION',remainingUnperformedRentAmount:50}).chargeAmount,50);
 assert.equal(subscriptionSettlementAmounts({...amounts,kind:'PROVIDER_TERMINATION'}).chargeAmount,0);
 assert.throws(()=>subscriptionSettlementAmounts({...amounts,kind:'MATURITY',priorTerminal:true}));
});
test('fulfilled deposit return does not itself require expiry',()=>{
 assert.equal(subscriptionSettlementAmounts({...amounts,kind:'MINIMUM_FULFILLED',paidRentAmount:9000000}).refundAmount,6000000);
});
test('scenario early return keeps 800, rounds occupied days up with 3-day floor, caps transport',()=>{
 const v={actualStartAt:0,actualReturnAt:86400000,confirmedDays:14,dailyUpgradeFen:5000,confirmedTransportFen:30000,performedTransportFen:12000};
 assert.deepEqual(earlyReturnScenarioPrice(v),{chargedDays:3,serviceFeeFen:80000,upgradeFen:15000,transportFen:12000,totalFen:107000});
 assert.equal(earlyReturnScenarioPrice({...v,actualReturnAt:3*86400000+1}).chargedDays,4);
 assert.throws(()=>earlyReturnScenarioPrice({...v,performedTransportFen:30001}));
 assert.throws(()=>earlyReturnScenarioPrice({...v,actualReturnAt:15*86400000}));
});
test('new refund rule is seven working days and old rule remains three',()=>{
 const d=new Date('2026-11-16T00:00:00Z');
 assert.equal(settlementDeadline(d,7)?.workingDays,7);
 assert.equal(settlementDeadline(d)?.workingDays,3);
 assert.ok(Date.parse(settlementDeadline(d,7)!.dueAt!)>Date.parse(settlementDeadline(d)!.dueAt!));
});
