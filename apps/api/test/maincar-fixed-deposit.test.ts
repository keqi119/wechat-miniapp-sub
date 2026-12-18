import test from 'node:test';
import assert from 'node:assert/strict';
import {breachCalculation} from '../src/luxury-subscription/customer-claims-policy';
import {subscriptionSettlementAmounts} from '../src/luxury-subscription/finance-policy';
import {monthlyBillingPolicy} from '../src/luxury-maincar/monthly-version';

const fees={3:3500000,6:3300000,12:3100000};
const deposits={3:7100001,6:4400400,12:6000000};
function source(months:3|6|12){
 const monthlyFeeAmount=fees[months],depositAmount=deposits[months];
 const main={documentRelease:'R4',billingPolicy:monthlyBillingPolicy,months,monthlyFeeAmount,depositKind:'FIXED',depositAmount,termDepositAmounts:deposits,termMonthlyFees:fees};
 return {main,order:{finalPlanSnapshot:{mainCarSnapshot:main}},subscription:{monthlyFeeAmount,depositRequiredAmount:depositAmount,availableMonths:months}};
}
const amounts={kind:'CUSTOMER_BREACH' as const,monthlyFeeAmount:fees[3],minimumPaidMonths:3,paidRentAmount:0,
 remainingUnperformedRentAmount:0,depositAvailableAmount:3000000,priorTerminal:false};

test('主驾核定金额沿用签约周期的固定保证金，不能改用当期月费的两倍',()=>{
 for(const months of [3,6,12] as const){
  const {order,subscription}=source(months);
  assert.deepEqual(breachCalculation(order,subscription),{basis:'R4_SIGNED_DEPOSIT',depositAmount:deposits[months],amount:deposits[months]});
  assert.throws(()=>breachCalculation(order,{...subscription,depositRequiredAmount:fees[months]*2}));
 }
});
test('仍核对选中档及原始签约来源，旧单和缺少保证金映射的合同保持旧口径',()=>{
 const {main,subscription}=source(6);
 for(const patch of [{months:3},{months:1},{billingPolicy:undefined},{depositKind:'TWO_MONTHS'},{termDepositAmounts:undefined},
  {termDepositAmounts:{...deposits,6:fees[6]*2}},{monthlyFeeAmount:1},{termMonthlyFees:{...fees,6:1}}]){
  assert.throws(()=>breachCalculation({finalPlanSnapshot:{mainCarSnapshot:{...main,...patch}}},subscription));
 }
 const before={finalPlanSnapshot:{mainCarSnapshot:{documentRelease:'R4',depositAmount:2*fees[6]}}};
 assert.equal(breachCalculation(before,{...subscription,depositRequiredAmount:2*fees[6]}).amount,2*fees[6]);
 assert.deepEqual(breachCalculation({finalPlanSnapshot:{mainCarSnapshot:{}}},subscription),{monthlyFeeAmount:fees[6],months:2,amount:fees[6]*2});
});
test('已核定的履约保证金是固定金额上限，可用余额只影响冲抵，未核定时不放宽旧限额',()=>{
 const fixed={...amounts,signedDepositAmount:deposits[3],breachChargeAmount:deposits[3]};
 const full=subscriptionSettlementAmounts(fixed);
 assert.equal(full.chargeAmount,deposits[3]);
 assert.equal(full.additionalPaymentAmount,deposits[3]-amounts.depositAvailableAmount);
 assert.equal(subscriptionSettlementAmounts({...fixed,breachChargeAmount:500000}).chargeAmount,500000);
 assert.throws(()=>subscriptionSettlementAmounts({...amounts,breachChargeAmount:deposits[3]}));
 for(const signedDepositAmount of [0,-1,1.2,null,2147483648,deposits[6]]){
  assert.throws(()=>subscriptionSettlementAmounts({...fixed,signedDepositAmount:signedDepositAmount as number,breachChargeAmount:deposits[6]+1}));
 }
});
