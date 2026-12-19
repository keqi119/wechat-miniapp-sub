import assert from 'node:assert/strict';
import test from 'node:test';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {appId,mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

import {missingDocuments} from './private-documents';
import {legalContentHash} from '../src/operations/legal-template';

async function createV2Offer(h:JourneyHarness){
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
 const preflight=await h.get(admin+'/'+candidate.id+'/publish-checks');
 assert.equal(preflight.vehicles[0].occupancy,'FREE');
 assert.deepEqual(preflight.vehicles[0].blockers.filter((b:any)=>b.reason==='GAP').map((b:any)=>b.insuranceType).sort(),['COMMERCIAL','COMPULSORY_TRAFFIC']);
 await h.reject(admin+'/'+candidate.id+'/publish',command(candidate.revision),h.reviewer,'MAINCAR_COVERAGE_REQUIRED');
 const {sceneInsurance}=await import('./luxury-scenario-fixture');
 await sceneInsurance(h,vehicle.id);
 const live=await h.post(admin+'/'+candidate.id+'/publish',command(candidate.revision),h.reviewer);
 const customer=await mainCarCustomer(h,'月付主驾');
 const publicPath='/public/luxury/maincar-offers/',releases='/admin/luxury/maincar-releases/';
 return {vehicle,offer,productPath,rates,draft,versions,termDepositAmounts,stored,quarterPolicyDocumentId,scenePolicyDocumentId,policy,admin,live,customer,publicPath,releases};
}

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
  const {vehicle,offer,productPath,rates,draft,versions,termDepositAmounts,stored,quarterPolicyDocumentId,scenePolicyDocumentId,policy,admin,live,customer,publicPath,releases}=await createV2Offer(h);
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
  assert.equal(updated.applicationCheck,undefined,'do not report a hidden version as the customer entry');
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
  // The price is model-scoped. A reviewed selection on the new draft must not
  // require a pre-existing listing or re-enable its suspended predecessor.
  const priorPrice=await h.db.productVersion.findUniqueOrThrow({where:{id:pre.id}});
  const priorOffer=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:draftOffer.id}});
  const named=await append();
  await h.post(productPath+'/publish',{...command(named.revision),versionId:named.id});
  await h.post(versions+'/'+pre.id+'/suspend',{...command(priorPrice.revision),reason:'验证旧版人工停用'});
  const fixed=await h.post(admin,{...offer,...command(priorOffer.revision),previousVersionId:priorOffer.id,productVersionId:named.id,
   policyDraft:{...policy,monthlyPolicyDocumentId:quarterPolicyDocumentId,scenePolicyDocumentId,sceneModelDefinitionIds:[]}});
  const selectedUrl=releases+named.id;
  const preview=()=>h.get(selectedUrl+'?stockMode=SELECTED');
  const selectedRequest=(view:any)=>({...request(view),stockMode:'SELECTED'});
  const legacy=await h.get(admin+'/'+fixed.id+'/publish-checks');
  assert.ok(legacy.vehicles[0].blockers.some((b:any)=>b.code==='PLAN_UNAVAILABLE'));
  const coverage=await h.db.insurancePolicyVersion.findFirstOrThrow({where:{vehicleIds:{has:vehicle.id},status:'APPROVED'}});
  await h.db.insurancePolicyVersion.update({where:{id:coverage.id},data:{endAt:new Date(Date.now()+10*86400000)}});
  const missingInsurance=await preview();
  assert.equal(missingInsurance.vehicles[0].action,'CREATE');
  assert.equal(missingInsurance.vehicles[0].occupancy,'FREE');
  assert.equal(missingInsurance.vehicles[0].currentValid,true);
  const gaps=missingInsurance.vehicles[0].blockers.filter((b:any)=>b.reason==='GAP');
  assert.deepEqual(gaps.map((b:any)=>b.code).sort(),['INSURANCE_COMMERCIAL_GAP','INSURANCE_COMPULSORY_TRAFFIC_GAP']);
  assert.ok(gaps.every((g:any)=>g.from&&g.until&&g.target==='insurance'&&g.message.includes('北京时间')));
  assert.equal(missingInsurance.planHash,(await preview()).planHash,'time-dependent display ranges do not invalidate a review');
  await h.reject(selectedUrl,selectedRequest(missingInsurance),h.maker,'MAINCAR_RELEASE_BLOCKED');
  await h.db.insurancePolicyVersion.update({where:{id:coverage.id},data:{endAt:coverage.endAt}});
  const {shanghaiDay}=await import('../src/usage/rules');
  const stock=()=>h.get('/admin/luxury/maincar-stock/'+named.id+'?startDate='+shanghaiDay(new Date())+'&offerVersionId='+fixed.id);
  const checked=(await stock()).items.find((car:any)=>car.vehicleId===vehicle.id);
  assert.deepEqual(checked.blockers,[]);
  assert.equal(checked.releaseAction,'CREATE');
  const plan=await preview();
  assert.equal(plan.baseId,fixed.id);
  assert.equal(plan.canPublish,true,JSON.stringify([plan.blockers,plan.vehicles]));
  assert.equal(plan.baseRevision,fixed.revision);
  const supply='/admin/luxury/inventory/vehicles/'+vehicle.id+'/supply';
  const updateSupply=async(excluded:boolean)=>{
   const state=await h.get(supply);
   await h.post(supply,{...command(state.revision),vehicleRevision:state.vehicleRevision,excluded,reason:excluded?'核验手工排除':'核验恢复授权'});
  };
  await updateSupply(true);
  const removed=await preview();
  assert.equal(removed.canPublish,false);
  assert.ok(removed.vehicles[0].blockers.some((b:any)=>b.code==='LUXURY_SUPPLY_EXCLUDED'));
  await h.reject(selectedUrl,selectedRequest(plan),h.maker,'REVISION_CONFLICT');
  await h.reject(selectedUrl,selectedRequest(removed),h.maker,'MAINCAR_RELEASE_BLOCKED');
  await updateSupply(false);
  await h.reject(selectedUrl,selectedRequest(plan),h.maker,'REVISION_CONFLICT');
  assert.equal(plan.append,false);
  assert.equal(plan.stockMode,'SELECTED');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:named.id}}),0);
  const previousStock=await h.db.vehicleListing.findUniqueOrThrow({where:{id:slot.id}});
  await h.db.vehicleListing.update({where:{id:slot.id},data:{visible:false}});
  const stopped=await preview();
  assert.equal(stopped.canPublish,false);
  assert.equal(stopped.vehicles[0].action,'BLOCKED');
  assert.ok((await stock()).items.find((car:any)=>car.vehicleId===vehicle.id).blockers.some((b:any)=>b.code==='PLAN_STOPPED'));
  await h.reject(selectedUrl,selectedRequest(plan),h.maker,'REVISION_CONFLICT');
  await h.db.vehicleListing.update({where:{id:slot.id},data:{visible:true}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'RESERVED'}});
  assert.equal((await preview()).canPublish,false);
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'PUBLISHED'}});
  const bodySelected=selectedRequest(await preview());
  const receipt=await h.post(selectedUrl,bodySelected);
  assert.deepEqual(await h.post(selectedUrl,bodySelected),receipt);
  assert.equal(receipt.id,fixed.id);
  assert.equal(receipt.stockCount,1);
  assert.equal(receipt.stockMode,'SELECTED');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:named.id,status:'PUBLISHED',visible:true}}),1);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:pre.id}})).status,'SUSPENDED');
  assert.equal((await h.db.vehicleListing.findUniqueOrThrow({where:{id:slot.id}})).revision,previousStock.revision);
  assert.deepEqual((await h.get(admin+'/'+fixed.id)).vehicleIds,[vehicle.id]);
  assert.deepEqual((await h.get(publicPath+fixed.id,customer)).termMonthlyFees,nextRates);
  // A scope edit never resubmits the offer form or edits a live snapshot.
  const pathFor=(row:any)=>admin+'/'+row.id+'/scene-scope-drafts';
  const scopeFor=(row:any,ids:string[])=>({...command(row.revision),productVersionId:row.productVersionId,
   mode:ids.length?'SELECTED':'MAINCAR_ONLY',sceneModelDefinitionIds:ids});
  const published=await h.get(admin+'/'+fixed.id);
  const original=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:fixed.id}});
  const other=await h.db.modelDefinition.create({data:{brand:'合成品牌',name:h.prefix+'换用',modelYear:2021}});
  const nextYear=await h.db.modelDefinition.create({data:{brand:other.brand,name:other.name,modelYear:2022}});
  const missingYear=await h.db.modelDefinition.create({data:{brand:other.brand,name:h.prefix+'待核对'}});
  const change=scopeFor(published,[other.id,nextYear.id]);
  const uri=pathFor(published);
  await h.reject(uri,change,h.finance);
  await h.reject(uri,{...change,vehicleIds:[]},h.maker,'VALIDATION');
  await h.reject(uri,{...change,mode:'MAINCAR_ONLY'},h.maker,'VALIDATION');
  await h.reject(uri,{...change,sceneModelDefinitionIds:[]},h.maker,'VALIDATION');
  await h.reject(uri,scopeFor(published,[other.id,other.id]),h.maker,'VALIDATION');
  await h.reject(uri,scopeFor(published,[missingYear.id]),h.maker,'MAINCAR_SCENE_MODEL_INVALID');
  await h.reject(uri,{...change,productVersionId:pre.id},h.maker,'REVISION_CONFLICT');
  await h.reject(uri,{...change,revision:published.revision+1},h.maker,'REVISION_CONFLICT');
  const added=await h.post(uri,change);
  assert.deepEqual(await h.post(uri,change),added);
  await h.reject(uri,{...change,sceneModelDefinitionIds:[other.id]},h.maker,'IDEMPOTENCY_CONFLICT');
  await h.reject(uri,scopeFor(published,[nextYear.id]),h.maker,'REVISION_CONFLICT');
  assert.equal(added.status,'DRAFT');assert.equal(added.version,published.version+1);
  for(const key of ['offerId','title','description','category','yearMin','yearMax','conditionStandard','modelDefinitionIds','productVersionId','vehicleIds'])
   assert.deepEqual(added[key],published[key],key);
  assert.deepEqual(added.policyDraft,{...published.policyDraft,sceneModelDefinitionIds:[other.id,nextYear.id]});
  assert.equal((await h.get(publicPath+published.id,customer)).id,published.id);
  assert.equal((await preview()).allowedModels,2);
  const oldPlan=await preview();
  const removedScope=await h.post(pathFor(added),scopeFor(added,[nextYear.id]));
  assert.deepEqual(removedScope.policyDraft,{...added.policyDraft,sceneModelDefinitionIds:[nextYear.id]});
  await h.reject(selectedUrl,selectedRequest(oldPlan),h.maker,'REVISION_CONFLICT');
  assert.equal((await h.get(admin+'/'+removedScope.id)).status,'DRAFT');
  const ready=await preview();
  assert.equal(ready.baseId,removedScope.id);assert.equal(ready.allowedModels,1);
  assert.equal(ready.canPublish,true,'a scene model need not have available stock');
  const released=await h.post(selectedUrl,selectedRequest(ready));
  assert.equal(released.id,removedScope.id);
  const liveScope=await h.get(publicPath+released.id,customer);
  assert.deepEqual(liveScope.termMonthlyFees,nextRates);
  assert.deepEqual(liveScope.sceneModels.map((v:any)=>v.id),[nextYear.id]);
  const releasedRow=await h.get(admin+'/'+released.id);
  const only=await h.post(pathFor(releasedRow),scopeFor(releasedRow,[]));
  assert.deepEqual(only.policyDraft.sceneModelDefinitionIds,[]);
  const noScenes=await preview();
  assert.equal(noScenes.allowedModels,0);
  assert.equal((await h.post(selectedUrl,selectedRequest(noScenes))).id,only.id);
  assert.deepEqual((await h.get(publicPath+only.id,customer)).sceneModels,[]);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:fixed.id}}),original);
  const finalScope=await h.get(admin+'/'+only.id),finalUri=pathFor(finalScope);
  await h.reject(finalUri,scopeFor(finalScope,[]),h.maker,'MAINCAR_SCENE_SCOPE_UNCHANGED');
  const racers=await Promise.all([other,nextYear].map(model=>h.raw(finalUri,scopeFor(finalScope,[model.id]),h.maker)));
  assert.equal(racers.filter(r=>r.status>=200&&r.status<300).length,1);
  assert.equal(racers.filter(r=>r.status===409&&r.data.error?.code==='REVISION_CONFLICT').length,1);
  assert.equal(await h.db.mainCarOfferVersion.count({where:{offerId:published.offerId,version:{gt:only.version}}}),1);
  assert.deepEqual((await h.get(publicPath+only.id,customer)).sceneModels,[]);
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:named.id}}),1);
  const firstDate=(id:string,hash:string)=>publicPath+id+'/first-use-availability?requestedStartDate='+shanghaiDay(new Date())+'&offerSnapshotHash='+hash;
  await h.reject(firstDate(released.id,liveScope.snapshotHash),undefined,customer,'NOT_FOUND');
  const current=await h.get(publicPath+only.id,customer);
  assert.equal(current.firstUseDateCheck,true);
  const calendar=firstDate(current.id,current.snapshotHash);
  assert.equal((await h.get(calendar,customer)).available,true);
  const price=await h.db.productVersion.findUniqueOrThrow({where:{id:named.id}});
  const paused=await h.post(versions+'/'+named.id+'/suspend',{...command(price.revision),reason:'隔离核对手动停用'});
  const pausedView=await h.get(publicPath+only.id,customer);
  assert.equal(pausedView.canApply,false);
  assert.equal(pausedView.firstUseDateCheck,undefined);
  const disabledCheck=(await h.get(admin+'/'+only.id)).applicationCheck;
  assert.equal(disabledCheck.sourceReady,false);
  assert.equal(disabledCheck.noticeVersion,h.docs['luxury-application'].version);
  await h.reject(calendar,undefined,customer,'MAINCAR_SOURCE_CHANGED');
  await h.post(versions+'/'+named.id+'/resume',{...command(paused.revision),reason:'隔离核对手动恢复'});
  assert.equal((await h.get(admin+'/'+only.id)).applicationCheck.sourceReady,true);
  assert.equal((await h.get(calendar,customer)).available,true);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});

