import test from 'node:test';
import assert from 'node:assert/strict';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
import {mainCarCustomer,mainCarSources,appId} from './maincar-request-fixture';

test('真实主驾商品、同键重放、车型约束与并发首车预留',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness(),env={WECHAT_MINIPROGRAM_APP_ID:process.env.WECHAT_MINIPROGRAM_APP_ID,WECHAT_ADDITIONAL_MINIPROGRAMS_JSON:process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON};
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-legacy';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'test-only'}]);
  await h.start();
  const admin='/admin/luxury/maincar-offers',requests='/customer/luxury/maincar-requests',ops='/admin/luxury/maincar-requests';
  await h.get(admin);
  const {vehicle,plan,offer}=await mainCarSources(h);
  const sceneModel=await h.db.modelDefinition.create({data:{brand:'本地测试',name:'Spider',modelYear:2018,powertrainType:'FUEL'}});
  const scenePhoto=await h.proof(h.maker,'vehicle',true);
  const sceneVehicle=await h.db.vehicle.create({
   data:{brand:sceneModel.brand,model:sceneModel.name,title:'本地测试Spider',year:2020,city:'上海',modelDefinitionId:sceneModel.id,
    mileageKm:500,status:'PUBLISHED',catalogPublished:true,coverFileId:scenePhoto.id,mediaFileIds:[scenePhoto.id],vin:'SCEN'+vehicle.vin!.slice(4)},
  });
  const draft=await h.post(admin,{...command(),...offer,policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:[sceneModel.id]}});
  await h.reject(admin,{...command(),...offer},h.finance,'FORBIDDEN');
  const publication=admin+'/'+draft.id+'/publish';
  await h.reject(publication,command(),h.finance,'FORBIDDEN');
  const owner=(await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}})).ownerId;
  await h.db.vehicleOwner.update({where:{id:owner},data:{contactPhone:''}});
  const checks=await h.get(admin+'/'+draft.id+'/publish-checks');
  assert.equal(checks.canPublish,true);
  assert.ok(checks.vehicles[0].blockers.some((b:{code:string})=>b.code==='PARTNER_INFO'));
  await h.reject(publication,command(),h.maker,'PUBLISH_REQUIREMENTS');
  await h.db.vehicleOwner.update({where:{id:owner},data:{contactPhone:'13800000000'}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{coverFileId:null}});
  assert.ok((await h.get(admin+'/'+draft.id+'/publish-checks')).vehicles[0].blockers.some((b:{code:string})=>b.code==='PHOTOS'));
  await h.reject(publication,command(),h.maker,'PUBLISH_REQUIREMENTS');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{coverFileId:vehicle.coverFileId}});
  const publishCommand=command();
  const live=await h.post(publication,publishCommand,h.maker);
  assert.deepEqual(await h.post(publication,publishCommand,h.maker),live);
  assert.equal(live.monthlyFeeAmount,4499900);
  const a=await mainCarCustomer(h,'a'),b=await mainCarCustomer(h,'b');
  const pub=await h.get('/public/luxury/maincar-offers/'+draft.id,a);
  assert.equal(pub.canApply,true);assert.equal(pub.depositAmount,6000000);
  assert.equal(pub.coverImageUrl,'/api/public/media/'+vehicle.coverFileId);
  const cover=await fetch(h.base+pub.coverImageUrl);
  assert.equal(cover.status,200);assert.match(cover.headers.get('content-type')??'',/^image\/(?:jpeg|png)$/);
  await cover.arrayBuffer();
  assert.deepEqual(pub.sceneModelCoverImages,{[sceneModel.id]:'/api/public/media/'+scenePhoto.id});
  const sceneCover=await fetch(h.base+pub.sceneModelCoverImages[sceneModel.id]);
  assert.equal(sceneCover.status,200);assert.match(sceneCover.headers.get('content-type')??'',/^image\/(?:jpeg|png)$/);
  await sceneCover.arrayBuffer();
  assert.ok(!JSON.stringify(pub).includes(sceneVehicle.id)&&!JSON.stringify(pub).includes(sceneVehicle.vin!));
  await h.db.vehicle.update({where:{id:sceneVehicle.id},data:{catalogPublished:false}});
  assert.deepEqual((await h.get('/public/luxury/maincar-offers/'+draft.id,a)).sceneModelCoverImages,{[sceneModel.id]:null});
  assert.ok(!JSON.stringify(pub).includes(vehicle.vin!));assert.ok(!JSON.stringify(pub).includes(vehicle.id));
  const input={...command(),offerVersionId:live.id,requestedStartDate:new Date(Date.now()+86400000*10).toISOString().slice(0,10),consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]};
  const ev=h.docs.application;
  await h.reject(requests,{...input,...command(),consents:[{documentId:ev.id,version:ev.version}]},a,'CONSENT_VERSION');
  await h.reject(requests,{...input,...command(),consents:[{documentId:input.consents[0].documentId,version:input.consents[0].version+1}]},a,'CONSENT_VERSION');
  await h.reject(requests,{...input,monthlyFeeAmount:1},a,'VALIDATION');
  await h.reject(requests,{...input,consents:[...input.consents,{documentId:'unknown-document',version:1}]},a,'VALIDATION');
  assert.equal(await h.db.mainCarRequest.count({where:{customerId:a.id}}),0);
  const [first,replay]=await Promise.all([h.post(requests,input,a),h.post(requests,input,a)]);
  assert.deepEqual(first,replay);assert.equal(first.applicationId,null);
  const review=await h.get('/admin/orders/desk/records?lookup='+first.id);
  assert.equal(review.items[0].number,first.id);
  assert.equal(review.items[0].source,'maincar');
  assert.equal(review.items[0].stage,'review');
  await h.reject(requests,{...input,requestedStartDate:'2099-12-01'},a,'IDEMPOTENCY_CONFLICT');
  await h.reject(requests+'/'+first.id,undefined,b,'NOT_FOUND');
  const second=await h.post(requests,{...input,...command()},b);
  const price=await h.db.productVersion.findUniqueOrThrow({where:{id:offer.productVersionId}});
  const pricePath='/admin/products/'+price.productId;
  const family=await h.get(pricePath);
  const successor=await h.post(pricePath+'/versions',{
   ...command(family.revision),businessKind:'LUXURY_MAINCAR',configurationVersion:3,name:'GT 更新定价',months:3,minimumTermMonths:3,
   monthlyFeeAmount:4599900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,
   energyDescription:'能源自付',conditions:'测试',vehicleIds:[],modelDefinitionIds:offer.modelDefinitionIds,
   scarceVehicle:false,items:[{kind:'BASE_SUBSCRIPTION'}],
  });
  await h.post(pricePath+'/publish',{...command(successor.revision),versionId:successor.id});
  const publicOffer='/public/luxury/maincar-offers/'+draft.id;
  // 发布下一版价格不自动停用前版。只有人工停用才会限制新申请。
  assert.equal((await h.get(publicOffer,a)).canApply,true);
  const controls=pricePath+'/versions/'+price.id;
  const paused=await h.post(controls+'/suspend',{...command(price.revision),reason:'测试暂停旧价格'});
  assert.equal((await h.get(publicOffer,a)).canApply,false);
  await h.reject(requests,{...input,...command()},a,'MAINCAR_OFFER_UNAVAILABLE');
  await h.post(controls+'/resume',{...command(paused.revision),reason:'测试恢复旧价格'});
  assert.equal((await h.get(publicOffer,a)).canApply,true);
  const ids=[first.id,second.id];
  for(const id of ids)await h.post(ops+'/'+id+'/review',{...command(),decision:'IN_REVIEW',note:'已核验'});
  const assign={...command(1),vehicleId:vehicle.id,vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id};
  const otherModel=await h.db.modelDefinition.create({data:{brand:'本地测试',name:'不同车型',modelYear:2024}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{modelDefinitionId:otherModel.id}});
  await h.reject(ops+'/'+first.id+'/confirm-first-vehicle',assign,h.maker,'MAINCAR_VEHICLE_MISMATCH');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{year:2018,modelDefinitionId:vehicle.modelDefinitionId}});
  const race=await Promise.all(ids.map(id=>h.raw(ops+'/'+id+'/confirm-first-vehicle',assign)));
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  const winner=race.find(r=>r.status===201)!.data;
  const actual=await h.db.application.findUniqueOrThrow({where:{id:winner.applicationId}});
  for(const alias of [actual.id,winner.id]){
   const assigned=await h.get('/admin/orders/desk/records?line=maincar&keyword='+alias);
   assert.equal(assigned.total,1);
   assert.equal(assigned.items[0].number,winner.id);
   assert.equal(assigned.items[0].applicationId,actual.id);
   assert.equal(assigned.items[0].orderId,null);
  }
  assert.equal(actual.businessKind,'LUXURY_MAINCAR');assert.equal(actual.originAppId,appId);
  assert.deepEqual(actual.consents,input.consents);
  assert.equal((actual.mainCarSnapshot as any).snapshotHash,live.snapshotHash);
  const held=await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:actual.id}});
  assert.equal(held.vehicleId,vehicle.id);assert.equal(held.status,'HELD');assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,held.id);
  assert.equal(await h.db.order.count({where:{applicationId:actual.id}}),0);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls,0);
 }finally{await h.close();for(const [key,value] of Object.entries(env)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
