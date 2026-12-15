import assert from 'node:assert/strict';
import test from 'node:test';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {appId,mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('三档改价发布与履约绑定整单生效，手工开关、历史记录及权限独立',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 const saved={
  WECHAT_MINIPROGRAM_APP_ID:process.env.WECHAT_MINIPROGRAM_APP_ID,
  WECHAT_ADDITIONAL_MINIPROGRAMS_JSON:process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON,
  LUXURY_MAINCAR_TRANSACTIONS_ENABLED:process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED,
 };
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-standard';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'test-only'}]);
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='false';
  // JourneyHarness checks the dedicated loopback test database before any writes.
  await h.start();
  const {vehicle,offer}=await mainCarSources(h);
  const previous=await h.db.productVersion.findUniqueOrThrow({where:{id:offer.productVersionId}});
  const productPath='/admin/products/'+previous.productId;
  const family=await h.get(productPath);
  const rates={3:4099900,6:3899900,12:3699900};
  const draft={
   businessKind:'LUXURY_MAINCAR',configurationVersion:3,months:3,minimumTermMonths:3,
   name:'GT 月付测试',monthlyFeeAmount:rates[3],mileagePerMonthKm:1500,excessMileagePriceAmount:1500,
   energyDescription:'能源自付',conditions:'合成主驾测试',vehicleIds:[],modelDefinitionIds:offer.modelDefinitionIds,
   scarceVehicle:true,items:[{kind:'BASE_SUBSCRIPTION'}],
  };
  const versions=productPath+'/versions';
  const termDepositAmounts={3:7500000,6:6300001,12:5800000};
  const created=await h.post(versions,{...command(family.revision),...draft,termMonthlyFees:rates,termDepositAmounts});
  await h.post(productPath+'/publish',{...command(created.revision),versionId:created.id});
  const stored=await h.db.productVersion.findUniqueOrThrow({where:{id:created.id}});
  await h.publishGoods(vehicle.id,stored.id);
  const {quarterPolicyDocumentId,scenePolicyDocumentId,...policy}=offer.policyDraft;
  for(const [id,type] of [[quarterPolicyDocumentId,currentMonthlyMainCarDocumentType],[scenePolicyDocumentId,currentSceneDocumentType]]){
   const latest=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
   await h.db.legalDocument.update({where:{id},data:{type,version:(latest._max.version??0)+1}});
  }
  const admin='/admin/luxury/maincar-offers';
  const candidate=await h.post(admin,{...command(),...offer,productVersionId:stored.id,
   policyDraft:{...policy,monthlyPolicyDocumentId:quarterPolicyDocumentId,scenePolicyDocumentId,sceneModelDefinitionIds:[]}});
  const live=await h.post(admin+'/'+candidate.id+'/publish',command(candidate.revision),h.reviewer);
  const customer=await mainCarCustomer(h,'月付主驾');
  const publicPath='/public/luxury/maincar-offers/',releases='/admin/luxury/maincar-releases/';
  const nextRates={3:4050000,6:3800000,12:3600000};
  const append=async()=>h.post(versions,{...command((await h.get(productPath)).revision),...draft,monthlyFeeAmount:nextRates[3],termMonthlyFees:nextRates,termDepositAmounts});
  const next=await append(),url=releases+next.id;
  const initial=await h.get(url);
  const request=(view:any)=>({...command(view.revision),planHash:view.planHash});
  assert.equal(initial.baseId,live.id);
  assert.equal(initial.visible,true);
  assert.deepEqual(initial.blockers,[]);
  assert.deepEqual(initial.vehicles.map((item:any)=>[item.id,item.action,item.blockers]),[[vehicle.id,'CREATE',[]]]);
  assert.equal(initial.canPublish,true);
  assert.equal(initial.planHash,(await h.get(url)).planHash);
  // A withdrawn old listing stays withdrawn. The automatically prepared price cannot turn the VIN back on.
  const priorListing=await h.db.vehicleListing.findUniqueOrThrow({where:{vehicleId_productVersionId:{vehicleId:vehicle.id,productVersionId:stored.id}}});
  await h.db.vehicleListing.update({where:{id:priorListing.id},data:{visible:false}});
  const disabled=await h.get(url);
  assert.equal(disabled.vehicles[0].action,'BLOCKED');
  await h.reject(url,request(disabled),h.maker,'MAINCAR_RELEASE_BLOCKED');
  await h.db.vehicleListing.update({where:{id:priorListing.id},data:{visible:true}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{catalogPublished:false}});
  const unavailable=await h.get(url);
  assert.equal(unavailable.canPublish,false);
  assert.ok(unavailable.vehicles[0].blockers.some((value:any)=>value.code==='MAINCAR_STOCK_DISABLED'));
  await h.reject(url,request(unavailable),h.maker,'MAINCAR_RELEASE_BLOCKED');
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).catalogPublished,false);
  await h.db.vehicle.update({where:{id:vehicle.id},data:{catalogPublished:true}});
  const listings=()=>h.db.vehicleListing.count({where:{productVersionId:next.id}});
  assert.equal(await listings(),0);
  assert.deepEqual((await h.get(publicPath+live.id,customer)).termMonthlyFees,rates);
  await h.reject(url,request(initial),h.finance);
  await h.reject(url,{...request(initial),visible:true},h.reviewer,'VALIDATION');
  await h.reject(url,{...request(initial),revision:initial.revision+1},h.maker,'REVISION_CONFLICT');
  // A later manual delisting invalidates a preview even if the price revision did not change.
  const visibility={line:'MAINCAR',subjectId:stored.productId,versionId:live.id,visible:false,recommended:true,sortOrder:7};
  await h.post('/admin/luxury/catalog-settings',{...command(),...visibility});
  await h.reject(url,request(initial),h.maker,'REVISION_CONFLICT');
  const hidden=await h.get(url),body=request(hidden);
  assert.equal(hidden.visible,false);
  assert.notEqual(initial.planHash,hidden.planHash);
  // Force the last step to fail after the product, plan, slot and new offer are written.
  const {releaseMainCar}=await import('../src/luxury-maincar/release');
  const actor=await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}});
  await assert.rejects(h.db.$transaction(async tx=>{
   const proxy=new Proxy(tx,{get(db,name){
    if(name!=='mainCarOfferVersion')return Reflect.get(db,name);
    return new Proxy(db.mainCarOfferVersion,{get(table,key){
     if(key!=='update')return Reflect.get(table,key);
     return async(arg:any)=>{
      assert.equal(arg.data.status,'PUBLISHED');
      assert.equal(await tx.vehicleListing.count({where:{productVersionId:next.id,status:'PUBLISHED'}}),1);
      assert.equal((await tx.productVersion.findUniqueOrThrow({where:{id:next.id}})).status,'PUBLISHED');
      throw Error('synthetic publish failure');
     };
    }});
   }});
   await releaseMainCar(proxy,actor,next.id,body);
  },{timeout:15000}),/synthetic publish failure/);
  assert.equal(await listings(),0);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:next.id}})).status,'DRAFT');
  assert.equal(await h.db.mainCarOfferVersion.count({where:{productVersionId:next.id}}),0);
  const result=await h.post(url,body);
  assert.deepEqual(await h.post(url,body),result);
  await h.reject(url,{...body,planHash:'a'.repeat(64)},h.maker,'IDEMPOTENCY_CONFLICT');
  assert.equal(await listings(),1);
  assert.equal(result.productVersionId,next.id);
  const updated=await h.get(admin+'/'+result.id);
  assert.equal(updated.catalogState,'HIDDEN');
  assert.equal(updated.status,'PUBLISHED');
  assert.equal(updated.version,live.version+1);
  assert.deepEqual(updated.termMonthlyFees,nextRates);
  assert.deepEqual(updated.termDepositAmounts,termDepositAmounts);
  assert.deepEqual((await h.get(admin+'/'+live.id)).termMonthlyFees,rates);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:stored.id}})).status,'PUBLISHED');
  for(const id of [live.id,result.id])await h.reject(publicPath+id,undefined,customer,'NOT_FOUND');
  await h.post('/admin/luxury/catalog-settings',{...command(1),...visibility,versionId:result.id,visible:true});
  assert.deepEqual((await h.get(publicPath+result.id,customer)).termMonthlyFees,nextRates);
  // Existing price, offer and stock drafts are consumed once and never replaced silently.
  const pre=await append();
  await h.post(productPath+'/publish',{...command(pre.revision),versionId:pre.id});
  const slot=await h.post('/admin/goods',{...command(),vehicleId:vehicle.id,productVersionId:pre.id,visible:true,recommended:false,sortOrder:0});
  const draftOffer=await h.post(admin,{...offer,...command(updated.revision),previousVersionId:result.id,productVersionId:pre.id,
   policyDraft:{...policy,monthlyPolicyDocumentId:quarterPolicyDocumentId,scenePolicyDocumentId,sceneModelDefinitionIds:[]}});
  const path=releases+pre.id;
  const existing=await h.get(path);
  assert.equal(existing.vehicles[0].action,'PUBLISH');
  assert.equal(existing.baseId,draftOffer.id);
  await h.db.vehicleListing.update({where:{id:slot.id},data:{visible:false,revision:{increment:1}}});
  const excluded=await h.get(path);
  assert.equal(excluded.canPublish,false);
  assert.equal(excluded.vehicles[0].action,'BLOCKED');
  await h.reject(path,request(existing),h.maker,'REVISION_CONFLICT');
  await h.reject(path,request(excluded),h.maker,'MAINCAR_RELEASE_BLOCKED');
  await h.db.vehicleListing.update({where:{id:slot.id},data:{visible:true,revision:{increment:1}}});
  const resume=await h.get(path);
  const outcomes=await Promise.all([h.raw(path,request(resume),h.maker),h.raw(path,request(resume),h.reviewer)]);
  assert.deepEqual(outcomes.map(item=>item.status).sort(),[201,409]);
  assert.equal(outcomes.find(item=>item.status===201)?.data.id,draftOffer.id);
  assert.equal((await h.db.vehicleListing.findUniqueOrThrow({where:{id:slot.id}})).status,'PUBLISHED');
  assert.equal(await h.db.mainCarOfferVersion.count({where:{productVersionId:pre.id}}),1);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