test('文书换版 • 原三档 V2 商品只追加 R8，定价、共享库存、换用范围、下架和历史均不改',
 {skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8')},async()=>{
 const h=new JourneyHarness();
 const saved=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='false';
  await h.start();
  const {vehicle,stored,live,admin,rates,releases,termDepositAmounts}=await createV2Offer(h);
  const before=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}});
  const inventory=()=>h.db.vehicleListing.findMany({where:{vehicleId:vehicle.id},orderBy:{id:'asc'}});
  const prices=()=>h.db.productVersion.findMany({where:{productId:stored.productId},orderBy:{id:'asc'}});
  const frozen=await inventory(),unchanged=await prices();
  const url=releases+stored.id,selection={r8FromOfferVersionId:before.id};
  const preview=()=>h.get(url+'?'+new URLSearchParams(selection));
  const request=(p:any)=>({...command(p.revision),...selection,stockMode:p.stockMode,planHash:p.planHash});
  const draft=await h.post('/admin/luxury/maincar/r8/document-drafts',{idempotencyKey:command().idempotencyKey},h.reviewer);
  for(const {id,status} of draft.items){
   if(status==='PUBLISHED')continue;
   const row=await h.db.legalDocument.findUniqueOrThrow({where:{id}});
   await h.post('/admin/legal-documents/'+id+'/activate',{idempotencyKey:command().idempotencyKey,confirmed:true,
    expectedVersion:row.version,expectedContentHash:legalContentHash(row)},h.reviewer);
  }
  const initial=await preview();
  assert.equal(initial.r8FromOfferVersionId,live.id);
  assert.equal(initial.stockMode,'SELECTED');
  assert.equal(initial.documentRelease,'R8');
  assert.equal(initial.canPublish,true,JSON.stringify(initial.blockers));
  assert.equal(initial.append,true);
  assert.deepEqual(initial.termMonthlyFees,rates);
  assert.deepEqual(initial.termDepositAmounts,termDepositAmounts);
  assert.deepEqual(initial.sceneModelDefinitionIds,[]);
  assert.equal(initial.vehicles.length,1);
  assert.equal(initial.vehicles[0].action,'KEEP');
  assert.equal(initial.vehicles[0].id,vehicle.id);
  assert.equal((await h.get(admin+'/'+live.id)).documentRelease,null);
  await h.reject(url,undefined,h.maker,'REVISION_CONFLICT');
  await h.reject(url,request(initial),h.finance,'FORBIDDEN');
  await h.reject(url,{...request(initial),stockMode:'MODEL'},h.maker,'REVISION_CONFLICT');
  await h.reject(url,{...request(initial),r8FromOfferVersionId:'another-offer'},h.maker,'REVISION_CONFLICT');
  await h.post('/admin/luxury/catalog-settings',{...command(),line:'MAINCAR',subjectId:stored.productId,versionId:live.id,
   visible:false,recommended:true,sortOrder:7});
  await h.reject(url,request(initial),h.maker,'REVISION_CONFLICT');
  const hidden=await preview(),data=request(hidden);
  assert.equal(hidden.visible,false);
  const receipt=await h.post(url,data,h.maker);
  assert.equal(receipt.documentRelease,'R8');
  assert.equal(receipt.visible,false);
  assert.deepEqual(await h.post(url,data,h.maker),receipt);
  const next=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:receipt.id}});
  assert.equal(next.offerId,before.offerId);
  assert.equal(next.version,before.version+1);
  assert.equal((next.snapshot as any).documentRelease,'R8');
  assert.equal((await h.get(admin+'/'+receipt.id)).documentRelease,'R8');
  for(const key of ['productVersionId','title','description','vehicleIds','yearMin','yearMax','modelDefinitionIds','conditionStandard'] as const)
   assert.deepEqual(next[key],before[key],key);
  for(const key of ['sceneModelDefinitionIds','conditionLimits','stockMode','specialRestrictions','scarce'])
   assert.deepEqual((next.policyDraft as any)[key],(before.policyDraft as any)[key],key);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:before.id}}),before);
  assert.deepEqual(await prices(),unchanged);
  assert.deepEqual(await inventory(),frozen);
  await h.reject(url+'?r8FromOfferVersionId='+next.id,undefined,h.maker,'REVISION_CONFLICT');
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  if(saved===undefined)delete process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
  else process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=saved;
 }
});
