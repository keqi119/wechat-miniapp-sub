import test from 'node:test';
import assert from 'node:assert/strict';
import {versionSnapshot} from '../src/products/snapshot';
import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {MainCarController} from '../src/luxury-maincar/controller';
import {listMainCarOffers} from '../src/luxury-maincar/offers';
import {listSceneCatalog,readSceneCatalog} from '../src/luxury-scenarios/catalog';
import {sceneTemplateType} from '../src/luxury-scenarios/scene-template';
import {sceneOffer} from '../src/luxury-scenarios/source-readiness';
import {schedulingType} from '../src/luxury-scenarios/scheduling-policy';

test('mixed catalog preserves valid pagination and separates missing scene stock from stale sources',async()=>{
 const published={status:'PUBLISHED',confirmedBy:'r',confirmedAt:new Date(0),publishedAt:new Date(0),version:1};
 const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,i)=>({...published,id:i?'s':'q',type,content:'规则'}));
 const calendar={...published,id:'c',type:schedulingType,content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V1',scarcityByOfferVersion:{good:false,bad:false,stale:false},calendar:{fromDate:'2026-01-01',throughDate:'2027-12-31',workingDates:[],closedDates:[]}})};
 const template={...published,id:'t',type:sceneTemplateType,content:JSON.stringify({schema:sceneTemplateType,body:'场景',requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']})};
 const models=[{id:'m',brand:'合成品牌',name:'GT',modelYear:2024}];
 const referenceModels=[
  {id:'scene-one',brand:'合成品牌',name:'Spider',modelYear:2018},
  {id:'scene-two',brand:'合成品牌',name:'GT',modelYear:2019},
 ];
 const product={...published,publishedBy:'r',id:'p',productId:'product',businessKind:'LUXURY_MAINCAR',name:'合成主驾',months:3,minimumTermMonths:3,configurationVersion:1,monthlyFeeAmount:4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,energyDescription:'已核准',conditions:'合成测试',vehicleIds:['v'],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}]};
 const rows=['bad','good','stale'].map(id=>{
  const row={...published,id,offerId:id,revision:1,title:'GT',description:'性能主驾',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'车况已核',vehicleIds:['v'],productVersionId:'p',policyDraft:{quarterPolicyDocumentId:'q',scenePolicyDocumentId:'s',specialRestrictions:'无额外限制',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
  const publishedRow=id==='good'?{...row,policyDraft:{...row.policyDraft,sceneModelDefinitionIds:referenceModels.map(model=>model.id)}}:row;
  const snapshot=buildMainCarSnapshot(publishedRow,versionSnapshot(product),id==='stale'?[{...docs[0],content:'旧政策'},docs[1]]:docs,models,[...models,...referenceModels]);
  return {...publishedRow,productVersion:{productId:'catalog-'+id},snapshot:id==='bad'?{...snapshot,snapshotHash:'bad'}:snapshot};
 });
 const noBinding={count:async()=>0};
 let privatePhoto=false;
 const stock={id:'v',modelDefinitionId:'m',modelDefinition:models[0],vin:'TEST0000000000001',coverFileId:'catalog-photo',status:'IN_USE',catalogPublished:true,virtualAcceptanceScopeId:null};
 const imageQueries:any[]=[];
 const imageReads:string[]=[];
 const samplePhoto=(coverFileId:string)=>({vin:stock.vin,coverFileId});
 const settings:any[]=[];
 const tx={luxuryCatalogSetting:{findMany:async()=>settings},luxuryModelAlbum:{findMany:async()=>[]},mainCarOfferVersion:{groupBy:async()=>rows.map(r=>({offerId:r.id,_max:{version:1}})),count:async({where}:any)=>where.version?0:rows.length,
 findMany:async({skip=0,take}:any)=>rows.slice(skip,take===undefined?undefined:skip+take),findFirst:async({where}:any)=>rows.find(r=>r.id===where.id)},
 product:{findUnique:async()=>({luxuryPricingModelId:null})},productVersion:{findUnique:async()=>product},
 modelDefinition:{findMany:async(query:any)=>{
  if(!query.select?.vehicles)return models;
  imageQueries.push(query);
  return [
   {...referenceModels[0],vehicles:['private-cover','reference-cover'].map(samplePhoto)},
   {...referenceModels[1],modelYear:2024,vehicles:[samplePhoto('wrong-year-cover')]},
  ];
 }},
 vehicle:{findUnique:async()=>null,findMany:async({select}:any)=>select?.coverFileId?[stock]:[],count:async()=>1},
 storedFile:{findFirst:async({where}:any)=>{imageReads.push(where.id);return {id:where.id,purpose:'vehicle',mimeType:'image/jpeg',adminId:'r',customerId:null,fieldTaskId:null};}},
 electronicFileQuarantine:noBinding,partnerSettlementFile:{findUnique:async()=>null},archiveFile:noBinding,archiveVersion:noBinding,insurancePolicyFile:noBinding,partnerIdentityBinding:noBinding,partnerVerification:noBinding,partnerVehicleBindingProposal:noBinding,ownerVehicle:noBinding,partnerVehicleBindingHistory:noBinding,partnerCooperationDraft:{findMany:async()=>[]},partnerCooperationSubmission:{findMany:async()=>[]},partnerAgreementVersion:noBinding,assetPrivateFile:{findUnique:async()=>null},orderRenewalCancellation:noBinding,vehicleDocumentFile:{count:async({where}:any)=>Number(privatePhoto||where.fileId==='private-cover')},vehicleInspectionFile:noBinding,renewalCancellationFact:noBinding,
 legalDocument:{findMany:async({where}:any)=>where.type===schedulingType?[calendar]:where.type===sceneTemplateType?[template]:docs}};
 const main=new MainCarController({serial:(f:any)=>f(tx)} as any);
 const detail=(id:string)=>(main as any).offerDetail(id);
 const old=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  for(const read of [(q:any)=>listMainCarOffers(tx,q,false),(q:any)=>listSceneCatalog(tx,q)]){
   for(const [page,id] of [[1,'good'],[2,'stale']] as const){
    const r=await read({page,pageSize:1});assert.equal(r.total,2);assert.deepEqual(r.items.map((i:any)=>i.id),[id]);
    if('canApply' in r.items[0])assert.equal(r.items[0].canApply,false);
    else assert.deepEqual(r.items[0].availableActions,[]);
    assert.ok('coverImageUrl' in r.items[0]);
    assert.equal(r.items[0].coverImageUrl,'/api/public/media/catalog-photo');
    assert.equal(Object.hasOwn(r.items[0],'sceneModelCoverImages'),false);
    assert.ok(!JSON.stringify(r.items[0]).includes(stock.vin));
   }
  }
  for(const id of ['good','stale']){
   const mainItem=await detail(id);assert.equal(mainItem.canApply,false);assert.equal(mainItem.coverImageUrl,'/api/public/media/catalog-photo');
   if(id==='good'){
    assert.deepEqual(mainItem.sceneModelCoverImages,{'scene-one':'/api/public/media/reference-cover','scene-two':null});
    assert.deepEqual(mainItem.sceneModels,referenceModels);
    assert.equal(Object.hasOwn(rows[1].snapshot,'sceneModelCoverImages'),false);
   }else assert.equal(Object.hasOwn(mainItem,'sceneModelCoverImages'),false);
   const scene=await readSceneCatalog(tx,id);assert.deepEqual(scene.availableActions,[]);
   assert.equal(scene.coverImageUrl,'/api/public/media/catalog-photo');
   assert.ok(scene.blockers.some(b=>b.code===(id==='stale'?'SCENE_OFFER_UNAVAILABLE':'SCENE_STOCK_UNAVAILABLE')));
  }
  assert.equal(imageQueries.length,1);
  assert.deepEqual(imageQueries[0].where.OR,referenceModels);
  assert.equal(imageQueries[0].select.vehicles.where.catalogPublished,true);
  assert.equal(imageQueries[0].select.vehicles.where.virtualAcceptanceScopeId,null);
  assert.ok(imageQueries[0].select.vehicles.take<=5);
  assert.ok(imageReads.includes('private-cover')&&imageReads.includes('reference-cover')&&!imageReads.includes('wrong-year-cover'));
  settings.push({subjectId:'catalog-good',visible:false,recommended:false,sortOrder:0});
  assert.equal((await listMainCarOffers(tx,{},false)).total,1);
  assert.equal((await listSceneCatalog(tx,{})).total,2,'主驾下架不改变场景目录，包括未指定车型范围的历史换用');
  await assert.rejects(detail('good'),(e:any)=>e.getStatus()===404);
  settings.length=0;
  const empty={...rows[1],policyDraft:{...rows[1].policyDraft,sceneModelDefinitionIds:[]}};
  empty.snapshot=buildMainCarSnapshot(empty,versionSnapshot(product),docs,models);
  rows[1]=empty;
  assert.deepEqual((await detail('good')).sceneModelCoverImages,{});
  assert.equal(imageQueries.length,1);
  privatePhoto=true;
  assert.equal((await detail('good')).coverImageUrl,null);
  assert.equal((await readSceneCatalog(tx,'good')).coverImageUrl,null);
  for(const fn of [detail,(id:string)=>readSceneCatalog(tx,id)])await assert.rejects(fn('bad'),(e:any)=>e.getStatus()===404);
  tx.mainCarOfferVersion.count=async()=>1;
  await assert.rejects(sceneOffer(tx,'good'),(e:any)=>e.getStatus()===409);
  assert.equal((await sceneOffer(tx,'good',{retained:true})).offerVersionId,'good');
  tx.mainCarOfferVersion.count=async()=>0;
  tx.productVersion.findUnique=async()=>{throw Error('connection lost');};
  await assert.rejects(readSceneCatalog(tx,'good'),/connection lost/);
 }finally{if(old===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=old;}
});
