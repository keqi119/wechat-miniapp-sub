import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {blindBoxDocumentTypes,blindBoxLaunchPackage} from '../src/luxury-blindbox/package-policy';
import {readPublishedBlindBoxPackage} from '../src/luxury-blindbox/package-service';
import {luxuryAppId} from '../src/business-scope/policy';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('blind box versions enforce preflight, optimistic revisions, immutable publication and idempotent retries',
 {skip:missingDocuments('blindbox','launch')||process.env.NODE_ENV!=='test'},async()=>{
 const harness=new JourneyHarness();
 const packagePath='/admin/luxury/blind-box/packages/BUSINESS';
 const versionsPath=packagePath+'/versions';
 const testDocumentIds:string[]=[];
 const testModelIds:string[]=[];
 const envKeys=['WECHAT_MINIPROGRAM_APP_ID','WECHAT_ADDITIONAL_MINIPROGRAMS_JSON','LUXURY_BLIND_BOX_CATALOG_ENABLED'] as const;
 const originalEnv=envKeys.map(key=>process.env[key]);
 const catalogue='/public/luxury/blind-box/packages';
 const publicViewer={id:'catalogue-test',headers:{'X-Miniapp-AppId':luxuryAppId}};
 try{
  await harness.start();
  assert.equal(await harness.db.luxuryCatalogSetting.count({where:{line:'DRAW',subjectId:'BUSINESS'}}),0);
  process.env.WECHAT_MINIPROGRAM_APP_ID='wx_synthetic_test';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:luxuryAppId,secret:'synthetic-no-provider-call'}]);
  delete process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED;
  assert.deepEqual(await harness.get(catalogue,publicViewer),{items:[]});
  assert.equal((await harness.raw(catalogue,undefined,{id:'legacy',headers:{}})).status,404);
  await harness.reject(packagePath,undefined,harness.finance,'FORBIDDEN');
  const initial=await harness.get(packagePath);
  const prior=initial.selectedVersion;
  if(prior){
   assert.equal(prior.status,'RETIRED','only archived fixtures may precede the launch');
   assert.equal(prior.configuration.name,prior.snapshot.name);
   await harness.reject(versionsPath,{...command(),baseVersionId:null},harness.maker,'REVISION_CONFLICT');
  }
  const create={...command(prior?.revision??0),baseVersionId:prior?.id??null};
  const attempts=await Promise.all([harness.post(versionsPath,create),harness.post(versionsPath,create)]);
  const [draft]=attempts;
  assert.deepEqual(attempts,[draft,draft]);
  assert.equal(draft.status,'DRAFT');
  assert.equal(draft.version,(prior?.version??0)+1);
  assert.deepEqual(draft.configuration.poolMappings,[]);
  assert.deepEqual(draft.configuration.documents,{});
  assert.equal(draft.minimumRentFen,blindBoxLaunchPackage('BUSINESS').monthlyFen*3);
  await harness.reject(versionsPath,{...create,configuration:{...draft.configuration,kilometersPerMonth:1700}},harness.maker,'IDEMPOTENCY_CONFLICT');

  const versionPath=versionsPath+'/'+draft.id;
  const blocked=await harness.reject(versionPath+'/publish',command(draft.revision),harness.maker,'BLIND_BOX_PACKAGE_PUBLISH_BLOCKED');
  assert.ok(blocked.data.error.blockers.some((item:{code:string})=>item.code==='POOL_MAPPING_REQUIRED'));
  assert.ok(blocked.data.error.blockers.some((item:{code:string})=>item.code==='DOCUMENT_APPROVAL_REQUIRED'));

  const poolMappings=await Promise.all(blindBoxLaunchPackage('BUSINESS').models.map(async row=>{
   const model=await harness.db.modelDefinition.create({data:{brand:row.brand,name:row.label,modelYear:row.year}});
   testModelIds.push(model.id);
   return {reference:row.reference,modelId:model.id};
  }));
  const documents=Object.fromEntries(await Promise.all(Object.entries(blindBoxDocumentTypes).map(async([role,type])=>{
   const now=new Date();
   const highest=await harness.db.legalDocument.aggregate({where:{type},_max:{version:true}});
   const doc=await harness.db.legalDocument.create({data:{
    type,version:(highest._max.version??0)+1,title:blindBoxR4Texts[role as keyof typeof blindBoxR4Texts].title,
    content:blindBoxR4Texts[role as keyof typeof blindBoxR4Texts].content,
    status:'PUBLISHED',confirmedBy:harness.reviewer.id,confirmedAt:now,publishedAt:now,
   }});
   testDocumentIds.push(doc.id);
   return [role,doc.id];
  })));
  const configuration={...draft.configuration,poolMappings,documents,kilometersPerMonth:1800};
  const edit={...command(draft.revision),configuration};
  const saved=await harness.post(versionPath+'/edit',edit);
  assert.deepEqual(await harness.post(versionPath+'/edit',edit),saved);
  await harness.reject(versionPath+'/edit',{...edit,...command(draft.revision)},harness.maker,'REVISION_CONFLICT');
  assert.equal((await harness.get(packagePath)).publishChecks.canPublish,true);

  const publish=command(saved.revision);
  const live=await harness.post(versionPath+'/publish',publish);
  assert.equal(live.status,'PUBLISHED');
  assert.equal(live.snapshot.kilometersPerMonth,1800);
  assert.deepEqual(await harness.post(versionPath+'/publish',publish),live);
  await harness.reject(versionPath+'/edit',{...edit,...command(live.revision)},harness.maker,'REVISION_CONFLICT');
  // Two distinct editorial scopes may share a model or an uploaded file.
  const albumPath=packagePath+'/album',otherPath='/admin/luxury/blind-box/packages/PERFORMANCE/album';
  assert.equal((await harness.raw(albumPath,undefined,publicViewer)).status,401);
  assert.equal((await harness.raw(albumPath,undefined,harness.finance)).status,403);
  const {scopeKey,packageKey,revision}=await harness.get(albumPath);
  assert.equal(packageKey,'BUSINESS');assert.equal(revision,0);
  const otherScope=(await harness.get(otherPath)).scopeKey;
  assert.notEqual(scopeKey,otherScope);
  const op=(expectedRevision:number)=>({scopeKey,expectedRevision,idempotencyKey:randomUUID()});
  const upload=async(name:string)=>{
   const data=new FormData();
   const bytes=readFileSync(join(__dirname,'../../luxury-miniprogram/src/assets/drive',name));
   data.append('file',new Blob([bytes],{type:'image/jpeg'}),name);
   data.append('scopeKey',scopeKey);
   return (await harness.post(albumPath+'/images',data)).id;
  };
  const cover=await upload('ridge.jpg');
  assert.equal(await upload('ridge.jpg'),cover);
  const publicImage='/public/luxury/album-images/'+cover;
  const img=()=>fetch(harness.base+'/api'+publicImage).then(x=>x.status);
  assert.equal(await img(),404);
  assert.equal((await harness.raw(otherPath+'/images/'+cover)).status,404);
  assert.equal((await harness.raw(albumPath+'/images/'+cover)).status,200);
  const content={headline:'午后出发',city:'南京',walk:'秦淮河',walkNote:'沿着河畔走一段。',
   sections:[{heading:'入夜',body:'路灯刚刚亮起。'},{heading:'拐角',body:'巷子里有家书店。'}],
   features:['城市','周末','长途'],away:{city:'上海',walk:'淮海路',caption:'梧桐树下的街角。'},
   photos:{cover:{fileId:cover,credit:'AI'},detail:{fileId:await upload('tea.jpg'),credit:'PHOTO'},away:{fileId:await upload('intake.jpg'),credit:'ILLUSTRATION'}}};
  const draftAlbum={...op(0),content};
  assert.equal((await harness.raw(otherPath+'/draft',{...op(0),scopeKey:otherScope,content})).status,400);
  assert.equal((await harness.raw(albumPath+'/draft',draftAlbum,harness.finance)).status,403);
  assert.equal((await harness.raw(albumPath+'/draft',{...op(0),content:{...content,monthlyFen:100}})).status,400);
  const savedAlbum=await harness.post(albumPath+'/draft',draftAlbum);
  assert.deepEqual(await harness.post(albumPath+'/draft',draftAlbum),savedAlbum);
  assert.equal(await img(),404);
  await harness.reject(albumPath+'/publish',op(0),harness.maker,'ALBUM_CHANGED');
  const show=op(1),albumLive=await harness.post(albumPath+'/publish',show);
  assert.deepEqual(await harness.post(albumPath+'/publish',show),albumLive);
  assert.equal(await img(),404,'disabled catalogue');
  const readPackage=async()=>(await harness.get(catalogue,publicViewer)).items.find((v:any)=>v.key==='BUSINESS');
  process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED='true';
  const packageBefore=await readPackage();
  assert.equal(packageBefore.id,live.id);assert.equal(packageBefore.album.cover,publicImage);
  assert.equal(await img(),200);
  await harness.post(albumPath+'/draft',{...op(2),content:{...content,headline:'只供预览',layout:['opening','features']}});
  assert.equal((await readPackage()).album.headline,content.headline);
  await harness.post(albumPath+'/withdraw',op(3));
  assert.equal((await readPackage()).album,undefined);
  assert.equal(await img(),404);
  await harness.post(albumPath+'/publish',op(4));
  const hide=await harness.post('/admin/luxury/catalog-settings',{...command(),subjectId:'BUSINESS',line:'DRAW',
   versionId:live.id,visible:false,recommended:false,sortOrder:1});
  assert.equal(await readPackage(),undefined);assert.equal(await img(),404);
  await harness.post('/admin/luxury/catalog-settings',{...command(hide.revision),subjectId:'BUSINESS',line:'DRAW',
   versionId:live.id,visible:true,recommended:false,sortOrder:1});
  assert.equal(await img(),200);
  const secondDraft=await harness.post(versionsPath,{...command(live.revision),baseVersionId:live.id});
  assert.equal(secondDraft.version,draft.version+1);
  assert.equal(secondDraft.configuration.kilometersPerMonth,1800);
  const newLive=await harness.post(versionsPath+'/'+secondDraft.id+'/publish',command(secondDraft.revision));
  assert.equal(newLive.status,'PUBLISHED');
  const {readSharedModels}=await import('../src/vehicles/model-supply-review');
  const year=blindBoxLaunchPackage('BUSINESS').models[0].year;
  const sources=(modelYear:number)=>harness.db.serial(tx=>readSharedModels(tx,{id:'demo',modelDefinitionId:poolMappings[0].modelId,year:modelYear}));
  assert.equal((await sources(year)).some(v=>v.line==='DRAW'&&v.version===newLive.version),true);
  assert.equal((await sources(year+1)).length,0);
  const first=await harness.get(packagePath+'?versionId='+live.id);
  const historical=first.selectedVersion;
  assert.equal(historical.status,'PUBLISHED','publishing a replacement must leave the earlier version enabled');
  assert.equal(historical.revision,live.revision);assert.equal(historical.retiredAt,null);
  assert.equal(first.salesVersionId,newLive.id);assert.deepEqual(historical.snapshot,live.snapshot);
  const unavailable=(error:any)=>error.getResponse?.().error?.code==='BLIND_BOX_PACKAGE_UNAVAILABLE';
  const readSource=(id:string)=>harness.db.serial(tx=>readPublishedBlindBoxPackage(tx,id));
  assert.equal((await readSource(live.id)).snapshotHash,live.snapshotHash);
  assert.equal((await readSource(newLive.id)).snapshotHash,newLive.snapshotHash);
  const {requireDrawSalesVersion}=await import('../src/luxury-blindbox/sales-version');
  const publicVersion=(id:string)=>harness.db.serial(tx=>requireDrawSalesVersion(tx,'BUSINESS',id));
  await publicVersion(newLive.id);
  await assert.rejects(publicVersion(live.id),(e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_PACKAGE_CHANGED');
  assert.deepEqual((await sources(year)).filter(v=>v.line==='DRAW').map(v=>v.version),[newLive.version]);
  const packageList=async()=>(await harness.get('/admin/luxury/blind-box/packages')).items.find((v:any)=>v.key==='BUSINESS');
  const toggle=(v:any)=>({...command(v.revision),reason:'核对已发布的套餐版本',confirmed:true,salesVersionId:newLive.id});
  const path=(v:any,action='suspend')=>versionsPath+'/'+v.id+'/'+action;
  await harness.reject(path(live),toggle(live),harness.finance,'FORBIDDEN');
  await harness.reject(path(live),{...toggle(live),salesVersionId:live.id},harness.maker,'REVISION_CONFLICT');
  await harness.reject(path(live).replace('BUSINESS','PERFORMANCE'),toggle(live),harness.maker,'REVISION_CONFLICT');
  const freeze=toggle(live),paused=await harness.post(path(live),freeze);
  assert.equal(paused.status,'SUSPENDED');assert.equal(paused.revision,live.revision+1);
  assert.deepEqual(paused.snapshot,live.snapshot);
  assert.deepEqual(await harness.post(path(live),freeze),paused);
  await harness.reject(path(live),{...freeze,reason:'同一流水不同内容'},harness.maker,'IDEMPOTENCY_CONFLICT');
  await harness.reject(path(live),toggle(live),harness.maker,'REVISION_CONFLICT');
  await assert.rejects(readSource(live.id),unavailable);
  assert.equal((await readPackage()).id,newLive.id);
  const restored=await harness.post(path(paused,'resume'),toggle(paused));
  assert.equal(restored.status,'PUBLISHED');assert.deepEqual(restored.snapshot,live.snapshot);
  assert.equal((await readPackage()).id,newLive.id);
  assert.equal((await packageList()).published.id,newLive.id);
  const parked=await harness.post(path(newLive),toggle(newLive));
  assert.equal(parked.status,'SUSPENDED');assert.equal((await packageList()).published,null);
  assert.equal((await packageList()).suspended.id,newLive.id);
  assert.equal(await readPackage(),undefined);assert.equal(await img(),404);
  assert.deepEqual(await sources(year),[]);
  assert.equal((await readSource(live.id)).snapshotHash,live.snapshotHash);
  await assert.rejects(readSource(newLive.id),unavailable);
  await assert.rejects(publicVersion(live.id));await assert.rejects(publicVersion(newLive.id));
  const reopened=await harness.post(path(parked,'resume'),toggle(parked));
  assert.deepEqual(reopened.snapshot,newLive.snapshot);
  assert.equal((await readPackage()).id,newLive.id);
  assert.equal((await packageList()).published.id,newLive.id);
  assert.equal((await harness.get(packagePath)).versions.filter((v:any)=>v.status==='PUBLISHED').length,2);
  process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED='true';
  const result=await harness.get(catalogue,publicViewer);
  const disclosed=result.items.find((item:{key:string})=>item.key==='BUSINESS');
  assert.equal(result.items.filter((v:any)=>v.key==='BUSINESS').length,1);
  assert.equal(disclosed.id,newLive.id);
  assert.equal(disclosed.album.headline,'只供预览');assert.equal(disclosed.album.cover,publicImage);
  assert.deepEqual(disclosed.album.layout,['opening','features']);assert.equal(disclosed.album.revision,5);
  assert.equal(disclosed.album.detail,'');assert.equal(disclosed.album.away.photo,'');
  assert.equal((await fetch(harness.base+'/api/public/luxury/album-images/'+content.photos.detail.fileId)).status,404);
  assert.equal((await harness.raw(albumPath+'/images/'+content.photos.detail.fileId)).status,200);
  assert.ok(!JSON.stringify(disclosed.album).includes('storagePath'));
  assert.equal(disclosed.monthlyFen,newLive.monthlyFen);
  assert.equal(disclosed.models.find((item:{key:string})=>item.key==='GHOST').years.length,3);
  assert.equal(Object.hasOwn(disclosed,'documents'),false);
  assert.equal(Object.hasOwn(disclosed,'snapshotHash'),false);
  const oldPaused=await harness.post(path(restored),toggle(restored));
  await harness.db.legalDocument.update({where:{id:documents.subscription},data:{status:'RETIRED'}});
  await harness.reject(path(oldPaused,'resume'),toggle(oldPaused),harness.maker,'BLIND_BOX_PACKAGE_UNAVAILABLE');
  assert.equal((await harness.get(packagePath+'?versionId='+live.id)).selectedVersion.status,'SUSPENDED');
  await assert.rejects(harness.db.serial(tx=>readPublishedBlindBoxPackage(tx,newLive.id)),unavailable);
  assert.deepEqual(await sources(year),[]);
  assert.equal(await img(),404);
  assert.ok(!(await harness.get(catalogue,publicViewer)).items.some((item:{id:string})=>item.id===newLive.id));
  assert.equal(harness.payment.providerCalls+harness.esignCalls+harness.externalCalls,0);
 }finally{
  try{
   if(harness.maker){
    await harness.db.luxuryCatalogSetting.deleteMany({where:{line:'DRAW',subjectId:'BUSINESS',updatedBy:harness.maker.id}});
    await harness.db.luxuryAlbumImage.deleteMany({where:{createdBy:harness.maker.id}});
    await harness.db.luxuryModelAlbum.deleteMany({where:{updatedBy:harness.maker.id}});
   }
   if(harness.maker)await harness.db.luxuryBlindBoxPackageVersion.deleteMany({where:{packageKey:'BUSINESS',createdBy:harness.maker.id}});
   if(testDocumentIds.length)await harness.db.legalDocument.deleteMany({where:{id:{in:testDocumentIds}}});
   if(testModelIds.length)await harness.db.modelDefinition.deleteMany({where:{id:{in:testModelIds}}});
  }finally{
   envKeys.forEach((key,index)=>{const before=originalEnv[index];if(before===undefined)delete process.env[key];else process.env[key]=before;});
   await harness.close();
  }
 }
});
