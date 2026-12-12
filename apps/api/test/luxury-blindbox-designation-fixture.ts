import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sweepDesignationOffers} from '../src/luxury-blindbox/designation-offers';
import {readAnnualBlindBoxHolds} from '../src/luxury-scenarios/annual-inventory-blindbox';
import type {LuxuryBlindBoxCustody} from '@prisma/client';
import type {JourneyHarness} from './seven-module-journey-fixtures';
import {alternateMainCar} from './luxury-scenario-fixture';

export async function designationJourney(h:JourneyHarness,used:LuxuryBlindBoxCustody,customer:any,other:any){
 const orderId=used.orderId;
 const first=await h.db.vehicle.findUniqueOrThrow({where:{id:used.vehicleId}});
 const agreement=await h.db.partnerAgreementVehicle.findFirstOrThrow({where:{vehicleId:first.id}});
 const support=await alternateMainCar(h,first,agreement.ownerId);
 const path='/customer/luxury/blind-box/orders/'+orderId+'/designations',admin=path.replace('/customer/','/admin/');
 const update=(catalogPublished:boolean)=>h.db.vehicle.update({where:{id:support.id},data:{catalogPublished,
  plateNumber:'合成'+h.prefix.slice(-4)+'9',conditionDisclosure:'合成车况查验记录',coverFileId:first.coverFileId,mediaFileIds:first.mediaFileIds}});
 const mine='/customer/luxury/blind-box/designation-orders';
 assert.deepEqual((await h.get(mine,other)).items,[]);
 const entry=(await h.get(mine,customer)).items.find((v:any)=>v.orderId===orderId);
 assert.ok(entry?.model);assert.deepEqual(Object.keys(entry).sort(),['model','orderId']);
 const before=await h.db.bill.count({where:{orderId}});
 await h.reject(path,undefined,other,'NOT_FOUND');
 await h.reject(admin,undefined,h.finance,'FORBIDDEN');
 const state=await h.get(path,customer);
 assert.equal(state.current?.custodyId,used.id,JSON.stringify(state));
 const startsAt=new Date(+used.deliveredAt+24*3600000).toISOString();
 const options=path+'/options?custodyId='+used.id+'&days=3&startsAt='+encodeURIComponent(startsAt);
 await h.reject(options,undefined,other,'NOT_FOUND');
 await h.reject(options.replace('days=3','days=2'),undefined,customer,'VALIDATION');
 await update(true);
 const avail=await h.get(options,customer);
 assert.equal(avail.items.length,1,JSON.stringify(avail));
 assert.equal(avail.subtotalFen,379700);assert.equal(avail.items[0].returnKind,'ORIGINAL_MODEL');
 assert.doesNotMatch(JSON.stringify(avail),/vehicleId|vin|lessor|assignment|agreementVersion|ownerId|customerId|support|packageHash/);
 const input={custodyId:used.id,modelId:avail.items[0].modelId,availabilityHash:avail.items[0].availabilityHash,startsAt,days:3,
  outboundLocation:'合成换出点',returnLocation:'合成返程点',idempotencyKey:randomUUID()};
 await h.reject(path,input,other,'NOT_FOUND');
 await h.reject(path,{...input,subtotalFen:0},customer,'VALIDATION');
 await update(false);
 assert.equal((await h.get(options,customer)).items.length,0);
 await h.reject(path,input,customer,'BLIND_BOX_DESIGNATED_STOCK_CHANGED');
 await update(true);
 const firstRequest=await h.post(path,input,customer);
 assert.equal(firstRequest.status,'REQUESTED');assert.equal(firstRequest.locked,false);assert.equal(firstRequest.canPay,false);
 assert.deepEqual(await h.post(path,input,customer),firstRequest);
 await h.reject(path,{...input,returnLocation:'不同地点'},customer,'IDEMPOTENCY_MISMATCH');
 await h.reject(path,{...input,idempotencyKey:randomUUID()},customer,'BLIND_BOX_DESIGNATION_BLOCKED');
 assert.equal((await h.get(admin)).items[0].id,firstRequest.id);
 const cancel=path+'/'+firstRequest.id+'/cancel';
 await h.reject(cancel,{revision:0},other,'NOT_FOUND');
 await h.reject(cancel,{revision:1},customer,'BLIND_BOX_DESIGNATION_CHANGED');
 const evidence=await h.proof(h.maker,'evidence',true);
 const params={availabilityHash:input.availabilityHash,region:'OUTSIDE_OUTER_RING',distanceMeters:12600,distanceEvidenceId:evidence.id};
 const previewPath=admin.replace('/designations','/custodies/'+used.id+'/designated-preview?')+
  new URLSearchParams({...params,distanceMeters:String(params.distanceMeters),modelId:input.modelId,startsAt,days:'3'});
 const preview=await h.get(previewPath);
 const publish=admin+'/'+firstRequest.id+'/offer';
 const releaseUrl=(id:string)=>admin+'/'+firstRequest.id+'/offers/'+id+'/release';
 const expiresAt=new Date(Date.now()+120000).toISOString();
 const body={revision:0,...params,previewHash:preview.sourceHash,expiresAt,idempotencyKey:randomUUID()};
 const old=process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED;
 try{
  process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED='false';
  const disabled=await h.raw(publish,body,h.maker);
  assert.equal(disabled.status,503);assert.equal(disabled.data.error.code,'BLIND_BOX_OFFER_EXPIRY_DISABLED');
  process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED='true';
  await h.reject(publish,body,h.finance,'FORBIDDEN');
  await h.reject(publish,{...body,expiresAt:new Date(+new Date(startsAt)+1000)},h.maker,'BLIND_BOX_OFFER_WINDOW');
  await h.reject(publish,{...body,distanceMeters:12},h.maker,'BLIND_BOX_OFFER_CHANGED');
  await h.reject(publish,{...body,distanceEvidenceId:(await h.proof(h.reviewer)).id},h.maker,'SCENE_DISTANCE_EVIDENCE');
  const locked=await h.post(publish,body);
  assert.equal(locked.canPay,false);assert.equal(locked.locked,true);
  assert.equal(locked.offer.totalFen,389150);assert.equal(locked.offer.status,'HELD');
  assert.equal(locked.offer.expiresAt,expiresAt);assert.equal(locked.offer.returnKind,'ORIGINAL_MODEL');
  assert.deepEqual((await h.get(path,customer)).items[0],locked);
  assert.deepEqual(await h.post(publish,body),locked);
  await h.reject(publish,{...body,distanceMeters:42},h.maker,'IDEMPOTENCY_MISMATCH');
  await h.reject(publish,{...body,idempotencyKey:randomUUID()},h.maker,'BLIND_BOX_OFFER_HELD');
  const vehicles=async()=>h.db.vehicleHold.findMany({where:{orderId,kind:'LUXURY_BLIND_BOX_DESIGNATION',status:'HELD'}});
  const held=await vehicles();
  assert.deepEqual(held.map(h=>h.capacityRole).sort(),['OUTBOUND','RETURN']);
  for(const hld of held){
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:hld.vehicleId}})).holdId,hld.id);
   for(const id of [hld.id,hld.vehicleId])assert.ok(!JSON.stringify(locked).includes(id));
  }
  const inventory=await h.db.serial(tx=>readAnnualBlindBoxHolds(tx,new Date(startsAt),new Date()));
  for(const leg of held){
   const details=inventory.get(leg.id)?.details;
   assert.equal(details?.stage,'DESIGNATION_'+leg.capacityRole);
   assert.equal(details?.expiresAt,expiresAt);
   assert.equal(details?.startsAt,leg.capacityRole==='OUTBOUND'?locked.startsAt:locked.endsAt);
  }
  await h.reject(previewPath,undefined,h.maker,'BLIND_BOX_DESIGNATED_STOCK_CHANGED');
  const url=releaseUrl(locked.offer.id),release={revision:0,sourceHash:locked.offer.sourceHash,reason:'合成调整'};
  await h.reject(url,release,h.finance,'FORBIDDEN');
  await h.reject(url,{...release,revision:1},h.maker,'BLIND_BOX_OFFER_CHANGED');
  const unlocked=await h.post(url,release);
  assert.equal(unlocked.locked,false);assert.equal(unlocked.offer.status,'RELEASED');
  assert.deepEqual(await h.post(url,release),unlocked);
  assert.deepEqual(await h.post(publish,body),unlocked);
  assert.deepEqual(await vehicles(),[]);
  const again=await h.post(publish,{...body,idempotencyKey:randomUUID()});
  assert.notEqual(again.offer.id,locked.offer.id);
  const sweep=await sweepDesignationOffers(h.db,undefined,new Date(expiresAt));
  assert.ok(sweep.expiredIds.includes(again.offer.id));assert.deepEqual(sweep.failedIds,[]);
  assert.deepEqual(await vehicles(),[]);
  assert.equal((await h.get(path,customer)).items[0].offer.status,'EXPIRED');
  const final=await h.post(publish,{...body,idempotencyKey:randomUUID()});
  assert.ok(final.locked);assert.equal((await vehicles()).length,2);
  assert.equal((await h.post(url,release)).offer.id,locked.offer.id);
  assert.equal((await h.get(path,customer)).items[0].offer.id,final.offer.id);
 }finally{
  if(old===undefined)delete process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED;
  else process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED=old;
 }
 const cancelled=await h.post(cancel,{revision:0},customer);
 assert.equal(cancelled.offer.status,'RELEASED');
 assert.equal(await h.db.vehicleHold.count({where:{orderId,status:'HELD',kind:'LUXURY_BLIND_BOX_DESIGNATION'}}),0);
 assert.equal(cancelled.status,'CANCELLED');assert.deepEqual(await h.post(cancel,{revision:0},customer),cancelled);
 assert.deepEqual(await h.post(path,input,customer),cancelled);
 const second=await h.post(path,{...input,idempotencyKey:randomUUID()},customer);
 const decline=admin+'/'+second.id+'/decline',reason={revision:0,reason:'合成车辆安排调整'};
 await h.reject(decline,reason,h.finance,'FORBIDDEN');
 await h.reject(decline,{...reason,reason:''},h.maker,'VALIDATION');
 const declined=await h.post(decline,reason);
 assert.equal(declined.status,'DECLINED');assert.deepEqual(await h.post(decline,reason),declined);
 assert.equal((await h.get(path,customer)).items.find((v:any)=>v.id===second.id).reason,reason.reason);
 await h.reject(path+'/'+second.id+'/cancel',{revision:0},customer,'BLIND_BOX_DESIGNATION_CHANGED');
 const pending=await h.post(path,{...input,idempotencyKey:randomUUID()},customer);
 assert.equal(await h.db.bill.count({where:{orderId}}),before);
 const after=await update(false);
 assert.equal(after.holdId,null);assert.equal(after.reservedOrderId,null);
 assert.equal((await h.db.order.findUniqueOrThrow({where:{id:orderId}})).currentAssignmentId,used.assignmentId);
 return pending.id;
}
