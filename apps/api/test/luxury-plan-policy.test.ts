import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDefaultCommercialTerms} from '../src/applications/final-plan-defaults';
import {buildPackageSnapshot} from '../src/luxury/policy';
import {snapshotApplicationUsagePolicy} from '../src/applications/usage-policy';

const product:any={productVersionId:'product',configurationVersion:2,monthlyFeeAmount:2999900,baseFeeAmount:2800000,mileageMonthlyFeeAmount:199900,months:3,minimumTermMonths:3,mileagePerMonthKm:1500,excessMileagePriceAmount:175,benefits:[],conditions:'合成条件',energyDescription:'自付能源费',swapPolicy:{includedCount:1,extraFeeAmount:30000}};
const luxuryPackageSnapshot=buildPackageSnapshot({id:'package-version',packageId:'package',version:1,title:'合成套餐',description:'合成测试',productVersionId:'product',vehicleIds:['car']},product);
test('luxury proposed terms use the quarter and fixed deposit without importing monthly rental or upgrade fees',()=>{
 const terms=buildDefaultCommercialTerms({luxuryPackageSnapshot,vehicle:{id:'car'},profile:{}},product).commercialTerms;
 assert.match(terms.mileageCarryRule,/4500/);assert.match(terms.excessMileageCalculation,/4500/);assert.match(terms.excessMileageCalculation,/1\.75/);
 assert.doesNotMatch(terms.mileageCarryRule,/每个订阅月包含1500|当期未使用部分在期末清零/);
 assert.match(terms.depositRefundRule,/固定.*60000/);assert.doesNotMatch(terms.depositRefundRule,/金额以本单人工风控/);
 assert.doesNotMatch(terms.serviceCoverage,/升级.*差价|每次换车服务费/);assert.match(terms.serviceCoverage,/基础月.*不变/);
 assert.match(terms.earlyTerminationRule,/待审/);assert.doesNotMatch(terms.earlyTerminationRule,/补偿费为1个月/);
});
test('ordinary monthly defaults retain their monthly allowance and existing swap terms',()=>{
 const terms=buildDefaultCommercialTerms({vehicle:{id:'car'},profile:{}},product).commercialTerms;
 assert.match(terms.mileageCarryRule,/每个订阅月包含1500/);assert.match(terms.serviceCoverage,/升级.*差价/);
});
test('application freezes quarter policy while retaining the nominal monthly field and exact price',async()=>{
 const tx:any={legalDocument:{findFirst:async({where}:any)=>({id:'policy',type:where.type,status:'PUBLISHED',confirmedAt:new Date(),confirmedBy:'reviewer',version:1,content:'每{{quarterMonths}}月{{quarterAllowanceKm}}公里，超额{{excessPriceYuan}}元/公里'})}};
 const policy=await snapshotApplicationUsagePolicy(tx,product,{luxuryPackageSnapshot},{mileagePerMonthKm:1500,excessMileagePriceAmount:175});
 assert.equal(policy.policyVersion,'LUXURY_QUARTER_V1');assert.equal(policy.baseAllowanceKm,4500);
 for(const input of [{mileagePerMonthKm:4500,excessMileagePriceAmount:175},{mileagePerMonthKm:1500,excessMileagePriceAmount:150}])await assert.rejects(snapshotApplicationUsagePolicy(tx,product,{luxuryPackageSnapshot},input),(e:any)=>e.getResponse?.().error?.code==='USAGE_POLICY');
 tx.legalDocument.findFirst=async()=>null;
 await assert.rejects(snapshotApplicationUsagePolicy(tx,product,{luxuryPackageSnapshot},{mileagePerMonthKm:1500,excessMileagePriceAmount:175}),(e:any)=>e.getResponse?.().error?.code==='USAGE_POLICY_UNPUBLISHED');
});
