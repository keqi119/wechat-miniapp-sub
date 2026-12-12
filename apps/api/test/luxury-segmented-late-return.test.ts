import test from 'node:test';import assert from 'node:assert/strict';
import {segmentLateReturnAmounts} from '../src/luxury-subscription/finance-late-return';
test('ordinary late return consumes a single one-hour allowance and prices actual minutes',()=>{
 assert.deepEqual(segmentLateReturnAmounts(3000000,0,3600000),{chargeableMinutes:0,lateFeeAmount:0,occupancyAmount:0,totalAmount:0});
 assert.deepEqual(segmentLateReturnAmounts(3000000,0,3600000+720000),{chargeableMinutes:12,lateFeeAmount:833,occupancyAmount:833,totalAmount:1666});
 assert.deepEqual(segmentLateReturnAmounts(3000000,0,25*3600000),{chargeableMinutes:1440,lateFeeAmount:100000,occupancyAmount:100000,totalAmount:200000});
});
