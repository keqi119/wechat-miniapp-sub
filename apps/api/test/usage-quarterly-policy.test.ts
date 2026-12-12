import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshotUsagePolicy,usagePolicyAppendix} from '../src/usage/policy';
import {freezeUsagePricing} from '../src/usage/pricing';
import {initializeUsage} from '../src/usage/rules';
import {hash} from '../src/common/data';

import {quarterlyProduct,quarterlyPackage,quarterlyTemplate,quarterlyDocument,quarterlyTerms} from './usage-quarterly-fixtures';
const code=(expected:string)=>(e:any)=>e.getResponse?.().error?.code===expected;

test('quarter policy freezes distinct approved text and cannot become a monthly price',async()=>{
 const terms=await quarterlyTerms(),p:any=terms.usagePolicy;
 assert.equal(p.policyVersion,'LUXURY_QUARTER_V1');assert.equal(p.baseAllowanceKm,4500);assert.equal(p.quarterMonths,3);assert.equal(p.minimumMonths,3);assert.equal(p.returnFullBase,true);assert.match(usagePolicyAppendix(p),/共 4500 公里/);
 const pricing:any=freezeUsagePricing(terms);assert.equal(pricing.settlementMonths,3);assert.equal(pricing.quarterAllowanceKm,4500);assert.equal(pricing.baseAllowanceKm,4500);
 for(const changed of [{...terms,months:12},{...terms,mileagePerMonthKm:4500},{...terms,luxuryPackageSnapshot:null},{...terms,excessMileagePriceAmount:150}])assert.throws(()=>freezeUsagePricing(changed),code('USAGE_POLICY'));
 assert.throws(()=>usagePolicyAppendix({...p,content:'forged',hash:hash('forged')}),code('USAGE_POLICY'));
});
test('quarter policy never falls back to approved monthly text or unapproved quarterly drafts',async()=>{
 for(const doc of [null,{...quarterlyDocument,status:'DRAFT'},{...quarterlyDocument,confirmedAt:null},{...quarterlyDocument,type:'usage-policy-v2'},{...quarterlyDocument,content:'每月 {{baseAllowanceKm}} 公里 {{excessPriceYuan}}'},{...quarterlyDocument,content:quarterlyTemplate+' {{unknown}}'}])await assert.rejects(snapshotUsagePolicy({legalDocument:{findFirst:async()=>doc}} as any,quarterlyProduct,quarterlyPackage));
});
test('quarter initialization preserves all three actual monthly boundaries across leap February',async()=>{
 const terms=await quarterlyTerms(),saved:any[]=[];
 const tx:any={usageAccount:{findUnique:async()=>null,create:async({data}:any)=>{saved.push(data);return data;}}};
 await initializeUsage(tx,{id:'order',customerId:'customer',finalPlanSnapshot:terms},{actualAt:new Date('2024-01-31T08:00:00+08:00'),readingKm:100});
 assert.deepEqual(saved[0].periods.create.map((p:any)=>[p.startDate.toISOString().slice(0,10),p.endDate.toISOString().slice(0,10)]),[['2024-01-31','2024-02-29'],['2024-02-29','2024-03-31'],['2024-03-31','2024-04-30']]);assert.equal(saved[0].periods.create[0].pricingSnapshot.settlementMonths,3);
});
