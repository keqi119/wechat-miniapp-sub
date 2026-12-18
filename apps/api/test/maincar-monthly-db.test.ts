import assert from 'node:assert/strict';
import test from 'node:test';
import {initialSubscriptionBills} from '../src/applications/applications';
import {canonicalHash} from '../src/customers/types';
import {assertMainCarPrice,assertMainCarProduct} from '../src/luxury-maincar/contracts';
import {assertMainCarSnapshot} from '../src/luxury-maincar/policy';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {monthlyBillingPolicy} from '../src/luxury-subscription/monthly-policy';
import {assertProductQuote,snapshotProduct,versionSnapshot} from '../src/products/snapshot';
import {productVersionInclude} from '../src/products/types';
import {appId,mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

import {randomUUID} from 'node:crypto';
import {shanghaiDay} from '../src/usage/rules';
import {sceneInsurance} from './luxury-scenario-fixture';
for(const scarceVehicle of [true,false])test((scarceVehicle?'稀缺':'普通')+'车型首次用车按合格档期免提前量，三档月费、首车锁定和报价保持一致',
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
  await sceneInsurance(h,vehicle.id);
  const previous=await h.db.productVersion.findUniqueOrThrow({where:{id:offer.productVersionId}});
  const productPath='/admin/products/'+previous.productId;
  const family=await h.get(productPath);
  const rates={3:4099900,6:3899900,12:3699900};
  const draft={
   businessKind:'LUXURY_MAINCAR',configurationVersion:3,months:3,minimumTermMonths:3,
   name:'GT 月付测试',monthlyFeeAmount:rates[3],mileagePerMonthKm:1500,excessMileagePriceAmount:1500,
   energyDescription:'能源自付',conditions:'合成主驾测试',vehicleIds:[],modelDefinitionIds:offer.modelDefinitionIds,
   scarceVehicle,items:[{kind:'BASE_SUBSCRIPTION'}],
  };
  const versions=productPath+'/versions';
  for(const termMonthlyFees of [{3:rates[3],6:rates[6]},{...rates,6:rates[3]},{...rates,3:rates[3]+1}]){
   await h.reject(versions,{...command(family.revision),...draft,termMonthlyFees},h.maker,'VALIDATION');
  }
  assert.equal(await h.db.productVersion.count({where:{productId:previous.productId}}),1);
  const termDepositAmounts={3:7500000,6:6300001,12:5800000};
  const created=await h.post(versions,{...command(family.revision),...draft,termMonthlyFees:rates,termDepositAmounts});
  await h.reject(versions+'/'+created.id,{...command(created.revision),...draft,termMonthlyFees:rates},h.maker,'TERM_DEPOSITS_REQUIRED','PATCH');
  await h.reject(versions+'/'+created.id,{...command(created.revision),...draft},h.maker,'TERM_FEES_REQUIRED','PATCH');
  await h.post(productPath+'/publish',{...command(created.revision),versionId:created.id});
  const stored=await h.db.productVersion.findUniqueOrThrow({where:{id:created.id},include:productVersionInclude});
  assert.equal(stored.status,'PUBLISHED');
  assert.deepEqual(stored.termMonthlyFees,rates);assert.deepEqual(stored.termDepositAmounts,termDepositAmounts);
  const product=versionSnapshot(stored);
  assert.deepEqual(product.termMonthlyFees,rates);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:previous.id}})).termMonthlyFees,null);

  const plan=await h.publishGoods(vehicle.id,stored.id);
  const listing=await snapshotProduct(h.db,plan.id);
  assert.deepEqual(listing.termMonthlyFees,rates);
  // Only synthetic V2 rules are needed for price selection. No private templates or signing.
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
  const catalog=await h.get('/public/luxury/maincar-offers/'+live.id,customer);
  assert.equal(catalog.canApply,true);
  assert.equal(catalog.applicationBillingPolicy,monthlyBillingPolicy);
  assert.deepEqual(catalog.termMonthlyFees,rates);
  assert.deepEqual(catalog.termDepositAmounts,termDepositAmounts);
  assert.equal(catalog.availableVehicleIds,undefined);
  assert.equal(catalog.applicationCheck,undefined);
  const adminRows=(await h.get(admin+'?status=PUBLISHED&modelDefinitionId='+encodeURIComponent(offer.modelDefinitionIds[0]))).items;
  const staffRow=adminRows.find((x:any)=>x.id===live.id);
  assert.deepEqual(staffRow.availableVehicleIds,[vehicle.id]);
  const expectedCheck={asOfDate:shanghaiDay(new Date()),noticeVersion:h.docs['luxury-application'].version,
   transactionsEnabled:false,billingPolicy:monthlyBillingPolicy,sourceReady:true};
  assert.deepEqual(staffRow.applicationCheck,expectedCheck);
  const publicRows=await h.get('/public/luxury/maincar-offers?modelDefinitionId='+encodeURIComponent(offer.modelDefinitionIds[0]),customer);
  assert.equal(publicRows.items.find((x:any)=>x.id===live.id).applicationCheck,undefined);
  assert.ok(!JSON.stringify(publicRows).includes('transactionsEnabled'));
  const original=assertMainCarSnapshot((await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}})).snapshot);
  assert.equal(original.snapshotHash,catalog.snapshotHash);
  assert.equal(original.productHash,canonicalHash(product));

  const requests='/customer/luxury/maincar-requests';
  const day=(offset:number)=>shanghaiDay(new Date(Date.now()+offset*86400000));
  const common={offerVersionId:live.id,requestedStartDate:day(1),
   consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]};
  const monthly={...common,billingPolicy:monthlyBillingPolicy,offerSnapshotHash:catalog.snapshotHash};
  await h.reject(requests,{...command(),...common,requestedMonths:1},customer,'MAINCAR_SUBSCRIPTION_TERM_REQUIRED');
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:4},customer,'VALIDATION');
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:12,monthlyFeeAmount:1},customer,'VALIDATION');
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:6,offerSnapshotHash:'0'.repeat(64)},customer,'MAINCAR_SOURCE_CHANGED');
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:3,requestedStartDate:day(-1)},customer,'INVALID_START_DATE');
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:3,firstUse:true},customer,'VALIDATION');
  const firstUse=(when:string,snapshot=catalog.snapshotHash)=>'/public/luxury/maincar-offers/'+live.id+
   '/first-use-availability?requestedStartDate='+when+'&offerSnapshotHash='+snapshot;
  const check=async(offset:number,available:boolean)=>{
   const result=await h.get(firstUse(day(offset)),customer);
   assert.deepEqual(result,{offerVersionId:live.id,offerSnapshotHash:catalog.snapshotHash,requestedStartDate:day(offset),available});
  };
  assert.equal(catalog.firstUseDateCheck,true);
  await check(0,true);
  await check(1,true);
  await h.reject(firstUse(day(-1)),undefined,customer,'INVALID_START_DATE');
  await h.reject(firstUse('2027-02-30'),undefined,customer,'VALIDATION');
  await h.reject(firstUse(day(1),'0'.repeat(64)),undefined,customer,'MAINCAR_SOURCE_CHANGED');
  await h.reject(firstUse(day(1))+'&skipInsurance=true',undefined,customer,'VALIDATION');
  await h.reject(firstUse(day(1)),undefined,h.maker);
  const periodBlock=async(offset=16)=>{
   const entry=await h.db.assetWorkOrder.create({data:{vehicleId:vehicle.id,workOrderNo:'INITIAL-'+randomUUID(),kind:'MAINTENANCE',
    occurredAt:new Date(),scheduledAt:new Date(Date.now()+offset*86400000),title:'合成保养',description:'首月中途保养',costConfirmationRequired:false,
    noCostReason:'本地合成',createdBy:h.maker.id,updatedBy:h.maker.id}});
   return async()=>{await h.db.assetWorkOrder.delete({where:{id:entry.id}});};
  };
  const blocked=await periodBlock();
  await check(0,false);
  await check(1,false);
  const detail=await h.get('/public/luxury/maincar-offers/'+live.id,customer);
  assert.equal(detail.canApply,false);
  assert.equal(detail.firstUseDateCheck,true);
  const staffDay=await h.get(admin+'/'+live.id);
  assert.equal(staffDay.canApply,false);
  assert.deepEqual(staffDay.applicationCheck,expectedCheck,'a blocked day does not imply a disabled product or missing notice');
  // A successful date lookup neither reserves the car nor authorizes a later submission.
  assert.equal(await h.db.vehicleHold.count({where:{vehicleId:vehicle.id,status:'HELD'}}),0);
  await h.reject(requests,{...command(),...monthly,subscriptionMonths:3},customer,'MAINCAR_OFFER_UNAVAILABLE');
  await blocked();
  const todayOnly=await periodBlock(0);
  await check(0,false);
  await check(1,true);
  await todayOnly();
  await check(0,true);
  assert.equal(await h.db.mainCarRequest.count({where:{customerId:customer.id}}),0);

  for(const months of [3,6,12] as const){
   const input={...command(),...monthly,subscriptionMonths:months,requestedStartDate:day(months===3?0:1)};
   const receipt=await h.post(requests,input,customer);
   assert.deepEqual(await h.post(requests,input,customer),receipt);
   const row=await h.db.mainCarRequest.findUniqueOrThrow({where:{id:receipt.id}});
   const frozen=assertMainCarSnapshot(row.offerSnapshot);
   assert.equal(row.requestedStartDate,input.requestedStartDate);
   assert.equal(await h.db.vehicleHold.count({where:{vehicleId:vehicle.id,status:'HELD'}}),0);
   assert.equal(row.requestedMonths,months);
   assert.equal(frozen.months,months);
   assert.equal(frozen.billingPolicy,monthlyBillingPolicy);
   assert.equal(frozen.baseOfferSnapshotHash,catalog.snapshotHash);
   assert.equal(frozen.snapshotHash,receipt.offerSnapshot.snapshotHash);
   assert.equal(frozen.monthlyFeeAmount,rates[months]);
   assert.equal(receipt.offerSnapshot.firstMonthRentFen,rates[months]);
   assert.equal(receipt.offerSnapshot.depositAmount,termDepositAmounts[months]);
   assert.equal(receipt.offerSnapshot.sceneDailyRentFen,210000);
   if(months!==12){
    await h.post(requests+'/'+row.id+'/cancel',{...command(row.revision),reason:'合成测试切换订阅周期'},customer);
    continue;
   }

   await h.reject(requests,{...input,subscriptionMonths:6},customer,'IDEMPOTENCY_CONFLICT');
   const ops='/admin/luxury/maincar-requests/'+row.id;
   const review=await h.post(ops+'/review',{...command(row.revision),decision:'IN_REVIEW',note:'合成核验'});
   const conflict=await periodBlock();
   await h.reject(ops+'/confirm-first-vehicle',{...command(review.revision),vehicleId:vehicle.id,
    vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id},h.maker,'VEHICLE_UNAVAILABLE');
   assert.equal(await h.db.vehicleHold.count({where:{vehicleId:vehicle.id,status:'HELD'}}),0);
   await conflict();
   const assigned=await h.post(ops+'/confirm-first-vehicle',{...command(review.revision),vehicleId:vehicle.id,
    vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id});
   const application=await h.db.application.findUniqueOrThrow({where:{id:assigned.applicationId}});
   assert.equal(application.mainCarRequestedMonths,months);
   assert.deepEqual(application.mainCarSnapshot,frozen);
   assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:application.id}})).status,'HELD');
   const quote=await h.get('/admin/applications/'+application.id+'/final-plan-defaults');
   assert.equal(quote.source.productVersionId,stored.id);
   assert.equal(quote.values.months,months);
   assert.equal(quote.values.monthlyFeeAmount,rates[12]);
   assert.equal(quote.values.depositAmount,termDepositAmounts[12]);
   assertMainCarProduct(frozen,listing);
   assertMainCarPrice(frozen,quote.values);
   assertProductQuote(listing,quote.values,frozen);
   assert.throws(()=>assertProductQuote(listing,{...quote.values,monthlyFeeAmount:rates[3]},frozen));
   assert.throws(()=>assertMainCarPrice(frozen,{...quote.values,depositAmount:2*rates[3]}));
   const bills=initialSubscriptionBills({...quote.values,mainCarSnapshot:frozen,firstDueDate:common.requestedStartDate,contractMode:'ELECTRONIC'});
   assert.equal(bills.length,1);
   assert.equal(bills[0].amount,rates[12]);
   assert.equal(await h.db.order.count({where:{applicationId:application.id}}),0);
  }
  assert.equal(await h.db.mainCarRequest.count({where:{customerId:customer.id}}),3);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
