import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hash} from '../src/common/data';
import {buildPackageSnapshot} from '../src/luxury/policy';
import {assertApprovedLuxuryContractTemplate,buildLuxuryContractPreview,luxuryContractTemplateReadiness,selectPublishedLuxuryContractTemplate,validateLuxuryContractTemplate} from '../src/luxury/contracts';

const draft=()=>JSON.parse(readFileSync(new URL('../../../docs/legal/drafts/luxury-20261124/subscription-template.json',import.meta.url),'utf8'));
// Synthetic in-memory legal approval only. These records are never persisted.
const approved=()=>({id:'synthetic-luxury-template',type:'ELECTRONIC_LUXURY_SUBSCRIPTION_V1',version:1,status:'PUBLISHED',confirmedBy:'synthetic-reviewer',confirmedAt:new Date('2026-11-24T00:00:00Z'),publishedAt:new Date('2026-11-24T01:00:00Z'),content:JSON.stringify({...draft(),title:'合成审阅夹具',body:draft().body.replace(/第五条[\s\S]+$/,'第五条 合成审阅条款，仅供离线代码测试。'),editorialStatus:'REVIEWED',unresolvedReviewItems:[]})});
const code=(expected:string)=>(error:any)=>error.getResponse?.().error?.code===expected;
const product={productVersionId:'pv1',months:3,minimumTermMonths:3,monthlyFeeAmount:2999900,excessMileagePriceAmount:150};
const packageSnapshot=()=>buildPackageSnapshot({id:'pack-v1',packageId:'pack',version:1,title:'合成豪车套餐',description:'合成车池',productVersionId:'pv1',vehicleIds:['first','preferred']},product);
const preview=()=>({template:draft(),packageSnapshot:packageSnapshot(),firstVehicle:{id:'first',title:'合成首车',vin:'SYNTHETIC-VIN',plateNumber:'合成车牌'},preferredVehicleIds:['preferred'],terms:{monthlyFeeAmount:2999900,depositAmount:6000000,months:3,excessMileagePriceAmount:150}});

