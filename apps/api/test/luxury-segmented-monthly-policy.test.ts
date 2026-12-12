import test from 'node:test';
import assert from 'node:assert/strict';
import {mainCarMonthlyBody,usagePolicyAppendix,monthlyUsageRules} from '../src/usage/policy';
import {hash} from '../src/common/data';
import {usagePricingView} from '../src/usage/pricing';
test('monthly source requires explicit proportional early-return rule and keeps frozen product values',()=>{
 const templateContent=JSON.stringify({schema:'LUXURY_MAINCAR_MONTHLY_V1',earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',body:'月额度{{baseAllowanceKm}}公里，超额{{excessPriceYuan}}元/公里'});
 assert.equal(mainCarMonthlyBody(templateContent),'月额度{{baseAllowanceKm}}公里，超额{{excessPriceYuan}}元/公里');
 assert.throws(()=>mainCarMonthlyBody(templateContent.replace('ACTUAL_DAYS_CEIL_KM','FULL_QUARTER')));
 const content='月额度1800公里，超额15.00元/公里',p={...monthlyUsageRules,baseAllowanceKm:1800,excessPriceAmount:1500,documentId:'monthly',documentVersion:1,packageSnapshotHash:'a'.repeat(64),templateContent,templateHash:hash(templateContent),content,hash:hash(content)};
 assert.ok(usagePolicyAppendix(p).includes('1800'));
 assert.throws(()=>usagePolicyAppendix({...p,baseAllowanceKm:1500}));
 assert.equal(usagePricingView({policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',baseAllowanceKm:1800,excessPriceAmount:1500,sourceHash:'a'.repeat(64)}).settlementScope,'MONTH');
});
