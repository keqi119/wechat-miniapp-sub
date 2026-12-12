import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {luxuryAppId} from '../src/business-scope/policy';
import {canonicalHash} from '../src/customers/types';
import {legalContentHash} from '../src/operations/legal-template';
import {designatedPricingRule} from '../src/luxury-blindbox/designated-price';
import {blindBoxDocumentTypes,parseBlindBoxPackageSnapshot} from '../src/luxury-blindbox/package-policy';
import {bindBlindBoxReservationOrder,blindBoxReservationOrderSource,createBlindBoxReservation,promoteBlindBoxReservation} from '../src/luxury-blindbox/reservations';
import {expireBlindBoxCapacity,sweepExpiredBlindBoxCapacity} from '../src/luxury-blindbox/reservations-service';
import {blindBoxReservationStore} from '../src/luxury-blindbox/reservations-store';
import {readSceneOccupancy} from '../src/luxury-scenarios/inventory';
import {mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('only one customer can hold the same fallback car and released capacity is immediately reusable',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
  const h=new JourneyHarness();
  const intake=process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED;
  let packageId:string|undefined;
  try{
   await h.start();
   const [one,two]=await Promise.all([h.customer('blind-reservation-one'),h.customer('blind-reservation-two')]);
   for(const customer of [one,two]){
    await h.db.wechatIdentity.create({data:{customerId:customer.id,appId:luxuryAppId,openId:'reserve-'+randomUUID()}});
   }
   const {vehicle,plan}=await mainCarSources(h);
   const day=86_400_000;
   const now=new Date(),expiresAt=new Date(+now+day),startsAt=new Date(+now+2*day);
   const modelId=vehicle.modelDefinitionId!;
   const work=await h.db.assetWorkOrder.create({data:{
    vehicleId:vehicle.id,workOrderNo:'SYN-'+randomUUID(),kind:'MAINTENANCE',scheduledAt:new Date(+now+3*day),occurredAt:now,
    title:'合成档期维护',description:'本地预留回归',costConfirmationRequired:false,noCostReason:'测试',createdBy:h.maker.id,updatedBy:h.maker.id,
   }});
   const documents=Object.fromEntries(await Promise.all(Object.entries(blindBoxDocumentTypes).map(async([role,type])=>{
    const highest=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
    const doc=await h.db.legalDocument.create({data:{
     type,version:(highest._max.version??0)+1,title:'合成档期预留文书',content:'本地隔离测试材料。',
     status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now,
    }});
    return [role,{id:doc.id,type,version:doc.version,contentHash:legalContentHash(doc)}];
   })));
   const highest=await h.db.luxuryBlindBoxPackageVersion.aggregate({where:{packageKey:'PERFORMANCE'},_max:{version:true}});
   const version=(highest._max.version??0)+1;
   const source={
    packageKey:'PERFORMANCE',version,name:'合成性能超跑',monthlyFen:3523400,depositFen:7046800,minimumRentFen:10570200,
    validityMonths:12,minimumMonths:3,minimumSegmentMonths:1,kilometersPerMonth:1500,excessMileageFen:1500,
    ruleVersionId:'BLIND_BOX_V1_9',designatedPricingRule,
    scope:[{key:'GT',label:'合成 GT',years:[{modelId,year:2024}]}],
    poolMappings:[{reference:1,modelId,sourceYear:2024,year:2024,groupKey:'GT',brand:'合成',label:'GT',scarce:false}],
    designatedScope:[],documents,
   };
   const snapshot=parseBlindBoxPackageSnapshot({...source,snapshotHash:canonicalHash(source)});
   const published=await h.db.luxuryBlindBoxPackageVersion.create({data:{
    packageKey:'PERFORMANCE',version,status:'PUBLISHED',configuration:{},snapshot,snapshotHash:snapshot.snapshotHash,
    publishedAt:now,publishedBy:h.reviewer.id,createdBy:h.maker.id,
   }});
   packageId=published.id;
   const input={poolVersionId:published.id,packageHash:snapshot.snapshotHash,vehicleId:vehicle.id,startsAt,expiresAt,segmentMonths:1,idempotencyKey:randomUUID()};
   const path='/admin/luxury/blind-box/reservations';
   const request={...input,customerId:one.id,startsAt:startsAt.toISOString(),expiresAt:expiresAt.toISOString()};
   delete process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED;
   const disabled=await h.raw(path,request);
   assert.equal(disabled.status,503);
   assert.equal(disabled.data.error?.code,'BLIND_BOX_RESERVATIONS_DISABLED');
   process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED='true';
   await h.reject(path,request,h.finance,'FORBIDDEN');
   await h.reject(path,request,h.maker,'BLIND_BOX_NO_STOCK');
   const reserve=(customerId:string,at=now,request=input)=>h.db.serial(tx=>createBlindBoxReservation(blindBoxReservationStore(tx),{appId:luxuryAppId,customerId},request,at));
   const unavailable=(error:unknown)=>(error as {getResponse?:()=>{error?:{code:string}}}).getResponse?.().error?.code==='BLIND_BOX_NO_STOCK';
   await assert.rejects(reserve(one.id),unavailable);
   await h.post('/admin/asset-work-orders/'+work.id+'/cancel',{...command(work.revision),reason:'结束合成预约测试占用'});
   const results=await Promise.allSettled([reserve(one.id),reserve(two.id)]);
   const wins=results.filter(result=>result.status==='fulfilled');
   const losses=results.filter(result=>result.status==='rejected');
   assert.equal(wins.length,1);
   assert.equal(losses.length,1);
   assert.ok(unavailable(losses[0].reason));
   const saved=wins[0].value;
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,saved.holdId);
   assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{id:saved.holdId}})).blindBoxReservationId,saved.id);
   assert.ok((await h.db.serial(tx=>readSceneOccupancy(tx,[vehicle.id],startsAt,saved.endsAt))).some(interval=>interval.holdId===saved.holdId));
   const inventoryYear=new Date(+startsAt+8*3600000).getUTCFullYear();
   const occupied=(await h.get('/admin/luxury/inventory?year='+inventoryYear)).vehicles.find((row:{vehicleId:string})=>row.vehicleId===vehicle.id);
   assert.equal(occupied?.blindBoxHold?.stage,'RESERVATION_HELD');
   assert.equal(occupied?.blindBoxHold?.startsAt,startsAt.toISOString());
   assert.equal(occupied?.blindBoxHold?.endsAt,saved.endsAt.toISOString());
   assert.ok(occupied?.intervals.some((interval:{status:string})=>interval.status==='HELD'));
   assert.equal((await reserve(saved.customerId)).id,saved.id);
   const replay={...request,customerId:saved.customerId};
   assert.equal((await h.post(path,replay)).id,saved.id);
   assert.equal((await h.get(path+'/'+saved.id)).holdId,saved.holdId);
   await h.reject(path+'/'+saved.id,undefined,h.finance,'FORBIDDEN');
   assert.equal(await h.db.luxuryBlindBoxReservation.count({where:{vehicleId:vehicle.id,status:'HELD'}}),1);
   const sweep=await sweepExpiredBlindBoxCapacity(h.db,undefined,expiresAt);
   assert.deepEqual(sweep.failedIds,[]);
   assert.ok(sweep.expiredIds.includes(saved.id));
   const expired=await expireBlindBoxCapacity(h.db,saved.id,expiresAt);
   assert.equal(expired?.status,'EXPIRED');
   assert.deepEqual(await expireBlindBoxCapacity(h.db,saved.id,expiresAt),expired);
   assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{id:saved.holdId}})).status,'RELEASED');
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,null);
   const released=(await h.get('/admin/luxury/inventory?year='+inventoryYear)).vehicles.find((row:{vehicleId:string})=>row.vehicleId===vehicle.id);
   assert.equal(released?.blindBoxHold,undefined);
   const nextCutoff=new Date(+expiresAt+day/2);
   const other=await reserve(saved.customerId===one.id?two.id:one.id,expiresAt,{...input,expiresAt:nextCutoff});
   assert.notEqual(other.holdId,saved.holdId);
   assert.equal(await h.db.order.count({where:{vehicleId:vehicle.id}}),0);
   // An isolated Order fixture with mutable signed/paid labels is still missing signed archive and channel receipts.
   const application=await h.db.application.create({data:{
    customerId:other.customerId,originAppId:luxuryAppId,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{synthetic:true},consents:[],
    idempotencyKey:randomUUID(),requestHash:canonicalHash({reservationId:other.id}),
   }});
   const agreement=other.supplySnapshot;
   const order=await h.db.order.create({data:{
    applicationId:application.id,customerId:other.customerId,vehicleId:vehicle.id,businessKind:'LUXURY_BLIND_BOX',originAppId:luxuryAppId,
    confirmedMileageKm:vehicle.mileageKm,contractMode:'ELECTRONIC',finalPlanSnapshot:{
     blindBoxReservation:blindBoxReservationOrderSource(other),monthlyFeeAmount:snapshot.monthlyFen,depositAmount:snapshot.depositFen,
     lessorSnapshot:{ownerId:agreement.lessorId,vehicleId:vehicle.id,agreementVersionId:agreement.agreementVersionId,agreementHash:agreement.agreementHash},
    },
   }});
   const bound=await h.db.serial(tx=>bindBlindBoxReservationOrder(blindBoxReservationStore(tx),other,other.id,order.id,other.revision,expiresAt));
   assert.equal(bound.orderId,order.id);
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,other.holdId);
   await h.db.order.update({where:{id:order.id},data:{status:'AWAITING_HANDOVER'}});
   await h.db.contract.create({data:{
    orderId:order.id,customerId:other.customerId,status:'SIGNED',executionMode:'ELECTRONIC',kind:'SUBSCRIPTION',
    documentId:snapshot.documents.subscription.id,templateVersion:snapshot.documents.subscription.version,documentHash:'a'.repeat(64),
   }});
   await h.db.bill.createMany({data:[['DEPOSIT',0,snapshot.depositFen],['SUBSCRIPTION',1,snapshot.monthlyFen]].map(([type,sequence,amount])=>({
    orderId:order.id,customerId:other.customerId,type:String(type),sequence:Number(sequence),amount:Number(amount),paidAmount:Number(amount),
    dueDate:now,status:'PAID',
   }))});
   await assert.rejects(h.db.serial(tx=>promoteBlindBoxReservation(blindBoxReservationStore(tx),other,other.id,order.id,expiresAt)),
    error=>(error as {getResponse?:()=>{error?:{code:string}}}).getResponse?.().error?.code==='BLIND_BOX_PROMOTION_REQUIRED');
   assert.equal(await h.db.luxuryBlindBoxAllocation.count({where:{orderId:order.id}}),0);
   const boundExpired=await expireBlindBoxCapacity(h.db,other.id,nextCutoff);
   assert.equal(boundExpired?.status,'EXPIRED');
   assert.equal(boundExpired?.orderId,order.id);
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,null);
   assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
  }finally{
   try{
    if(packageId)await h.db.luxuryBlindBoxPackageVersion.update({where:{id:packageId},data:{status:'RETIRED',retiredAt:new Date()}});
   }finally{
    if(intake===undefined)delete process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED;
    else process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED=intake;
    await h.close();
   }
  }
 });
