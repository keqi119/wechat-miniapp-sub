import {test} from 'node:test';
import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {command,JourneyHarness} from './seven-module-journey-fixtures';
import {legalContentHash} from '../src/operations/legal-template';
import {luxuryAppId} from '../src/business-scope/policy';
import {flexRule,flexTerms} from '../src/luxury-blindbox/flex-policy';
import {blindBoxLaunchPackage} from '../src/luxury-blindbox/package-policy';

test('R5 operator registers nine drafts, activates matching sources and publishes to a read-only catalogue',
 {skip:process.env.NODE_ENV!=='test'||missingDocuments('launch','blindbox','drawFlex')},async()=>{
 const h=new JourneyHarness(),root='/admin/luxury/blind-box/packages',url=root+'/BUSINESS';
 const docs:string[]=[],models:string[]=[];
 const env=['WECHAT_MINIPROGRAM_APP_ID','WECHAT_ADDITIONAL_MINIPROGRAMS_JSON','LUXURY_BLIND_BOX_CATALOG_ENABLED','LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED'];
 const before=env.map(key=>process.env[key]);
 try{
  await h.start();
  process.env.WECHAT_MINIPROGRAM_APP_ID='wx_synthetic_test';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:luxuryAppId,secret:'synthetic-no-provider-call'}]);
  process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED='true';
  delete process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;
  const prior=(await h.get(url)).selectedVersion;
  assert.ok(!prior||prior.status==='RETIRED');
  const input={...command(prior?.revision??0),baseVersionId:prior?.id??null,ruleVersionId:flexRule};
  const draft=await h.post(url+'/versions',input);
  assert.equal(draft.configuration.ruleVersionId,flexRule);
  assert.deepEqual(await h.post(url+'/versions',input),draft);
  const listing=await h.get(root);
  assert.deepEqual(listing.gates,{catalog:true,transactions:false});
  const currentDraft=(data:any,key='BUSINESS')=>data.items.find((item:any)=>item.key===key).draft;
  const draftCounts=currentDraft(listing).selection;
  assert.deepEqual(draftCounts,{selectedYears:0,totalYears:14,selectedDocuments:0,requiredDocuments:8});
  assert.equal('configuration' in currentDraft(listing),false);
  const needsNotice=(info:any)=>info.publishChecks.blockers.some((x:any)=>x.code==='DRAW_NOTICE_REQUIRED');
  assert.equal(needsNotice(await h.get(url)),true);
  const path=root+'/r5/document-drafts',registration={idempotencyKey:randomUUID()};
  await h.reject(path,registration,h.finance,'FORBIDDEN');
  const registered=await h.post(path,registration);
  assert.equal(registered.items.length,9);
  assert.deepEqual(await h.post(path,registration),registered);
  const documents:Record<string,string>={};
  for(const item of registered.items){
   assert.equal(item.status,'DRAFT');
   docs.push(item.id);
   if(item.role!=='notice')documents[item.role]=item.id;
  }
  const itemPath=url+'/versions/'+draft.id;
  const review=await h.get(url);
  const entries=blindBoxLaunchPackage('BUSINESS').models.map(({reference,brand,label,year})=>({
   reference,brand,name:label,year,modelId:review.modelOptions.find((m:any)=>m.reference===reference).options[0]?.modelId??null,
  }));
  const batch={...command(draft.revision),entries,confirmed:true};
  const fill=itemPath+'/pool-archives';
  await h.reject(fill,batch,h.finance,'FORBIDDEN');
  await h.reject(fill,{...batch,entries:[{...entries[0],year:2001}]},h.maker,'DRAW_ARCHIVE_CHANGED');
  const prepared=await h.post(fill,batch);
  const links=prepared.configuration.poolMappings;
  for(const row of entries)if(row.modelId===null)models.push(links.find((x:any)=>x.reference===row.reference).modelId);
  assert.equal(links.length,entries.length);
  assert.deepEqual(await h.post(fill,batch),prepared);
  await h.reject(fill,{...batch,...command(draft.revision)},h.maker,'REVISION_CONFLICT');
  const saved=await h.post(itemPath+'/edit',{...command(prepared.revision),configuration:{...prepared.configuration,documents}});
  assert.deepEqual(currentDraft(await h.get(root)).selection,{...draftCounts,selectedYears:14,selectedDocuments:8});
  assert.equal((await h.get(url)).publishChecks.canPublish,false);
  for(const id of [...Object.values(documents),registered.items.find((i:any)=>i.role==='notice').id]){
   const row=await h.db.legalDocument.findUniqueOrThrow({where:{id}});
   await h.post('/admin/legal-documents/'+id+'/activate',{confirmed:true,expectedVersion:row.version,expectedContentHash:legalContentHash(row),expectedActiveVersionId:null,idempotencyKey:randomUUID()},h.reviewer);
  }
  const ready=await h.get(url);
  assert.deepEqual(ready.publishChecks.blockers,[]);
  assert.equal(ready.publishChecks.canPublish,true);
  assert.equal(ready.documentOptions.subscription[0].type,'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_R5');
  const publish=command(saved.revision),live=await h.post(itemPath+'/publish',publish);
  assert.deepEqual(await h.post(itemPath+'/publish',publish),live);
  const catalogue='/public/luxury/blind-box/packages';
  const visible=await h.get(catalogue,{id:'test',headers:{'X-Miniapp-AppId':luxuryAppId}});
  const product=visible.items.find((row:any)=>row.id===draft.id);
  assert.deepEqual(product.tiers,[3,6,12].map(flexTerms));
  assert.equal(product.canApply,false);
  assert.equal(product.packageHash,undefined);

  const endpoint='/admin/luxury/catalog-settings';
  const controls=async()=> (await h.get(endpoint+'?line=DRAW')).items.find((row:any)=>row.subjectId==='BUSINESS');
  const published=await controls();assert.equal(published.versionId,live.id);
  const paused=await h.post(endpoint,{...published,...command(published.revision),visible:false,recommended:true,sortOrder:8});
  const shown=async()=> (await h.get(catalogue,{id:'test',headers:{'X-Miniapp-AppId':luxuryAppId}})).items;
  assert.ok(!(await shown()).some((row:any)=>row.key==='BUSINESS'));
  // Published data is immutable. Adjustments start from an explicit next draft.
  const next=await h.post(url+'/versions',{...command(live.revision),baseVersionId:live.id,ruleVersionId:flexRule});
  const superUrl=root+'/PERFORMANCE',baseline=(await h.get(superUrl)).selectedVersion;
  assert.ok(!baseline||baseline.status==='RETIRED');
  const perf=await h.post(superUrl+'/versions',{...command(baseline?.revision??0),baseVersionId:baseline?.id??null,ruleVersionId:flexRule});
  const car=await h.db.modelDefinition.create({data:{brand:'合成品牌',name:'车型'+randomUUID(),modelYear:2024,powertrainType:'FUEL'}});
  models.push(car.id);
  const superView=await h.get(superUrl);
  assert.equal(superView.pool.rows.length,12);
  const choice=superView.pool.choices.find((x:any)=>x.modelId===car.id);
  assert.equal(choice.registered,0);assert.equal(choice.available,0);
  const superPath=superUrl+'/versions/'+perf.id;
  const eight=[...superView.pool.rows.slice(0,7),{modelId:car.id,year:2024,random:true,designated:false}];
  const edit={...command(perf.revision),configuration:{...perf.configuration,poolRows:eight}};
  await h.reject(superPath+'/edit',edit,h.finance,'FORBIDDEN');
  await h.reject(superPath+'/edit',{...edit,configuration:{...edit.configuration,poolRows:[{...eight[7],year:2020}]}},h.maker,'POOL_MAPPING_INVALID');
  const reduced=await h.post(superPath+'/edit',edit);
  assert.deepEqual(await h.post(superPath+'/edit',edit),reduced);
  assert.deepEqual((await h.get(superUrl)).pool.rows,eight);
  const counts=currentDraft(await h.get(root),'PERFORMANCE').selection;
  assert.deepEqual(counts,{...draftCounts,selectedYears:eight.filter(r=>r.modelId).length,totalYears:8});
  const roster=await h.get('/admin/luxury/blind-box/launch-review');
  const edition=roster.items.find((x:any)=>x.key==='PERFORMANCE');
  assert.equal(edition.models.length,8);
  assert.equal(edition.editionRevision,reduced.revision);
  const move=superPath+'/pool-transfer';
  const action={...command(reduced.revision),targetVersionId:next.id,targetRevision:next.revision,modelId:car.id,keepDesignated:false};
  await h.reject(move,action,h.finance,'FORBIDDEN');
  await h.reject(move,{...action,targetRevision:next.revision+1},h.maker,'REVISION_CONFLICT');
  assert.equal((await h.get(superUrl)).pool.rows.length,8);
  const moved=await h.post(move,action);
  assert.deepEqual(await h.post(move,action),moved);
  assert.equal((await h.get(superUrl)).pool.rows.length,7);
  const target=await h.get(url);
  assert.equal(target.pool.rows.length,entries.length+1);
  assert.ok(target.pool.rows.some((x:any)=>x.modelId===car.id&&x.random&&!x.designated));
  const id=links[0].modelId;
  const change=target.pool.rows.map((x:any)=>x.modelId===id?{...x,random:false,designated:true}:x);
  const route=url+'/versions/'+next.id;
  const draft2=await h.post(route+'/edit',{...command(target.selectedVersion.revision),
    configuration:{...target.selectedVersion.configuration,poolRows:change}});
  await h.reject(route+'/edit',{...command(draft2.revision),configuration:live.configuration},h.maker,'DRAW_POOL_VERSION');
  const newer=await h.post(route+'/publish',command(draft2.revision));
  assert.equal(newer.snapshot.poolFormat,'MANAGED_V1');
  assert.equal(newer.snapshot.designatedScope[0].modelId,id);
  assert.equal(newer.snapshot.poolMappings.some((x:any)=>x.modelId===id),false);
  assert.equal(newer.snapshot.poolMappings.some((x:any)=>x.modelId===car.id),true);
  assert.ok(!(await shown()).some((row:any)=>row.key==='BUSINESS'));
  assert.deepEqual(await controls(),{...paused,versionId:next.id});
  await h.post(endpoint,{...paused,...command(paused.revision),versionId:next.id,visible:true});
  const after=await h.get(catalogue,{id:'test',headers:{'X-Miniapp-AppId':luxuryAppId}});
  const current=after.items.find((row:any)=>row.id===next.id);
  assert.equal(current.designatedModels.length,1);
  assert.ok(current.models.some((m:any)=>m.label.includes(car.name)));
  assert.ok(!JSON.stringify(current).includes(car.id));
  assert.equal(after.items.some((row:any)=>row.id===live.id),false);
  assert.deepEqual((await h.get(url+'?versionId='+live.id)).selectedVersion.snapshot,live.snapshot);
  assert.ok(await h.db.modelDefinition.findUnique({where:{id}}));
  assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
 }finally{
  try{
   if(h.maker)await h.db.luxuryCatalogSetting.deleteMany({where:{line:'DRAW',updatedBy:h.maker.id}});
   if(h.maker)await h.db.luxuryBlindBoxPackageVersion.deleteMany({where:{packageKey:{in:['BUSINESS','PERFORMANCE']},createdBy:h.maker.id}});
   if(docs.length)await h.db.legalDocument.deleteMany({where:{id:{in:docs}}});
   if(models.length)await h.db.modelDefinition.deleteMany({where:{id:{in:models}}});
  }finally{
   env.forEach((key,i)=>{if(before[i]===undefined)delete process.env[key];else process.env[key]=before[i];});
   await h.close();
  }
 }
});
