import test from 'node:test';
import assert from 'node:assert/strict';
import {productDraftInput} from '../src/products/types';
import {productDraftData} from '../src/products/configuration';
import {requireMainCarProductSnapshot} from '../src/luxury-maincar/offers';
import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {readAnnualOfferSources} from '../src/luxury-scenarios/annual-offer-sources';

function fixture(){
 const draft={termMonthlyFees:{3:3210000,6:3080000,12:2850000},businessKind:'LUXURY_MAINCAR',configurationVersion:3,
  name:'分段主驾',months:3,minimumTermMonths:3,monthlyFeeAmount:3210000,mileagePerMonthKm:2200,excessMileagePriceAmount:1500,
  energyDescription:'能源自付',conditions:'合成测试',vehicleIds:['v'],modelDefinitionIds:['m'],items:[{kind:'BASE_SUBSCRIPTION'}]};
 const price={...productDraftData(productDraftInput.parse(draft)),id:'p',productId:'family',version:1,items:draft.items,
  status:'PUBLISHED',publishedBy:'reviewer',publishedAt:new Date(),product:{luxuryPricingModelId:'m' as string|null,
   versions:[{id:'p',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',version:1}]}};
 const models=[{id:'m',brand:'合成',name:'GT',modelYear:2024}];
 const offer={id:'o1',offerId:'o',version:1,title:'GT',description:'分段主驾',category:'PERFORMANCE',
  modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'无重大损伤',vehicleIds:['v'],productVersionId:'p',
  policyDraft:{monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'上海',
   conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
 const docs=[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v1'},{id:'scene',type:'luxury-scene-policy-v1'}]
  .map(d=>({...d,version:1,content:'已核定正文',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
 const row={...offer,snapshot:buildMainCarSnapshot(offer,requireMainCarProductSnapshot(price),docs,models)};
 const calls:string[]=[];
 const read=(key:string,result:unknown[])=>({findMany:async ({where}:any)=>{
  calls.push(key);assert.equal(where.id.in.length,key==='docs'?2:1);return result;
 }});
 const tx:any={productVersion:read('products',[price]),modelDefinition:read('models',models),legalDocument:read('docs',docs)};
 return {price,models,docs,row,tx,calls};
}
test('the annual forecast validates frozen offer references once per set of sources within the transaction',async()=>{
 const {price,models,docs,row,tx,calls}=fixture();
 const ready=async()=> (await readAnnualOfferSources(tx,Array(150).fill(row))).has(row.id);
 assert.equal(await ready(),true);
 assert.deepEqual(calls.sort(),['docs','models','products']);
 models[0].modelYear=2023;assert.equal(await ready(),false);
 models[0].modelYear=2024;docs[0].content='已更改';assert.equal(await ready(),false);
 docs[0].content='已核定正文';price.status='SUSPENDED';assert.equal(await ready(),false);
 price.status='PUBLISHED';price.product.luxuryPricingModelId='different';assert.equal(await ready(),false);
 price.product.luxuryPricingModelId='m';
 const next={id:'next',status:'DRAFT',businessKind:'LUXURY_MAINCAR',version:2};
 price.product.versions.push(next);assert.equal(await ready(),true);
 next.status='SUSPENDED';assert.equal(await ready(),false);
 next.status='PUBLISHED';assert.equal(await ready(),false);
 price.product.luxuryPricingModelId=null;assert.equal(await ready(),true);
 tx.legalDocument.findMany=async()=>{throw Error('source unavailable');};
 await assert.rejects(ready,/source unavailable/);
});
