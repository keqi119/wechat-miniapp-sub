import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../src/customers/types';
import assert from 'node:assert/strict';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {confirmedSceneFixture} from './luxury-scenario-fixture';
import {appId,mainCarCustomer} from './maincar-request-fixture';

test('scene HTTP preserves App/customer scope, conservative stock and separate rollout/read permissions',{skip:process.env.NODE_ENV!=='test'},()=>mainCarJourney(async(h:any,order:any,customer:any,main:any)=>{
 const previous=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  const eligible='/customer/luxury/scene-orders';
  // A second pending order is enough to reproduce the dashboard ordering, without issuing a signing task.
  const originalApp=await h.db.application.findUniqueOrThrow({where:{id:order.applicationId}});
  const secondApp=await h.db.application.create({data:{
   customerId:customer.id,vehicleId:originalApp.vehicleId,subscriptionPlanId:originalApp.subscriptionPlanId,
   status:'FINAL_PLAN_CONFIRMED',businessKind:'LUXURY_MAINCAR',originAppId:appId,mainCarSnapshot:originalApp.mainCarSnapshot,
   profile:originalApp.profile,consents:originalApp.consents,requestHash:originalApp.requestHash,idempotencyKey:randomUUID()
  }});
  const pendingOrder=await h.db.order.create({data:{
   applicationId:secondApp.id,customerId:customer.id,vehicleId:secondApp.vehicleId,confirmedMileageKm:0,
   businessKind:'LUXURY_MAINCAR',originAppId:appId,contractMode:'ELECTRONIC',status:'AWAITING_SIGNATURE',
   finalPlanSnapshot:{...order.finalPlanSnapshot,applicationId:secondApp.id}
  }});
  assert.equal((await h.get('/customer/dashboard',customer)).subscription.id,pendingOrder.id);
  const choices=await h.get(eligible,customer);
  assert.deepEqual(choices.items.map((o:any)=>[o.id,o.customerId,o.revision]),[[order.id,customer.id,order.revision]]);
  const {booking}=await confirmedSceneFixture(h,order,customer,main,{reason:'CUSTOMER_SCENE',disposition:'RESTORE_MAINCAR'});
  const anonymous={id:'public',headers:{'x-miniapp-appid':appId}};
  // mainCarJourney deliberately registers this synthetic legacy AppID.
  const oldApp={id:'old-app',headers:{'x-miniapp-appid':'test-standard'}};
  const detail='/customer/luxury/scenarios/'+booking.id;
  const row=await h.db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
  const catalog='/public/luxury/scene-offers/'+row.sceneOfferVersionId;
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  const published=await h.get(catalog,anonymous);
  assert.deepEqual(published.availableActions,[]);
  assert.ok(published.blockers.some((v:any)=>v.code==='SCENE_STOCK_UNAVAILABLE'));
  for(const key of ['vehicleIds','vin','ownerId','customerId'])assert.equal(key in published,false,key+' must not be public');
  assert.equal((await h.raw(catalog,undefined,oldApp)).status,404);
  assert.equal((await h.raw('/public/luxury/scene-offers',undefined,oldApp)).status,404);

  const bookedOffer=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:row.sceneOfferVersionId}});
  const staleId=randomUUID(),badId=randomUUID();
  const {snapshotHash,...frozen}=bookedOffer.snapshot;
  const stale={...frozen,productHash:'0'.repeat(64),offerId:staleId,offerVersionId:staleId};
  await h.db.mainCarOfferVersion.create({data:{...bookedOffer,id:badId,offerId:badId,snapshot:{...frozen,snapshotHash:'invalid'}}});
  await h.db.mainCarOfferVersion.create({data:{...bookedOffer,id:staleId,offerId:staleId,snapshot:{...stale,snapshotHash:canonicalHash(stale)}}});
  const filter='?modelDefinitionId='+encodeURIComponent(bookedOffer.modelDefinitionIds[0]);
  for(const base of ['/public/luxury/maincar-offers','/public/luxury/scene-offers']){
   const response=await h.get(base+filter,anonymous);
   assert.equal(response.total,2);assert.deepEqual(response.items.map((v:any)=>v.id).sort(),[staleId,bookedOffer.id].sort());
   assert.equal((await h.raw(base+'/'+badId,undefined,anonymous)).status,404);
   const staleItem=await h.get(base+'/'+staleId,anonymous),booked=await h.get(base+'/'+bookedOffer.id,anonymous);
   if(base.endsWith('scene-offers')){
    assert.ok(staleItem.blockers.some((v:any)=>v.code==='SCENE_OFFER_UNAVAILABLE'));
    assert.deepEqual(staleItem.availableActions,[]);assert.deepEqual(booked.availableActions,[]);
    assert.ok(booked.blockers.some((v:any)=>v.code==='SCENE_STOCK_UNAVAILABLE'));
   }else{assert.equal(staleItem.canApply,false);assert.equal(booked.canApply,false);}
  }

  const mine=await h.get(detail,customer);
  assert.equal(mine.id,booking.id);
  assert.equal(mine.confirmedOutboundQuoteId,booking.confirmedOutboundQuoteId);
  assert.equal(mine.customerId,customer.id);
  assert.ok(mine.originalContractId);assert.ok(mine.originalArchiveVersionId);
  assert.equal('vehicleIds' in mine.originalMainCarSnapshot,false);
  assert.equal(mine.originalMainCarSnapshot.monthlyFeeAmount,4499900);
  assert.equal('adminAvailableActions' in mine,false);assert.equal('adminBlockers' in mine,false);
  const other=await mainCarCustomer(h,'场景 HTTP 越权');
  assert.deepEqual((await h.get(eligible,other)).items,[]);
  assert.equal((await h.raw(detail,undefined,other)).status,404);
  const mismatched={...customer,headers:{...customer.headers,'x-miniapp-appid':'test-standard'}};
  assert.ok((await h.raw(detail,undefined,mismatched)).status>=400);
  assert.ok((await h.raw(eligible,undefined,mismatched)).status>=400);
  const attempt={revision:order.revision,idempotencyKey:randomUUID(),orderId:order.id,sceneOfferVersionId:row.sceneOfferVersionId,address:'本地验证地址',startAt:row.startAt.toISOString(),endAt:row.endAt.toISOString()};
  await h.reject('/customer/luxury/scenarios',attempt,other,'NOT_FOUND');
  await h.reject('/customer/luxury/scenarios',attempt,customer,'REVISION_CONFLICT');
  assert.ok((await h.raw('/customer/luxury/scenarios',attempt,mismatched)).status>=400);
  assert.deepEqual((await h.get(eligible,customer)).items,[]);

  // The persistent test database also contains deliberate schema-only malformed
  // records. Scope this journey through the real order filter, never delete them.
  const schedule=await h.get('/admin/luxury/schedule?'+new URLSearchParams({page:'1',pageSize:'100',orderId:order.id}));
  assert.equal(schedule.capacityPolicy,'EXCLUSIVE_UNTIL_RELEASED');
  assert.equal(schedule.total,1);assert.ok(schedule.items.every((r:any)=>r.scenario.orderId===order.id));
  const entry=schedule.items.find((r:any)=>r.scenario.id===booking.id);assert.ok(entry);
  const held=entry.holds.filter((r:any)=>r.status==='HELD');
  assert.deepEqual(held.map((r:any)=>r.role).sort(),['OUTBOUND','RETURN']);
  assert.ok(held.every((r:any)=>r.exclusive&&r.availableToSell===false&&r.expiresAt===null));
  // Exclusive holds remain visible even outside the requested future window.
  const later=new Date(+row.endAt+86400000),last=new Date(+later+86400000);
  const future=await h.get('/admin/luxury/schedule?'+new URLSearchParams({fromAt:later.toISOString(),toAt:last.toISOString(),pageSize:'100',orderId:order.id}));
  assert.ok(future.items.some((r:any)=>r.scenario.id===booking.id));
  assert.equal((await h.raw('/admin/luxury/schedule?fromAt='+encodeURIComponent(later.toISOString()))).status,400);
  for(const who of [h.finance,h.support,h.field])assert.equal((await h.raw('/admin/luxury/schedule',undefined,who)).status,403);
  assert.equal((await h.raw('/admin/luxury/schedule',undefined,customer)).status,401);
  assert.equal((await h.raw('/admin/luxury/fulfillment-cases',undefined,h.finance)).status,200);
  assert.equal((await h.raw('/admin/luxury/scenarios/'+booking.id,undefined,h.finance)).status,403);
  for(const who of [h.finance,h.support,h.field])assert.equal((await h.raw('/admin/luxury/scenarios/'+booking.id+'/replacement-expiry',{revision:row.revision,idempotencyKey:'scope-only'},who)).status,403);

  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='false';
  const off=await h.get(catalog,anonymous);assert.deepEqual(off.availableActions,[]);
  assert.ok(off.blockers.some((r:any)=>r.code==='SCENE_TRANSACTIONS_DISABLED'));
  assert.equal((await h.get(detail,customer)).id,booking.id);
  assert.equal((await h.get('/admin/luxury/scenarios/'+booking.id)).confirmedOutboundQuoteId,booking.confirmedOutboundQuoteId);
  const readiness=await h.get('/admin/luxury/maincar-readiness');
  assert.equal(readiness.scope,'GLOBAL_CONFIGURATION');assert.equal(readiness.orderVerificationRequired,true);
  assert.equal(readiness.existingFulfillmentAffected,false);
  assert.equal(readiness.scenarioTransactions.ready,false);
  assert.ok(readiness.scenarioTransactions.blockers.some((r:any)=>r.code==='SCENE_TRANSACTIONS_DISABLED'));
  assert.equal((await h.raw('/admin/luxury/maincar-readiness',undefined,h.finance)).status,403);
  assert.equal(h.externalCalls,0);
 }finally{if(previous===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=previous;}
}));
