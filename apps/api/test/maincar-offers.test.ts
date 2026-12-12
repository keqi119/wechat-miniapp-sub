import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMainCarSnapshot, assertMainCarSnapshot, assertMainCarVehicle} from '../src/luxury-maincar/policy';
import {submitInput} from '../src/luxury-maincar/types';

const limits={allowFireDamage:false, allowFloodDamage:false, allowStructuralDamage:false};
const offer={id:'o1',offerId:'o',version:1,title:'GT',description:'性能主驾',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'无水泡火烧及结构损伤',vehicleIds:['v'],productVersionId:'p',policyDraft:{quarterPolicyDocumentId:'q',scenePolicyDocumentId:'s',specialRestrictions:'无额外限制',conditionLimits:limits}};
const models=[{id:'m',brand:'合成品牌',name:'GT',modelYear:2024}];
const product={businessKind:'LUXURY_MAINCAR',productVersionId:'p',monthlyFeeAmount:4499900,months:3,minimumTermMonths:3,excessMileagePriceAmount:250,mileagePerMonthKm:1500};
const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,i)=>({id:i?'s':'q',version:1,type,content:'审核内容',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
const vehicle={id:'v',vin:'TESTAAAA123456789',year:2018,modelDefinitionId:'m',modelDefinition:models[0],conditionAssessment:{fireDamage:false,floodDamage:false,structuralDamage:false}};
test('车型月价、保证金及季度额度冻结，修改冻结内容会被拒绝',()=>{
 const snap=buildMainCarSnapshot(offer,product,docs,models);
 assert.equal(snap.monthlyFeeAmount,4499900);assert.equal(snap.depositAmount,6000000);assert.equal(snap.mileagePolicy.quarterAllowanceKm,4500);
 assert.equal(assertMainCarSnapshot(snap).snapshotHash,snap.snapshotHash);
 assert.throws(()=>assertMainCarSnapshot({...snap,monthlyFeeAmount:2999900}));
});
test('缺少已核定超额价或批准文件不能发布',()=>{
 for(const source of [{businessKind:null},{businessKind:'STANDARD_SUBSCRIPTION'},{configurationVersion:2}])assert.throws(()=>buildMainCarSnapshot(offer,{...product,...source},docs,models));
 for(const amount of [null,0,0.5])assert.throws(()=>buildMainCarSnapshot(offer,{...product,excessMileagePriceAmount:amount},docs,models));
 for(const mutation of [{confirmedAt:null},{confirmedBy:null},{type:'usage-policy'},{status:'DRAFT'}])assert.throws(()=>buildMainCarSnapshot(offer,product,[{...docs[0],...mutation},docs[1]],models));
});
test('首车须符合冻结车型、年款及已核验车况',()=>{
 const snap=buildMainCarSnapshot(offer,product,docs,models);
 assert.doesNotThrow(()=>assertMainCarVehicle(snap,vehicle));
 for(const change of [{modelDefinition:{...models[0],modelYear:2023}},{modelDefinition:null},{vin:'UNVERIFIED'},{vin:null},{modelDefinitionId:'other'},{virtualAcceptanceScopeId:'x'},{conditionAssessment:null},{conditionAssessment:{...vehicle.conditionAssessment,floodDamage:true}}])assert.throws(()=>assertMainCarVehicle(snap,{...vehicle,...change}));
});
test('客户提交仅接受起租日期、版本、同意记录及命令参数',()=>{
 const input={revision:0,idempotencyKey:'request-001',offerVersionId:'o1',requestedStartDate:'2026-12-01',consents:[{documentId:'application',version:1}]};
 assert.equal(submitInput.safeParse(input).success,true);
 assert.equal(submitInput.safeParse({...input,consents:[...input.consents,{documentId:'unknown',version:1}]}).success,false);
 for(const extra of [{monthlyFeeAmount:1},{depositAmount:1},{requestedStartDate:'2026-02-31'}])assert.equal(submitInput.safeParse({...input,...extra}).success,false);
});

test('商品冻结源车型名与年款，不允许用两个不同车型冒充同一车型承诺',()=>{
 const snap=buildMainCarSnapshot(offer,product,docs,models);
 assert.deepEqual(snap.models,models);
 assert.throws(()=>buildMainCarSnapshot(offer,product,docs,[]));
 for(const modelYear of [null,2018])assert.throws(()=>buildMainCarSnapshot(offer,product,docs,[{...models[0],modelYear}]));
 assert.throws(()=>buildMainCarSnapshot({...offer,modelDefinitionIds:['m','m2']},product,docs,[...models,{...models[0],id:'m2',name:'不同车型'}]));
});
