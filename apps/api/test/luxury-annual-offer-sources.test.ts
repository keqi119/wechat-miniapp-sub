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
test('year view checks listed cars and owner evidence once per set, never borrowing authority from another VIN',async()=>{
 const {price,row,models}=fixture();
 const cases=Array.from({length:120},(_,index)=>{
  const id='v'+index,listing={id:'l'+index,source:'LEGACY_MIGRATED',revision:1,vehicleId:id,
   subscriptionPlanId:'s'+index,productVersionId:price.id,status:'PUBLISHED',visible:true};
  return {id,modelDefinitionId:'m',modelDefinition:models[0],vin:String(index).padStart(17,'1'),status:'PUBLISHED',
   catalogPublished:true,assignments:[],conditionAssessment:{fireDamage:false,floodDamage:false,structuralDamage:false},
   plans:[{id:'s'+index,vehicleId:id,productVersionId:price.id,productVersion:price,listing,active:true}]};
 });
 const calls:string[]=[];
 const one=(name:string,rows:unknown[])=>({findMany:async()=>{calls.push(name);return rows;}});
 let blocked=true;
 const privateCount=(name:string)=>({count:async({where}:any)=>{
  calls.push(name);
  return blocked&&name==='quarantine'&&where.fileId.in.includes('e9')?1:0;
 }});
 const bindings=cases.map(({id},i)=>({vehicleId:id,ownerId:'o',agreementId:'a'+i,agreementVersionId:'b'+i}));
 const agreements=bindings.map(b=>({id:b.agreementId,ownerId:b.ownerId,currentVersionId:b.agreementVersionId,status:'ACTIVE'}));
 const versions=bindings.map((b,i)=>({id:b.agreementVersionId,agreementId:b.agreementId,ownerId:b.ownerId,vehicleIds:[b.vehicleId],
  status:'ACTIVE',executionMode:'OFFLINE',partnerRateBps:7600,validFrom:'2026-10-30',validUntil:'2026-12-29',fileIds:['e'+i]}));
 const files=cases.map((_,i)=>({id:'e'+i,adminId:'ops',customerId:null,purpose:'contract',mimeType:'application/pdf',sha256:'a'.repeat(64)}));
 const tx:any={vehicle:one('vehicles',cases),partnerAgreementVehicle:one('binding',bindings),
  partnerAgreement:one('agreement',agreements),partnerAgreementVersion:one('version',versions),
  vehicleOwner:one('owner',[{id:'o',status:'ACTIVE'}]),storedFile:{...one('file',files),...privateCount('inspectionPurpose')},
  vehicleInspectionFile:privateCount('inspection'),assetPrivateFile:privateCount('private'),vehicleDocumentFile:privateCount('document'),
  electronicFileQuarantine:privateCount('quarantine')};
 cases[0].plans[0].listing.visible=false;
 cases[1].conditionAssessment.structuralDamage=true;
 cases[2].plans[0].listing.productVersionId='other';
 cases[3].modelDefinition={...models[0],modelYear:2025};
 versions[4].vehicleIds=['v1'];
 agreements[5].currentVersionId='b2';
 versions[6].validUntil='2026-09-30';
 files[7].purpose='vehicle-inspection';
 versions[8].fileIds=['e8','e8'];
 const {readAnnualCandidates}=await import('../src/luxury-scenarios/inventory');
 const available=await readAnnualCandidates(tx,[row.snapshot],{fromDate:'2026-12-01',throughDate:'2026-12-31'});
 assert.deepEqual(available.map(c=>c.vehicleId),cases.slice(10).map(c=>c.id));
 assert.ok(available.every(c=>c.validUntil==='2026-12-29'));
 assert.equal(calls.filter(q=>q==='vehicles').length,1);
 assert.equal(calls.filter(q=>q==='binding').length,1);
 assert.ok(calls.length<100);
 calls.length=0;
 blocked=false;
 const good=await readAnnualCandidates(tx,Array(120).fill(row.snapshot),{fromDate:'2026-12-01',throughDate:'2026-12-31'});
 assert.deepEqual(good.map(c=>c.vehicleId),cases.slice(9).map(c=>c.id));
 assert.ok(calls.length<=11);
});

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
 next.status='SUSPENDED';assert.equal(await ready(),true);
 next.status='PUBLISHED';assert.equal(await ready(),true);
 price.status='SUSPENDED';assert.equal(await ready(),false);
 price.status='PUBLISHED';assert.equal(await ready(),true);
 price.product.luxuryPricingModelId=null;assert.equal(await ready(),true);
 tx.legalDocument.findMany=async()=>{throw Error('source unavailable');};
 await assert.rejects(ready,/source unavailable/);
});
