import assert from 'node:assert/strict';
import test from 'node:test';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {appId,mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('自动匹配只绑定已授权合格实车，首次联合发布按确认范围生效，既有停供与定价开关不变',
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
  const rates={3:3599900,6:3399900,12:3199900};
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

  const publicPath='/public/luxury/maincar-offers/',releases='/admin/luxury/maincar-releases/';
  const nextRates={3:3550000,6:3300000,12:3100000};
  const append=async()=>h.post(versions,{...command((await h.get(productPath)).revision),...draft,monthlyFeeAmount:nextRates[3],termMonthlyFees:nextRates,termDepositAmounts});
  const next=await append(),url=releases+next.id;
  const modelStock=url+'?stockMode=MODEL';
  const plan=()=>h.get(modelStock);
  const {sceneInsurance,alternateMainCar}=await import('./luxury-scenario-fixture');
  const {ownerId}=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}});
  const add=async()=>{
   const car=await alternateMainCar(h,vehicle,ownerId);
   const file=await h.proof(h.maker,'vehicle',true);
   await h.db.vehicle.update({where:{id:car.id},data:{coverFileId:file.id,mediaFileIds:[file.id]}});
   return car.id;
  };
  await sceneInsurance(h,vehicle.id);
  const others=await Promise.all([add(),add(),add(),add()]);
  const [excluded,off,stopped]=[await add(),await add(),await add()];
  await h.db.vehicle.update({where:{id:off},data:{catalogPublished:false}});
  await h.publishGoods(stopped,stored.id);
  await h.db.vehicleListing.updateMany({where:{vehicleId:stopped,productVersionId:stored.id},data:{visible:false}});
  const path='/admin/luxury/inventory/vehicles/'+excluded+'/supply';
  const supply=await h.get(path);
  await h.post(path,{...command(supply.revision),vehicleRevision:supply.vehicleRevision,excluded:true,reason:'暂留本车'});
  const before=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}});
  const original=await h.get(url);
  assert.deepEqual(original.vehicles.map((v:any)=>v.id),[vehicle.id]);
  const first=await plan();
  assert.equal(first.stockMode,'MODEL');
  const selected=[vehicle.id,...others].sort();
  assert.deepEqual(first.vehicles.map((v:any)=>v.id),selected,JSON.stringify(first.vehicles.map((v:any)=>v.blockers)));
  assert.equal(first.canPublish,true,JSON.stringify(first.blockers));
  assert.equal(first.vehicles.every((v:any)=>v.action==='CREATE'),true);
  assert.deepEqual(first.skipped.map((v:any)=>v.id).sort(),[off,excluded,stopped].sort());
  assert.deepEqual(first.skipped.flatMap((v:any)=>v.blockers.map((b:any)=>b.code)).sort(),['EXCLUDED','PLAN_STOPPED','SHARED_OFF']);
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id}}),0);
  const request=(preview:any)=>({...command(preview.revision),stockMode:'MODEL',planHash:preview.planHash});
  await h.reject(url,request(original),h.maker,'REVISION_CONFLICT');
  await h.db.vehicle.update({where:{id:others[0]},data:{catalogPublished:false}});
  await h.reject(url,request(first),h.maker,'REVISION_CONFLICT');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id}}),0);
  await h.db.vehicle.update({where:{id:others[0]},data:{catalogPublished:true}});
  const body=request(await plan());
  const result=await h.post(url,body);
  assert.deepEqual(await h.post(url,body),result);
  assert.equal(result.stockCount,5);
  const row=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:result.id}});
  assert.deepEqual([...row.vehicleIds].sort(),selected);
  assert.equal((row.snapshot as any).stockMode,'MODEL');
  assert.equal((row.policyDraft as any).stockMode,'MODEL');
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}}),before);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:stored.id}})).status,'PUBLISHED');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id,status:'PUBLISHED'}}),5);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:off}})).catalogPublished,false);
  assert.equal((await h.get(path)).excluded,true);
  const old=await h.db.vehicleListing.findFirstOrThrow({where:{vehicleId:stopped,productVersionId:stored.id}});
  assert.equal(old.visible,false);
  const customer=await mainCarCustomer(h,'主驾测试');
  const list=await h.get(publicPath.slice(0,-1),customer);
  assert.equal(list.items.filter((item:any)=>item.id===result.id).length,1);
  assert.equal(list.items.some((item:any)=>item.id===live.id),false);
  assert.doesNotMatch(JSON.stringify(list),/vehicleIds|ownerId|plateNumber|stockMode/);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