test('generic or relabelled V31 text cannot pass luxury approval',{skip:missingDocuments('legacy')},()=>{
 assert.throws(()=>assertApprovedLuxuryContractTemplate({...approved(),type:'ELECTRONIC_V31_SUBSCRIPTION'}),code('LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE'));
 assert.throws(()=>assertApprovedLuxuryContractTemplate({...approved(),content:JSON.stringify({schema:'NINDA_V31_TEMPLATE',kind:'SUBSCRIPTION',body:'每月1500公里'})}),code('LUXURY_CONTRACT_TEMPLATE_INVALID'));
});
test('draft, unresolved review and absent publication evidence keep formal template closed',{skip:missingDocuments('legacy')},()=>{
 for(const change of [{status:'DRAFT'},{confirmedBy:null},{confirmedAt:null},{publishedAt:null},{version:0},{content:JSON.stringify(draft())},{content:JSON.stringify({...draft(),editorialStatus:'REVIEWED'})},{content:JSON.stringify({...draft(),editorialStatus:'REVIEWED',unresolvedReviewItems:[]})}])assert.throws(()=>assertApprovedLuxuryContractTemplate({...approved(),...change}),code('LUXURY_CONTRACT_NOT_APPROVED'));
 assert.equal(assertApprovedLuxuryContractTemplate(approved()).template.id,'synthetic-luxury-template');
});
test('frozen id version and content hash prevent template substitution',{skip:missingDocuments('legacy')},()=>{
 const row=approved(),ref={id:row.id,version:1,hash:hash(row.content)};
 assert.doesNotThrow(()=>assertApprovedLuxuryContractTemplate(row,ref));
 for(const expected of [{...ref,id:'other'},{...ref,version:2},{...ref,hash:'a'.repeat(64)}])assert.throws(()=>assertApprovedLuxuryContractTemplate(row,expected),code('LUXURY_CONTRACT_TEMPLATE_CHANGED'));
});
test('exact approved lookup never falls back to newer or generic template',{skip:missingDocuments('legacy')},async()=>{
 const row=approved();
 const tx={legalDocument:{findUnique:async()=>null,findFirst:async()=>row}};
 await assert.rejects(selectPublishedLuxuryContractTemplate(tx,{id:'retired',version:1,hash:hash(row.content)}),code('LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE'));
 const safe=await luxuryContractTemplateReadiness(tx,{id:'retired',version:1,hash:hash(row.content)});
 assert.equal(safe.templateReady,false);assert.equal(safe.blockers[0].code,'LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE');
});
test('current selection cannot take the newest unrelated document',{skip:missingDocuments('legacy')},async()=>{
 const generic={...approved(),id:'generic',type:'ELECTRONIC_V31_SUBSCRIPTION',version:99},row=approved();
 const tx={legalDocument:{findFirst:async({where}:any)=>[generic,row].find(x=>x.type===where.type&&x.status===where.status)??null}};
 assert.equal((await selectPublishedLuxuryContractTemplate(tx)).template.id,row.id);
 assert.equal((await luxuryContractTemplateReadiness(tx)).templateReady,true);
});
test('readiness hides invalid body details but propagates infrastructure errors',{skip:missingDocuments('legacy')},async()=>{
 const invalid={...approved(),content:'private malformed text'};
 const result=await luxuryContractTemplateReadiness({legalDocument:{findFirst:async()=>invalid}});
 assert.equal(result.templateReady,false);assert.ok(!JSON.stringify(result).includes('private malformed'));
 const failure=new Error('synthetic database failure');
 await assert.rejects(luxuryContractTemplateReadiness({legalDocument:{findFirst:async()=>{throw failure;}}}),e=>e===failure);
});
test('template parameters body bindings and core quarterly language are checked together',{skip:missingDocuments('legacy')},()=>{
 const content=draft();assert.doesNotThrow(()=>validateLuxuryContractTemplate(content));
 for(const changed of [
  {...content,rules:{...content.rules,depositAmount:5999800}},
  {...content,body:content.body.replace('{{monthlyFeeYuan}}','299.99')},
  {...content,body:content.body+'{{untrustedAmount}}'},
  {...content,body:content.body.replace('{{monthlyFeeYuan}}','{{swapAmount}}').replace('{{depositYuan}}','{{monthlyFeeYuan}}').replace('{{swapAmount}}','{{depositYuan}}')},
  {...content,body:content.body.replace('不按月清零或按月计收超里程费','按月清零并按月计收超里程费')},
 ])assert.throws(()=>validateLuxuryContractTemplate(changed),code('LUXURY_CONTRACT_TEMPLATE_INVALID'));
});
test('preview separates pool entitlement from first car and nonbinding preference with immutable price',{skip:missingDocuments('legacy')},()=>{
 const result=buildLuxuryContractPreview(preview());
 assert.equal(result.signable,false);assert.equal(result.status,'DRAFT');
 for(const expected of ['草稿','29999.00','60000.00','4500','合成首车','合成车牌','不承诺指定车型','不按月清零','基础月订阅费保持不变'])assert.ok(result.body.includes(expected),expected);
 assert.deepEqual(result.facts.poolVehicleIds,['first','preferred']);assert.equal(result.facts.firstVehicleId,'first');assert.deepEqual(result.facts.preferredVehicleIds,['preferred']);
 assert.equal(result.templateHash,hash(JSON.stringify(draft())));assert.equal(result.bodyHash,hash(result.body));
});
test('preview refuses altered terms invalid fee and a car outside the frozen pool',{skip:missingDocuments('legacy')},()=>{
 for(const override of [{monthlyFeeAmount:1},{depositAmount:5999800},{months:12}])assert.throws(()=>buildLuxuryContractPreview({...preview(),terms:{...preview().terms,...override}}),code('LUXURY_FIXED_PRICE'));
 for(const fee of [-1,0.5,NaN,2147483648])assert.throws(()=>buildLuxuryContractPreview({...preview(),terms:{...preview().terms,excessMileagePriceAmount:fee}}),code('LUXURY_CONTRACT_SOURCE_INVALID'));
 assert.throws(()=>buildLuxuryContractPreview({...preview(),firstVehicle:{...preview().firstVehicle,id:'outsider'}}),code('LUXURY_CONTRACT_SOURCE_INVALID'));
 assert.throws(()=>buildLuxuryContractPreview({...preview(),preferredVehicleIds:['outsider']}),code('LUXURY_CONTRACT_SOURCE_INVALID'));
 assert.throws(()=>buildLuxuryContractPreview({...preview(),firstVehicle:{...preview().firstVehicle,vin:''}}),code('LUXURY_CONTRACT_SOURCE_INVALID'));
});
