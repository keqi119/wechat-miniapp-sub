import test from 'node:test';
import assert from 'node:assert/strict';
import {accidentChargeAmount,severeBreachCharge,ordinaryBreachElapsed} from '../src/luxury-subscription/customer-claims-policy';
import {subscriptionSettlementAmounts} from '../src/luxury-subscription/finance-policy';
test('customer breach charges its determined penalty only, never another minimum or voluntary fee',()=>{
 const result=subscriptionSettlementAmounts({kind:'CUSTOMER_BREACH',monthlyFeeAmount:3000000,minimumPaidMonths:3,paidRentAmount:3000000,remainingUnperformedRentAmount:6000000,depositAvailableAmount:6000000,priorTerminal:false,breachChargeAmount:6000000});
 assert.equal(result.chargeAmount,6000000);assert.equal(result.depositAppliedAmount,6000000);assert.equal(result.additionalPaymentAmount,0);
 assert.throws(()=>subscriptionSettlementAmounts({kind:'CUSTOMER_BREACH',monthlyFeeAmount:3000000,minimumPaidMonths:3,paidRentAmount:3000000,remainingUnperformedRentAmount:6000000,depositAvailableAmount:6000000,priorTerminal:false}));
});
test('responsible damage and total-loss fees use assessed amount times 30 percent, with exact fen rounding and same-loss recovery only',()=>{
 assert.deepEqual(accidentChargeAmount(10000,'REPAIRABLE',true,500),{kind:'ACCELERATED_DEPRECIATION',assessmentAmount:10000,rateBasisPoints:3000,grossAmount:3000,sameLossRecoveredAmount:500,amount:2500});
 assert.equal(accidentChargeAmount(10000,'TOTAL_LOSS',true,0).kind,'REPLACEMENT_LOSS');
 assert.equal(accidentChargeAmount(5,'REPAIRABLE',true,0).amount,2);
 for(const v of [()=>accidentChargeAmount(100,'REPAIRABLE',false,0),()=>accidentChargeAmount(100,'REPAIRABLE',true,31),()=>accidentChargeAmount(1.2,'TOTAL_LOSS',true,0),()=>accidentChargeAmount(2147483648,'TOTAL_LOSS',true,0)])assert.throws(v);
});
test('serious breach is exactly two locked monthly fees; ordinary default exceeds 72 hours, with no holiday or late-fee grace deduction',()=>{
 assert.equal(severeBreachCharge(3000000),6000000);assert.throws(()=>severeBreachCharge(2147483647));
 assert.equal(ordinaryBreachElapsed(0,72*3600000),false);assert.equal(ordinaryBreachElapsed(0,72*3600000+1),true);
});
