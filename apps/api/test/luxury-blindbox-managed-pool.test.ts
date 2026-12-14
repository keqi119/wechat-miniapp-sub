import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blindBoxPackageConfiguration,defaultBlindBoxPackageConfiguration,blindBoxLaunchPackage,
 buildBlindBoxPackagePublication,parseBlindBoxPackageSnapshot} from '../src/luxury-blindbox/package-policy';
import {drawRelease} from '../src/luxury-blindbox/draw-release';
import {blindBoxCatalogView} from '../src/luxury-blindbox/catalog';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {canonicalHash} from '../src/customers/types';
import {managedPool,transferPoolEntry} from '../src/luxury-blindbox/managed-pool';

const at=new Date('2026-12-14');
function fixture(){
 const spec=blindBoxLaunchPackage('PERFORMANCE');
 const models=spec.models.map(r=>({id:'m'+r.reference,brand:r.brand,name:r.label,modelYear:r.year,luxuryPricingApproved:false}));
 const spider=spec.models.find(r=>r.groupKey==='488_SPIDER')!;
 const archives=[...models,{id:'alternate',brand:spider.brand,name:spider.label,modelYear:2018,luxuryPricingApproved:false},
  ...[2023,2024].map(year=>({id:'new'+year,brand:'合成品牌',name:'合成敞篷',modelYear:year,luxuryPricingApproved:true}))];
 const config={...defaultBlindBoxPackageConfiguration('PERFORMANCE'),ruleVersionId:flexRule,
  poolMappings:spec.models.map(({reference})=>({reference,modelId:'m'+reference})),designatedModelIds:['m1']};
 return {config,spider,archives,spec};
}

test('existing choices survive conversion and a transfer only edits the two memberships',{skip:missingDocuments('launch','drawFlex')},()=>{
 const {config,archives}=fixture();
 const rows=managedPool('PERFORMANCE',config,archives);
 assert.equal(rows.length,12);
 assert.equal(rows.find(x=>x.modelId==='m1')?.designated,true);
 const target=managedPool('BUSINESS',{...defaultBlindBoxPackageConfiguration('BUSINESS'),ruleVersionId:flexRule},archives);
 const result=transferPoolEntry(rows,target,rows[0],true);
 assert.equal(result.source.filter(x=>x.random).length,11);
 assert.equal(result.source.find(x=>x.modelId==='m1')?.designated,true);
 assert.equal(result.target.filter(x=>x.random).length,15);
 assert.equal(result.target.find(x=>x.modelId==='m1')?.designated,false);
 assert.equal(rows[0].random,true);
 assert.equal(target.length,14);
 assert.throws(()=>transferPoolEntry(rows,result.target,rows[0],false));
});

test('a year change needs an exact archive, IDs and roles cannot be duplicated or downgraded',{skip:missingDocuments('launch','drawFlex')},()=>{
 const {config,spider,archives}=fixture();
 const old=managedPool('PERFORMANCE',config,archives);
 const draft={...config,poolMappings:[],designatedModelIds:[],poolRows:old};
 for(const rows of [[...old,old[0]],[{year:2020,modelId:null,designated:true,random:true}],old.map(x=>({...x,random:'yes'}))]){
  assert.equal(blindBoxPackageConfiguration.safeParse({...draft,poolRows:rows}).success,false);
 }
 assert.equal(blindBoxPackageConfiguration.safeParse({...draft,ruleVersionId:'BLIND_BOX_R4'}).success,false);
 assert.equal(blindBoxPackageConfiguration.safeParse({...draft,poolMappings:config.poolMappings}).success,false);
 const sources={models:archives,vehicles:[],documents:[]};
 const check=(row:typeof old[number])=>buildBlindBoxPackagePublication('PERFORMANCE',1,{...draft,poolRows:[row]},sources,at).blockers.map(b=>b.code);
 const prior=old.find(x=>x.reference===spider.reference)!;
 assert.ok(check({...prior,modelId:'alternate'}).includes('POOL_MAPPING_INVALID'));
 assert.ok(check({...prior,year:2018,modelId:'alternate'}).includes('POOL_MAPPING_INVALID'));
 assert.ok(check({...prior,modelId:'absent'}).includes('POOL_MAPPING_INVALID'));
 assert.ok(check({...prior,random:false,designated:true}).includes('POOL_RANDOM_REQUIRED'));
});

test('publish eight rows, correct Spider, add an outside family and separate paid choices from the draw',{skip:missingDocuments('launch','drawFlex')},()=>{
 const {config,archives,spider}=fixture();
 const rows=managedPool('PERFORMANCE',config,archives).slice(0,8);
 const release=drawRelease(flexRule);
 const documents=Object.entries(release.types).map(([role,type])=>({
  ...release.texts[role as keyof typeof release.types],type,version:1,id:role,confirmedBy:'review',
  confirmedAt:at,publishedAt:at,status:'PUBLISHED',
 }));
 const sources={models:archives,vehicles:[],documents};
 const publish=(list:typeof rows,version:number)=>{
  const c=blindBoxPackageConfiguration.parse({...config,poolRows:list,poolMappings:[],designatedModelIds:[],
   documents:Object.fromEntries(documents.map(doc=>[doc.id,doc.id]))});
  const {snapshot,blockers}=buildBlindBoxPackagePublication('PERFORMANCE',version,c,sources,at);
  assert.deepEqual(blockers,[]);assert.ok(snapshot);
  return snapshot;
 };
 const first=publish(rows,1);
 assert.equal(first.poolMappings.length,8);
 const alternate={modelId:'alternate',year:2018,random:true,designated:true};
 const next=rows.map((row,i)=>row.reference===spider.reference?alternate:i===0?{...row,random:false}:row);
 const second=publish([...next,...[2023,2024].map(year=>({year,modelId:'new'+year,random:true,designated:false}))],2);
 assert.equal(second.poolMappings.some(x=>x.modelId==='m1'),false);
 assert.equal(second.scope.some(x=>x.years.some(y=>y.modelId==='m1')),false);
 assert.deepEqual(second.scope.find(x=>x.key===spider.groupKey)?.years,[{modelId:'alternate',year:2018}]);
 assert.equal(second.scope.find(x=>x.label.includes('合成敞篷'))?.years.length,2);
 assert.deepEqual(second.designatedScope.map(x=>x.modelId).sort(),['alternate','m1']);
 const client=blindBoxCatalogView('v2',second);
 assert.ok(client.designatedModels?.some(x=>x.year===2018&&x.label.includes(spider.label)));
 assert.equal(JSON.stringify(client).includes('alternate'),false);
 assert.equal(parseBlindBoxPackageSnapshot(first).poolMappings.length,8);
 assert.ok(first.scope.some(g=>g.years.some(y=>y.modelId==='m1')));
 const {snapshotHash,...changed}={...second,scope:first.scope};
 assert.throws(()=>parseBlindBoxPackageSnapshot({...changed,snapshotHash:canonicalHash(changed)}));
});
