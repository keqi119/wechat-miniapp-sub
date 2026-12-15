import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceDraft, currentMainCarPricing, mainCarRights, requestStatus, scopedCars, approvedPolicy, matchingPlans} from './luxury/models.ts';

const source={months:'3',minimumTermMonths:'3',mileagePerMonthKm:'2300',name:'车型甲',monthlyYuan:'19234.05',sixMonthlyYuan:'18500.04',twelveMonthlyYuan:'16499.99',excessYuan:'2.08',energyDescription:'能源自理',conditions:'已核定条件',scarceVehicle:true,modelDefinitionIds:['model']};
test('定价只引用一个明确车型，登记稀缺属性及整数分价格',()=>{
 assert.deepEqual(sourceDraft(source),{name:'车型甲',revision:0,businessKind:'LUXURY_MAINCAR',configurationVersion:3,months:3,minimumTermMonths:3,monthlyFeeAmount:1923405,termMonthlyFees:{3:1923405,6:1850004,12:1649999},excessMileagePriceAmount:208,mileagePerMonthKm:2300,energyDescription:'能源自理',conditions:'已核定条件',scarceVehicle:true,vehicleIds:[],modelDefinitionIds:['model'],items:[{kind:'BASE_SUBSCRIPTION'}]});
 for(const invalid of [{monthlyYuan:''},{excessYuan:'0'},{monthlyYuan:'2.222'},{modelDefinitionIds:[]},{modelDefinitionIds:['model','model']},{scarceVehicle:undefined}])assert.throws(()=>sourceDraft({...source,...invalid}));
});
test('三档周期必须齐全、按整数分严格递减，不能用旧版单价补齐长周期',()=>{
 for(const invalid of [{sixMonthlyYuan:''},{twelveMonthlyYuan:''},{sixMonthlyYuan:'0'},{twelveMonthlyYuan:'0'},{sixMonthlyYuan:'19234.05'},{sixMonthlyYuan:'19234.06'},{twelveMonthlyYuan:'18500.04'},{twelveMonthlyYuan:'18500.05'},{sixMonthlyYuan:'19234.001'},{twelveMonthlyYuan:'-0.03'},{monthlyYuan:'7158278.83'}])
  assert.throws(()=>sourceDraft({...source,...invalid}));
 assert.deepEqual(sourceDraft({...source,sixMonthlyYuan:'19234.04',twelveMonthlyYuan:'19234.03'}).termMonthlyFees,{3:1923405,6:1923404,12:1923403});
});
test('后台岗位与授权同时限制操作',()=>{
 for(const role of ['FINANCE','SUPPORT'])assert.deepEqual(mainCarRights({role,permissions:['*']}),{read:false,write:false,source:false});
 assert.deepEqual(mainCarRights({role:'OPERATIONS',permissions:['luxury.read','luxury.write']}),{read:true,write:true,source:false});
 assert.equal(mainCarRights({role:'ADMIN',permissions:['*']}).source,true);
});
test('已登记车型允许手动选择仍启用的历史价，停用只影响目标版本',()=>{
 const price={id:'p-v2',productId:'p',version:2,name:'现行定价',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',publishedBy:'staff',publishedAt:'2026-12-06',monthlyFeeAmount:3000000,excessMileagePriceAmount:1500,modelDefinitionIds:['model'],vehicleIds:[],luxuryPricingModelId:'model'};
 assert.equal(currentMainCarPricing(price),false);
 assert.equal(currentMainCarPricing({...price,currentPricingVersionId:price.id,scarceVehicle:false}),true);
 assert.equal(currentMainCarPricing({...price,currentPricingVersionId:price.id,scarceVehicle:null}),false);
 assert.equal(currentMainCarPricing({...price,currentPricingVersionId:'p-v3',scarceVehicle:true}),true);
 assert.equal(currentMainCarPricing({...price,currentPricingVersionId:null,scarceVehicle:true}),true);
 for(const status of ['DRAFT','SUSPENDED','RETIRED'])assert.equal(currentMainCarPricing({...price,currentPricingVersionId:price.id,scarceVehicle:true,status}),false);
 assert.equal(currentMainCarPricing({...price,businessKind:'STANDARD_SUBSCRIPTION',scarceVehicle:true,currentPricingVersionId:price.id}),false);
 assert.equal(currentMainCarPricing({...price,currentPricingVersionId:price.id,scarceVehicle:false,modelDefinitionIds:['other']}),false);
});
test('真实申请状态优先显示后续取消或拒绝',()=>{
 for(const status of ['CANCELLED','REJECTED'])assert.equal(requestStatus('FIRST_VEHICLE_CONFIRMED',{status,statusText:'后续申请已结束'}),'后续申请已结束');
 assert.equal(requestStatus('IN_REVIEW',null),'审核中');
});
test('车源符合产品范围与所选车型，虚拟车不进入范围',()=>{
 const cars=[{id:'a',modelDefinitionId:'m'},{id:'b',modelDefinitionId:'n'},{id:'c',modelDefinitionId:'m',virtualAcceptanceScopeId:'test'}];
 assert.deepEqual(scopedCars(cars,{vehicleIds:['b'],modelDefinitionIds:['m']},['m']).map(v=>v.id),['a']);
});
test('政策和首车方案依据精确已核定来源',()=>{
 const doc={type:'usage-policy-luxury-maincar-quarter-v1',status:'PUBLISHED',version:1,confirmedBy:'staff',confirmedAt:'2026-01-01'};
 assert.equal(approvedPolicy(doc,'quarter'),true);assert.equal(approvedPolicy(doc,'scene'),false);assert.equal(approvedPolicy({...doc,confirmedBy:''},'quarter'),false);
 const plan={vehicleId:'v',productVersionId:'p',visible:true,status:'PUBLISHED',subscriptionPlanId:'plan'};
 assert.deepEqual(matchingPlans([plan,{...plan,visible:false},{...plan,productVersionId:'old'},{...plan,vehicleId:'other'}],'v','p'),[plan]);
});
