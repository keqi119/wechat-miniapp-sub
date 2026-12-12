import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {snapshotApplicationUsagePolicy} from '../src/applications/usage-policy';
import {finalPlanPricing} from '../src/applications/acceptance-pricing';
import {freezeUsagePricing,isQuarterlyPricing} from '../src/usage/pricing';

export const product={businessKind:'LUXURY_MAINCAR',productVersionId:'p',monthlyFeeAmount:4499900,months:3,minimumTermMonths:3,excessMileagePriceAmount:250,mileagePerMonthKm:1500};
const quarterText=JSON.stringify({schema:'LUXURY_MAINCAR_QUARTER_V1',earlyReturnAllowance:'FULL_QUARTER',body:'每{{quarterMonths}}个月共{{quarterAllowanceKm}}公里，超额{{excessPriceYuan}}元/公里。'});
export const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,i)=>({id:i?'scene':'quarter',version:1,type,content:i?'已核准合成场景规则':quarterText,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
export const snapshot=buildMainCarSnapshot({id:'version',offerId:'offer',version:1,title:'GT',modelDefinitionIds:['model'],yearMin:2020,yearMax:2026,vehicleIds:['vehicle'],productVersionId:'p',policyDraft:{quarterPolicyDocumentId:'quarter',scenePolicyDocumentId:'scene',specialRestrictions:'合成限制',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}},product,docs,[{id:'model',brand:'合成',name:'GT',modelYear:2024}]);
import {settleQuarterIfReady} from '../src/usage/quarterly';
import {periods} from '../src/usage/rules';
import {readMainCarReadiness} from '../src/luxury-maincar/readiness';
const application={businessKind:'LUXURY_MAINCAR',mainCarSnapshot:snapshot};
test('主驾按产品44999元月费与固定60000元押金，拒绝验收报价',()=>{
 assert.equal(finalPlanPricing(application,product,8999800,{id:'a'}).depositAmount,6000000);
 for(const overrides of [{monthlyFeeAmount:1},{pricingMode:'V2_ONE_YUAN'},{depositAmount:1}])assert.throws(()=>finalPlanPricing(application,{...product,...overrides},8999800,{id:'a'}));
});
test('主驾季度按源文件版本、季度总额及车型价格冻结',async()=>{
 const tx:any={legalDocument:{findUnique:async()=>docs[0],findFirst:async()=>null}};
 const policy=await snapshotApplicationUsagePolicy(tx,product,application,product);
 const pricing=freezeUsagePricing({...application,...product,depositAmount:6000000,usagePolicy:policy,usagePolicyVersion:policy.policyVersion,productSnapshot:product});
 assert.equal(pricing.policyVersion,'LUXURY_MAINCAR_QUARTER_V1');assert.equal(isQuarterlyPricing(pricing),true);
 assert.equal(pricing.baseAllowanceKm,4500);
 const terms={...application,...product,depositAmount:6000000,productSnapshot:product,usagePolicy:policy,usagePolicyVersion:policy.policyVersion};
 const order={id:'o',customerId:'c',finalPlanSnapshot:terms},account={id:'a',orderId:'o',customerId:'c',policyVersion:pricing.policyVersion,pricingSnapshot:pricing};
 const rows=periods('2024-01-31',3).map((r,i)=>({...r,id:'p'+i,orderId:'o',accountId:'a',usedKm:[2500,1000,1500][i],excessAmount:0,excessKm:0,packUsedKm:0,status:i===2?'READY':'SETTLED',readingId:'r'+i,settlementKey:'monthly'+i,pricingSnapshot:pricing}));
 const bills:any[]=[],segments=[{id:'s1',assignmentId:'first',vehicleId:'one',startReadingKm:30000,endReadingKm:30600,status:'FROZEN',frozenHash:'a'.repeat(64)},{id:'s2',assignmentId:'scene',vehicleId:'two',startReadingKm:12,endReadingKm:412,status:'FROZEN',frozenHash:'b'.repeat(64)}];
 const ledger:any={usagePeriod:{findMany:async()=>rows},usageSegment:{findMany:async({where}:any)=>where.periodId==='p1'?segments:[]},usageQuarterSettlement:{findUnique:async()=>null,create:async({data}:any)=>data},mileage:{findUniqueOrThrow:async()=>({fileIds:['evidence']})},auditLog:{create:async()=>({})},bill:{create:async({data}:any)=>{bills.push(data);return{id:'bill'};}}};
 const settle=()=>settleQuarterIfReady(ledger,order,account,pricing,new Date('2024-04-30'),'local','q1');
 assert.equal(await settle(),null);assert.equal(bills.length,0);
 rows[2].status='SETTLED';const settlement=await settle();assert.equal(settlement.usedKm,5000);assert.equal(settlement.excessKm,500);assert.deepEqual(bills.map(b=>b.amount),[125000]);
 segments[1].endReadingKm++;await assert.rejects(settle);
 const previous=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
 try{process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='true';const unapproved={legalDocument:{findUnique:async()=>({...docs[0],status:'DRAFT'})}};
 assert.equal((await readMainCarReadiness(unapproved,{mainCarSnapshot:snapshot})).ready,false);
 }finally{if(previous===undefined)delete process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;else process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=previous;}
 await assert.rejects(snapshotApplicationUsagePolicy({legalDocument:{findUnique:async()=>({...docs[0],content:'篡改'})}},product,application,product));
});
