import assert from 'node:assert/strict';
import test from 'node:test';
import type {HttpException} from '@nestjs/common';
import {canonicalHash} from '../src/customers/types';
import {designatedPricingRule} from '../src/luxury-blindbox/designated-price';
import {blindBoxDocumentTypes,type BlindBoxPackageSnapshot} from '../src/luxury-blindbox/package-policy';
import {
 bindBlindBoxReservationOrder,cancelBlindBoxReservation,createBlindBoxReservation,expireBlindBoxReservation,promoteBlindBoxReservation,
 type BlindBoxReservation,type BlindBoxReservationStore,
} from '../src/luxury-blindbox/reservations';

const owner={customerId:'customer-1',appId:'luxury-app'};
const now=new Date('2026-12-09T00:00:00Z');
const expiresAt=new Date('2026-12-11T00:00:00Z');
const startsAt=new Date('2027-01-31T02:00:00Z');
const endsAt=new Date('2027-02-28T02:00:00Z');
const scope=[{key:'urus',label:'Urus',years:[{modelId:'urus-2022',year:2022}]}];
const documents={
 subscription:{id:'subscription-1',type:blindBoxDocumentTypes.subscription,version:1,contentHash:'b'.repeat(64)},
 allocation:{id:'allocation-1',type:blindBoxDocumentTypes.allocation,version:1,contentHash:'a'.repeat(64)},
 crossLessor:{id:'cross-1',type:blindBoxDocumentTypes.crossLessor,version:1,contentHash:'c'.repeat(64)},
 designated:{id:'designated-1',type:blindBoxDocumentTypes.designated,version:1,contentHash:'d'.repeat(64)},
 return:{id:'return-1',type:blindBoxDocumentTypes.return,version:1,contentHash:'e'.repeat(64)},
};
const payload={
 packageKey:'PERFORMANCE' as const,version:1,name:'性能超跑',monthlyFen:3523400,depositFen:7046800,minimumRentFen:10570200,
 validityMonths:12 as const,minimumMonths:3 as const,minimumSegmentMonths:1 as const,kilometersPerMonth:1500,excessMileageFen:1500 as const,
 ruleVersionId:'BLIND_BOX_V1_9' as const,designatedPricingRule,scope,
 poolMappings:[{reference:1,modelId:'urus-2022',sourceYear:2022,year:2022,groupKey:'urus',brand:'Lamborghini',label:'Urus',scarce:false}],
 designatedScope:[],documents,
};
const snapshot:BlindBoxPackageSnapshot={...payload,snapshotHash:canonicalHash(payload)};
const input={poolVersionId:'published-package-1',packageHash:snapshot.snapshotHash,vehicleId:'urus-1',segmentMonths:1,startsAt,expiresAt,idempotencyKey:'reserve-1'};
const supply={id:'urus-1',modelId:'urus-2022',agreementVersionId:'coop-1',agreementHash:'a'.repeat(64),lessorId:'owner-1',lessorName:'出租方'};
const proof={contractId:'contract-1',paidBillIds:['deposit-1','rent-1'],paymentIds:['pay-deposit','pay-rent'],signedFileId:'signed-1',archiveVersionId:'archive-1'};

function errorCode(wanted:string){
 return(error:unknown)=>(<HttpException>error).getResponse&&((<HttpException>error).getResponse() as {error?:{code:string}}).error?.code===wanted;
}

function fixture(){
 let row:BlindBoxReservation|null=null,retired=false,available=true,unsettled=false,paid=false,validOrder=true;
 const store:BlindBoxReservationStore={
  async lockOrder(){},
  async findRequest(customer,key){return row?.customerId===customer.customerId&&row.appId===customer.appId&&row.idempotencyKey===key?row:null;},
  async readReservation(id){return row?.id===id?row:null;},
  async lockReservation(id,caller){return row?.id===id&&(!caller||(row.customerId===caller.customerId&&row.appId===caller.appId))?row:null;},
  async readPublishedPackage(){assert.equal(retired,false);return snapshot;},
  async lockEligibleStock(){return available?supply:null;},
  async createReservation(reservation){row={...reservation,id:'reservation-1',holdId:'temporary-1',status:'HELD',revision:0,orderId:null,allocationId:null};return row;},
  async requireHeldStock(reservation){assert.equal(reservation.holdId,'temporary-1');},
  async verifyOrderSource(){return validOrder;},
  async bindOrder(reservation,orderId){assert.equal(reservation.status,'HELD');row={...reservation,orderId,revision:reservation.revision+1};return row;},
  async hasUnresolvedOrderFunds(){return unsettled;},
  async verifyPromotionProof(){return paid?proof:null;},
  async release(reservation,terminal){row={...reservation,status:terminal,revision:reservation.revision+1};return row;},
  async promote(reservation){row={...reservation,status:'PROMOTED',allocationId:'allocation-1',revision:reservation.revision+1};return row;},
 };
 return {
  store,retire(){retired=true;},makeUnavailable(){available=false;},recordFunds(){unsettled=true;},verifyFunds(){paid=true;},
  changeOrder(){validOrder=false;},
  reserve:()=>createBlindBoxReservation(store,owner,input,now),
  async bind(){await createBlindBoxReservation(store,owner,input,now);return bindBlindBoxReservationOrder(store,owner,'reservation-1','order-1',0,now);},
 };
}

