import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {canonicalHash} from '../src/customers/types';
import {buildBlindBoxLaunchReview} from '../src/luxury-blindbox/launch';
import {blindBoxCatalogView} from '../src/luxury-blindbox/catalog';
import {freezeUsagePricing,resolveUsagePricing} from '../src/usage/pricing';
import {
 blindBoxDocumentTypes,blindBoxPoolOptions,buildBlindBoxPackagePublication,defaultBlindBoxPackageConfiguration,parseBlindBoxPackageSnapshot,
} from '../src/luxury-blindbox/package-policy';

const missing=missingDocuments('blindbox','launch');
if(missing)test('R4 package-policy suite (10 cases)',{skip:missing},()=>{});
else{
const now=new Date('2026-12-10T05:00:00Z');
const confirmedAt=new Date('2026-12-09T06:00:00Z');
const publishedAt=new Date('2026-12-10T04:00:00Z');
const [performance]=buildBlindBoxLaunchReview([]);
const documentOptions=Object.entries(blindBoxDocumentTypes).map(([role,type])=>({
 ...blindBoxR4Texts[role as keyof typeof blindBoxR4Texts],id:role,type,version:2,status:'PUBLISHED',
 confirmedBy:'operator-legal',confirmedAt,publishedAt,
}));
const docSelection=Object.fromEntries(Object.keys(blindBoxR4Texts).map(role=>[role,role]));
const models=[
 ...performance.models.map(row=>({id:`model-${row.reference}`,brand:row.brand,name:row.label,modelYear:row.year})),
 {id:'continental-2018',brand:'宾利',name:'欧陆GT W12',modelYear:2018},
];
const vehicles=[
 {id:'spider',modelDefinitionId:'model-4',year:2019,vin:'SYNTH000000000001',status:'PUBLISHED',catalogPublished:true},
];
const config={
 ...defaultBlindBoxPackageConfiguration('PERFORMANCE'),
 poolMappings:performance.models.map(row=>({reference:row.reference,modelId:`model-${row.reference}`})),
 designatedModelIds:['continental-2018'],documents:docSelection,
};
function publish(input= config,sources={models,documents:documentOptions,vehicles},version=1){
 return buildBlindBoxPackagePublication('PERFORMANCE',version,input,sources,now);
}

test('public package disclosure groups years, shows approved amounts and omits inventory and signed sources',()=>{
 const {snapshot}=publish();
 assert.ok(snapshot);
 const listing=blindBoxCatalogView('public-1',snapshot);
 assert.equal(listing.key,'PERFORMANCE');
 assert.equal(listing.monthlyFen,performance.monthlyFen);
 assert.deepEqual(listing.models.find(model=>model.key==='URUS'),{key:'URUS',label:'兰博基尼 Urus',years:[2018,2021,2022],scarce:false});
 assert.equal(listing.models.find(model=>model.key==='STO')?.scarce,true);
 assert.equal(JSON.stringify(listing).includes('model-7'),false);
 assert.equal(Object.hasOwn(listing,'documents'),false);
 assert.equal(Object.hasOwn(listing,'depositFen'),true);
});

test('physical rotation keeps one original R4 monthly allowance and signed per-km rate across vehicles',()=>{
 const {snapshot}=publish();assert.ok(snapshot);
 const terms={blindBoxPackageSnapshot:snapshot,blindBoxReservation:{packageHash:snapshot.snapshotHash},
  excessMileagePriceAmount:snapshot.excessMileageFen,mileagePerMonthKm:snapshot.kilometersPerMonth};
 const pricing=freezeUsagePricing(terms);
 assert.equal(pricing.policyVersion,'BLIND_BOX_R4');assert.equal(pricing.excessPriceAmount,1500);
 const order={id:'order',customerId:'customer',finalPlanSnapshot:terms},account={orderId:'order',id:'acct',customerId:'customer',pricingSnapshot:pricing,policyVersion:pricing.policyVersion};
 for(const actualVehicle of ['A','B','A'])assert.deepEqual(resolveUsagePricing({...order,vehicleId:actualVehicle},account),pricing);
 assert.throws(()=>freezeUsagePricing({...terms,mileagePerMonthKm:99999}));
 assert.throws(()=>resolveUsagePricing(order,{...account,pricingSnapshot:{...pricing,sourceHash:'different'}}));
});

test('freezes confirmed launch fees and explicit independently designated models',()=>{
 const {snapshot,blockers}=publish();
 assert.deepEqual(blockers,[]);
 assert.ok(snapshot);
 assert.deepEqual(
  [snapshot.monthlyFen,snapshot.depositFen,snapshot.minimumRentFen,snapshot.kilometersPerMonth,snapshot.excessMileageFen],
  [performance.monthlyFen,performance.monthlyFen*2,performance.monthlyFen*3,1500,1500],
 );
 assert.deepEqual(snapshot.scope.find(group=>group.key==='URUS')?.years,[
  {modelId:'model-7',year:2018},{modelId:'model-8',year:2021},{modelId:'model-9',year:2022},
 ]);
 assert.equal(snapshot.poolMappings.find(row=>row.reference===12)?.scarce,true);
 assert.equal(snapshot.scope.some(group=>group.years.some(row=>row.modelId==='continental-2018')),false);
 assert.deepEqual(snapshot.designatedScope.map(row=>[row.modelId,row.year]),[['continental-2018',2018]]);
 assert.match(snapshot.documents.subscription.contentHash,/^[a-f0-9]{64}$/);
 assert.deepEqual(parseBlindBoxPackageSnapshot(JSON.parse(JSON.stringify(snapshot))),snapshot);
 assert.throws(()=>parseBlindBoxPackageSnapshot({...snapshot,depositFen:7_399_799}));
});

test('requires explicit source-row mapping even when an archive candidate is unique',()=>{
 const {blockers,snapshot}=publish({...config,poolMappings:config.poolMappings.filter(row=>row.reference!==6)});
 assert.equal(snapshot,null);
 assert.ok(blockers.some(blocker=>blocker.code==='POOL_MAPPING_REQUIRED'&&blocker.reference===6));
});

test('R4 publication requires all eight exact bodies, while a five-document legacy snapshot remains readable',()=>{
 const {snapshot}=publish();
 assert.equal(snapshot?.ruleVersionId,'BLIND_BOX_R4');
 assert.ok(snapshot);
 const docs=documentOptions.map(row=>row.id==='drawRules'?{...row,content:row.content+'补充说明'}:row);
 assert.ok(publish(config,{models,vehicles,documents:docs}).blockers.some(item=>item.documentRole==='drawRules'));
 const {snapshotHash,...fields}=snapshot;
 const {drawRules,settlement,handoverRules,...five}=fields.documents;
 const legacy={...fields,ruleVersionId:'BLIND_BOX_V1_9',documents:five};
 assert.equal(parseBlindBoxPackageSnapshot({...legacy,snapshotHash:canonicalHash(legacy)}).ruleVersionId,legacy.ruleVersionId);
 const invalid={...legacy,ruleVersionId:'BLIND_BOX_R4'};
 assert.throws(()=>parseBlindBoxPackageSnapshot({...invalid,snapshotHash:canonicalHash(invalid)}));
});

test('a 2019 registration cannot turn a 2018 488 Spider archive into the source 2019 model year',()=>{
 const changedModels=models.map(row=>row.id==='model-4'?{...row,modelYear:2018}:row);
 const sources={models:changedModels,documents:documentOptions,vehicles};
 const {snapshot,blockers}=publish(config,sources);
 assert.equal(snapshot,null);
 assert.ok(blockers.some(blocker=>blocker.code==='POOL_MAPPING_INVALID'&&blocker.reference===4));
 assert.deepEqual(blindBoxPoolOptions('PERFORMANCE',sources).find(row=>row.reference===4)?.options,[]);
 const exact=publish(config,{models,documents:documentOptions,vehicles:[{...vehicles[0],year:2020}]});
 assert.equal(exact.snapshot?.poolMappings.find(row=>row.reference===4)?.year,2019);
});

test('an approved price alone cannot establish a disputed 488 Spider model year for paid designation',()=>{
 const priced={id:'spider-unverified',brand:'Ferrari',name:'488 Spider',modelYear:2020,luxuryPricingApproved:true};
 const {blockers,snapshot}=publish(
  {...config,designatedModelIds:[priced.id]},
  {models:[...models,priced],documents:documentOptions,vehicles},
 );
 assert.equal(snapshot,null);
 assert.ok(blockers.some(blocker=>blocker.code==='DESIGNATED_MODEL_INVALID'&&blocker.modelId===priced.id));
});

test('rejects a same-year archive model for the wrong trim or manufacturer',()=>{
 const changedModels=models.map(row=>row.id==='model-10'?{...row,brand:'法拉利',name:'Huracán EVO RWD Spyder'}:row);
 const {blockers,snapshot}=publish(config,{models:changedModels,documents:documentOptions,vehicles});
 assert.equal(snapshot,null);
 assert.ok(blockers.some(blocker=>blocker.code==='POOL_MAPPING_INVALID'&&blocker.reference===10));
});

test('blocks replacement with a draft, the wrong document kind, or a future approval',()=>{
 const request={...config,documents:{...docSelection,return:'designated'}};
 const docs=documentOptions.map(row=>row.id==='subscription'?{...row,status:'DRAFT'}:row.id==='allocation'?{...row,publishedAt:new Date('2026-12-11T05:00:00Z')}:row);
 const {blockers,snapshot}=publish(request,{models,documents:docs,vehicles});
 assert.equal(snapshot,null);
 assert.deepEqual(blockers.filter(blocker=>blocker.code==='DOCUMENT_APPROVAL_REQUIRED').map(blocker=>blocker.documentRole),['subscription','allocation','return']);
});

test('an R4 package revision must agree with the fixed amounts in its signed text',()=>{
 assert.equal(publish({...config,monthlyFen:4_000_000}).snapshot,null);
 const launch=publish({...config,kilometersPerMonth:1800});
 assert.equal(launch.snapshot?.kilometersPerMonth,1800);
 const future=publish({...config,monthlyFen:4_000_000},{models,documents:documentOptions,vehicles},2);
 assert.equal(future.snapshot,null);
 assert.ok(future.blockers.some(blocker=>blocker.code==='LAUNCH_PRICE_MISMATCH'));
});
}
