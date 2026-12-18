import assert from 'node:assert/strict';
import test from 'node:test';
import {exitMileageValue,partialPersonalMonth} from '../src/luxury-subscription/monthly-exit-mileage';
import {prepaidMonthMs} from '../src/luxury-subscription/monthly-policy';
const ten=prepaidMonthMs/3;
const price={baseAllowanceKm:2000,excessPriceAmount:1500};
test('实际毫秒向上取整到一公里，按整订阅月累计，一次折算',()=>{
 const tenDays=exitMileageValue(price,ten,697,0);
 assert.deepEqual(tenDays,{exitMileageUsedKm:697,exitMileageAllowanceKm:667,exitMileageAddedKm:30,
  exitMileageAmount:45000,exitMileagePriceAmount:1500,exitMileageBilledKm:0});
 assert.equal(exitMileageValue(price,1,1,0).exitMileageAllowanceKm,1);
 assert.equal(exitMileageValue(price,prepaidMonthMs/2,1001,0).exitMileageAmount,1500);
 assert.equal(exitMileageValue(price,prepaidMonthMs/2+1,1001,0).exitMileageAmount,0);
 assert.equal(exitMileageValue(price,prepaidMonthMs-1,2000,0).exitMileageAmount,0);
});
test('暂停时原先已核定的超额里程只计一次，拒绝不一致的里程或溢出金额',()=>{
 const partial=exitMileageValue(price,ten,2030,30);
 assert.equal(partial.exitMileageAddedKm,1333);
 assert.equal(partial.exitMileageAmount,1999500);
 for(const km of [29,31,-1,0,1.5,NaN])assert.throws(()=>exitMileageValue(price,ten,2030,km));
 for(const ms of [0,prepaidMonthMs+1,prepaidMonthMs,0.1])assert.throws(()=>exitMileageValue(price,ms,0,0));
 assert.throws(()=>exitMileageValue({...price,excessPriceAmount:2147483647},ten,2030,30));
});
test('只有个人自愿解除的不足月才折算，不重算完整往月或从未启用的后续月',()=>{
 const month=(n:number,usedMs:number)=>({month:n,usedMs});
 const rows=[month(1,prepaidMonthMs),month(2,ten),month(3,0)];
 assert.equal(partialPersonalMonth('PERSONAL',rows),rows[1]);
 for(const reason of ['STATUTORY','OWNER','CUSTOMER_BREACH','PROVIDER','PAUSE',''])assert.equal(partialPersonalMonth(reason,rows),undefined);
 assert.equal(partialPersonalMonth('PERSONAL',rows.slice(0,1)),undefined);
 assert.equal(partialPersonalMonth('PERSONAL',[month(1,0)]),undefined);
 assert.throws(()=>partialPersonalMonth('PERSONAL',[...rows,month(4,1)]));
 assert.throws(()=>partialPersonalMonth('PERSONAL',[month(1,0),month(2,1)]));
});
