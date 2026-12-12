import {missingDocuments} from './private-documents';
import {mainCarR4Documents} from '../src/luxury-maincar/r4-documents';
import {mainCarMileageDocumentType} from '../src/luxury-maincar/policy';
import test from 'node:test';
import assert from 'node:assert/strict';
import {productDraftInput} from '../src/products/types';
import {productDraftData,storedProductDraft} from '../src/products/configuration';
import {versionSnapshot,assertProductQuote} from '../src/products/snapshot';
import {buildMainCarSnapshot,assertMainCarSnapshot,mainCarSceneDocumentType} from '../src/luxury-maincar/policy';
import {assertMainCarPrice,mainCarBody,mainCarTemplateFor} from '../src/luxury-maincar/contracts';
import {submitInput} from '../src/luxury-maincar/types';
import {approvedElectronicBody} from '../src/electronic-documents/print';
import {canonicalHash} from '../src/customers/types';
import {applicationView} from '../src/applications/applications';
import {classifyApplication,classifyOrder} from '../src/business-scope/policy';
import * as applicationModule from '../src/applications/applications';
import * as subscriptionModule from '../src/electronic-documents/subscription';

const draft={businessKind:'LUXURY_MAINCAR',configurationVersion:3,name:'分段主驾',months:3,minimumTermMonths:3,monthlyFeeAmount:4499900,mileagePerMonthKm:2200,excessMileagePriceAmount:1500,energyDescription:'能源自付',conditions:'本单上海使用',vehicleIds:['v'],modelDefinitionIds:['m'],items:[{kind:'BASE_SUBSCRIPTION'}]};
const models=[{id:'m',brand:'合成',name:'GT',modelYear:2024}];
const offer={id:'o1',offerId:'o',version:1,title:'GT',description:'分段主驾',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'无重大损伤',vehicleIds:['v'],productVersionId:'p',policyDraft:{monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'上海',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
const docs=[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v1'},{id:'scene',type:'luxury-scene-policy-v1'}].map(d=>({...d,version:1,content:'已核定正文',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
function product(){const parsed=productDraftInput.parse(draft);return versionSnapshot({...productDraftData(parsed),id:'p',productId:'product',version:1,items:draft.items});}
test('分段产品保存可配月里程与独立最低承诺，首段可为一月且不改变月价',()=>{
 const parsed=productDraftInput.parse(draft),row={...productDraftData(parsed),id:'p',productId:'product',version:1,items:draft.items};
 assert.equal(row.configurationVersion,3);assert.deepEqual(storedProductDraft(row),parsed);
 const p=versionSnapshot(row);assert.equal(p.configurationVersion,3);assert.equal(p.mileagePerMonthKm,2200);
 const quote={...p,months:1,benefits:[]};assert.doesNotThrow(()=>assertProductQuote(p,quote));
 for(const months of [0,4,1.5])assert.throws(()=>assertProductQuote(p,{...quote,months}));
 for(const change of [{businessKind:'STANDARD_SUBSCRIPTION'},{minimumTermMonths:1},{months:13},{monthlyFeeAmount:715827883}])assert.equal(productDraftInput.safeParse({...draft,...change}).success,false);
});
test('分段主驾冻结两月押金、十二月有效期和产品公里数，拒绝重签摘要伪造商务常量',()=>{
 const s=buildMainCarSnapshot(offer,product(),docs,models);
 assert.equal(s.schema,'LUXURY_MAINCAR_SEGMENTED_V1');assert.equal(s.depositAmount,8999800);assert.equal(s.depositKind,'TWO_MONTHS');assert.equal(s.mileagePolicy.monthlyAllowanceKm,2200);assert.equal(s.validityMonths,12);
 assert.equal(assertMainCarSnapshot(s).snapshotHash,s.snapshotHash);
 for(const change of [{depositAmount:6000000},{validityMonths:6},{minimumTermMonths:1}]){const {snapshotHash,...data}={...s,...change};assert.throws(()=>assertMainCarSnapshot({...data,snapshotHash:canonicalHash(data)}));}
 const terms={monthlyFeeAmount:4499900,depositAmount:8999800,months:1,mileagePerMonthKm:2200,excessMileagePriceAmount:1500};
 assert.doesNotThrow(()=>assertMainCarPrice(s,terms));assert.throws(()=>assertMainCarPrice(s,{...terms,monthlyFeeAmount:3000000}));assert.throws(()=>assertMainCarPrice(s,{...terms,months:4}));
});
test('首次启用月数独立输入，拒绝小数及客户端价格',()=>{
 const base={revision:0,idempotencyKey:'request-first-segment',offerVersionId:'o1',requestedStartDate:'2026-12-10',consents:[{documentId:'application',version:1}]};
 assert.equal(submitInput.safeParse({...base,requestedMonths:1}).success,true);
 assert.equal(submitInput.safeParse({...base,requestedMonths:0}).success,false);assert.equal(submitInput.safeParse({...base,requestedMonths:1.5}).success,false);
 assert.equal(submitInput.safeParse({...base,requestedMonths:1,monthlyFeeAmount:1}).success,false);
});
test('新车型定价的稀缺属性写入商品快照，商品只能承诺所定价车型及年款',()=>{
 const cityCar={...offer,yearMin:models[0].modelYear,yearMax:models[0].modelYear};
 const priced={...product(),modelDefinitionIds:[models[0].id],scarceVehicle:true};
 assert.equal(buildMainCarSnapshot(cityCar,priced,docs,models).segmentedPolicy?.scarceVehicle,true);
 const second={...models[0],id:'other-year',modelYear:cityCar.yearMax!+1};
 const promise={...cityCar,modelDefinitionIds:[models[0].id,second.id],yearMax:second.modelYear};
 const both=buildMainCarSnapshot(promise,{...priced,modelDefinitionIds:promise.modelDefinitionIds},docs,[...models,second]);
 assert.deepEqual(both.models.map(model=>model.modelYear),[models[0].modelYear,second.modelYear]);
 assert.throws(()=>buildMainCarSnapshot(promise,priced,docs,[...models,second]));
 assert.throws(()=>buildMainCarSnapshot({...cityCar,yearMax:cityCar.yearMax!+1},priced,docs,models));
 assert.throws(()=>buildMainCarSnapshot(cityCar,{...priced,modelDefinitionIds:['unrelated-model']},docs,models));
});
test('新版三方正文可渲染并与旧模板族严格匹配',()=>{
 const doc={id:'new-template',type:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V1',version:1,status:'PUBLISHED',confirmedAt:new Date(),publishedAt:new Date(),confirmedBy:'reviewer',content:JSON.stringify({schema:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V1',body:'三个月最低付费承诺，十二个月内按整月分段启用。',requiredSigners:['CUSTOMER','OWNER','PLATFORM']})};
 assert.match(mainCarBody(doc),/十二个月/);assert.match(approvedElectronicBody(doc,'SUBSCRIPTION'),/最低付费/);
 assert.throws(()=>mainCarBody({...doc,type:'ELECTRONIC_LUXURY_MAINCAR_V1'}));
});
test('只有分段商品明确引用第三版批准政策才冻结临租日价计费和新版正文',()=>{
 const current={...offer,policyDraft:{...offer.policyDraft,commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2'}};
 const currentDocs=docs.map(d=>({...d,type:d.type.replace(/v1$/,'v2')}));
 const old=buildMainCarSnapshot(current,product(),currentDocs,models);
 const newDocs=currentDocs.map(d=>d.id==='scene'?{...d,type:'luxury-scene-policy-v3'}:d);
 const next=buildMainCarSnapshot(current,product(),newDocs,models);
 assert.equal(assertMainCarSnapshot(next).scenePolicy.pricingRule,'SCENE_DAILY_RENT_V1');
 assert.equal(mainCarSceneDocumentType(next),'luxury-scene-policy-v3');
 assert.equal(mainCarTemplateFor(next),'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3');
 assert.equal(mainCarMileageDocumentType(next),'usage-policy-luxury-maincar-monthly-v2');
 assert.equal(mainCarTemplateFor(old),'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2');
 assert.equal(old.scenePolicy.pricingRule,undefined);
 assert.throws(()=>buildMainCarSnapshot(offer,product(),newDocs,models));
 assert.throws(()=>buildMainCarSnapshot(current,product(),newDocs.map(d=>d.id==='scene'?{...d,status:'DRAFT'}:d),models));
});
test('核定的主驾 R4 里程与场景规则必须配套使用',{skip:missingDocuments('maincar')},()=>{
 const current={...offer,policyDraft:{...offer.policyDraft,commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2'}};
 const currentDocs=docs.map(d=>({...d,type:d.type.replace(/v1$/,'v2')}));
 const reviewed=docs.map(d=>({...d,...(d.id==='scene'?mainCarR4Documents.M04:mainCarR4Documents.M03)}));
 const nextR4=buildMainCarSnapshot(current,product(),reviewed,models);
 assert.equal(assertMainCarSnapshot(nextR4).documentRelease,'R4');
 assert.equal(mainCarMileageDocumentType(nextR4),'usage-policy-luxury-maincar-monthly-v3');
 assert.throws(()=>buildMainCarSnapshot(current,product(),reviewed.map(d=>d.id==='scene'?{...d,content:'changed'}:d),models));
 assert.throws(()=>buildMainCarSnapshot(current,product(),[reviewed[0],currentDocs[1]],models));
});
test('分段最终方案投影区分一年资格与首段一个月，不展示旧固定押金和季度里程',()=>{
 const s=buildMainCarSnapshot(offer,product(),docs,models),plan={contractMode:'ELECTRONIC',reviewStatus:'APPROVED',monthlyFeeAmount:4499900,depositAmount:8999800,months:1,mileagePerMonthKm:2200,excessMileagePriceAmount:1500,productSnapshot:product()};
 const view=applicationView({mainCarSnapshot:s,mainCarRequestedMonths:1,status:'AWAITING_CONFIRMATION',finalPlans:[plan]});
 assert.match(view.finalPlan!.mileageText,/每月 2200/);assert.doesNotMatch(view.finalPlan!.pricingDescription,/60000|季度/);
 assert.equal((view as any).luxuryPackage.requestedMonths,1);assert.equal((view as any).luxuryPackage.validityMonths,12);
});
test('分段业务来源包含不可变首段月数，伪造或丢失后不得跨入口读取',()=>{
 const s=buildMainCarSnapshot(offer,product(),docs,models),app={id:'a',customerId:'c',businessKind:'LUXURY_MAINCAR',originAppId:'wxc7275031f0e23983',mainCarSnapshot:s,mainCarRequestedMonths:1,vehicleId:'v',subscriptionPlanId:'plan',subscriptionPlan:{id:'plan',vehicleId:'v',productVersionId:'p',productVersion:{id:'p',businessKind:'LUXURY_MAINCAR'}}};
 assert.equal(classifyApplication(app),'LUXURY_MAINCAR');assert.equal(classifyApplication({...app,mainCarRequestedMonths:null}),null);
 const order={id:'order',application:app,customerId:'c',businessKind:'LUXURY_MAINCAR',originAppId:app.originAppId,finalPlanSnapshot:{months:1,mainCarSnapshot:s,productSnapshot:product()}};
 assert.equal(classifyOrder(order),'LUXURY_MAINCAR');assert.equal(classifyOrder({...order,finalPlanSnapshot:{...order.finalPlanSnapshot,months:2}}),null);
});
test('首次段两个月账单都在交付前到期，普通电子方案仍只建立首月预付款',()=>{
 const final={contractMode:'ELECTRONIC',months:2,monthlyFeeAmount:4499900,firstDueDate:new Date('2026-12-15'),mainCarSnapshot:{schema:'LUXURY_MAINCAR_SEGMENTED_V1'}};
 const rows=(applicationModule as any).initialSubscriptionBills(final);
 assert.deepEqual(rows,[{sequence:1,amount:4499900,dueDate:'2026-12-15'},{sequence:2,amount:4499900,dueDate:'2026-12-15'}]);
 assert.equal((applicationModule as any).initialSubscriptionBills({...final,mainCarSnapshot:undefined}).length,1);
});
test('合同有效期仅来自核验三方最后实际签章时间，不接受缺失或冲突事实',()=>{
 const task={kind:'SUBSCRIPTION',status:'ARCHIVED',legalCompletedAt:new Date('2026-12-01T05:00:00Z'),parties:['CUSTOMER','OWNER','PLATFORM'].map((role,i)=>({role,status:'SIGNED',verifiedAt:new Date('2026-12-01T06:00:00Z'),providerSignedAt:new Date(`2026-12-01T0${i+3}:00:00Z`)}))};
 const effective=(subscriptionModule as any).verifiedSubscriptionEffectiveAt(task);
 assert.equal(effective.toISOString(),'2026-12-01T05:00:00.000Z');
 for(const bad of [{legalCompletedAt:new Date('2026-12-01T06:00:00Z')},{parties:task.parties.slice(0,2)},{parties:task.parties.map(p=>({...p,verifiedAt:null}))}])assert.throws(()=>(subscriptionModule as any).verifiedSubscriptionEffectiveAt({...task,...bad}));
});