test('reservation freezes the published package and a full clamped Shanghai service month',async()=>{
 const {reserve}=fixture();
 const reservation=await reserve();
 assert.deepEqual(reservation.packageSnapshot,snapshot);
 assert.equal(reservation.endsAt.toISOString(),'2027-02-28T02:00:00.000Z');
 assert.equal(reservation.status,'HELD');
 assert.equal(reservation.holdId,'temporary-1');
 assert.equal(reservation.supplySnapshot.agreementVersionId,'coop-1');
 assert.equal(reservation.orderId,null);
});

test('idempotent create returns the original reservation after package retirement',async()=>{
 const f=fixture();
 const original=await f.reserve();
 f.retire();
 assert.deepEqual(await createBlindBoxReservation(f.store,owner,input,expiresAt),original);
 await assert.rejects(createBlindBoxReservation(f.store,owner,{...input,segmentMonths:2},now),errorCode('IDEMPOTENCY_CONFLICT'));
});

test('cannot reserve a changed package or unavailable full-window stock',async()=>{
 const f=fixture();
 await assert.rejects(createBlindBoxReservation(f.store,owner,{...input,packageHash:'b'.repeat(64)},now),errorCode('BLIND_BOX_PACKAGE_CHANGED'));
 f.makeUnavailable();
 await assert.rejects(f.reserve(),errorCode('BLIND_BOX_NO_STOCK'));
});

test('reservation rejects order attachment outside its authenticated app or revision',async()=>{
 const f=fixture();
 await f.reserve();
 await assert.rejects(bindBlindBoxReservationOrder(f.store,{...owner,appId:'other-app'},'reservation-1','order-1',0,now),errorCode('NOT_FOUND'));
 await assert.rejects(bindBlindBoxReservationOrder(f.store,owner,'reservation-1','order-1',1,now),errorCode('REVISION_CONFLICT'));
 f.changeOrder();
 await assert.rejects(bindBlindBoxReservationOrder(f.store,owner,'reservation-1','order-1',0,now),errorCode('BLIND_BOX_ORDER_SOURCE'));
});

test('unpaid pre-contract capacity releases at its exact cutoff once',async()=>{
 const f=fixture();
 const held=await f.reserve();
 assert.deepEqual(await expireBlindBoxReservation(f.store,held.id,new Date(+expiresAt-1)),held);
 const expired=await expireBlindBoxReservation(f.store,held.id,expiresAt);
 assert.equal(expired?.status,'EXPIRED');
 assert.equal(expired?.revision,1);
 assert.deepEqual(await expireBlindBoxReservation(f.store,held.id,expiresAt),expired);
 await assert.rejects(bindBlindBoxReservationOrder(f.store,owner,held.id,'order-1',1,expiresAt),errorCode('BLIND_BOX_RESERVATION_CLOSED'));
});

test('expiry preserves capacity while a provider payment remains unresolved',async()=>{
 const f=fixture();
 const held=await f.bind();
 f.recordFunds();
 assert.deepEqual(await expireBlindBoxReservation(f.store,held.id,expiresAt),held);
});

test('promotion requires independently resolved order, signed archive and retained cash proof',async()=>{
 const f=fixture();
 const held=await f.bind();
 await assert.rejects(promoteBlindBoxReservation(f.store,owner,held.id,'order-1',now),errorCode('BLIND_BOX_PROMOTION_REQUIRED'));
 f.verifyFunds();
 const ready=await promoteBlindBoxReservation(f.store,owner,held.id,'order-1',now);
 assert.equal(ready.allocationId,'allocation-1');
 assert.equal(ready.status,'PROMOTED');
 assert.deepEqual(await expireBlindBoxReservation(f.store,held.id,expiresAt),ready);
 assert.deepEqual(await promoteBlindBoxReservation(f.store,owner,held.id,'order-1',expiresAt),ready);
 await assert.rejects(promoteBlindBoxReservation(f.store,owner,held.id,'other-order',now),errorCode('BLIND_BOX_ORDER_SOURCE'));
});

test('a receipt after capacity was released cannot resurrect an expired reservation',async()=>{
 const f=fixture();
 const held=await f.bind();
 assert.equal((await expireBlindBoxReservation(f.store,held.id,expiresAt))?.status,'EXPIRED');
 f.verifyFunds();
 await assert.rejects(promoteBlindBoxReservation(f.store,owner,held.id,'order-1',expiresAt),errorCode('BLIND_BOX_RESERVATION_CLOSED'));
});

test('only the owner can cancel a pre-order reservation, and replay returns the same result',async()=>{
 const f=fixture();
 const held=await f.reserve();
 await assert.rejects(cancelBlindBoxReservation(f.store,{...owner,customerId:'other'},held.id,0,now),errorCode('NOT_FOUND'));
 const cancelled=await cancelBlindBoxReservation(f.store,owner,held.id,0,now);
 assert.equal(cancelled.status,'CANCELLED');
 assert.deepEqual(await cancelBlindBoxReservation(f.store,owner,held.id,0,now),cancelled);
 const other=fixture();
 const bound=await other.bind();
 await assert.rejects(cancelBlindBoxReservation(other.store,owner,bound.id,bound.revision,now),errorCode('BLIND_BOX_RESERVATION_BOUND'));
});
