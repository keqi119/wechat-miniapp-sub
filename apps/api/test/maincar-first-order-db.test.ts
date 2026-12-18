import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {firstMainCar} from './maincar-monthly-fixture';

test('主驾首单 • 客户提交到后台同单，首车、签约、首付和交付可逐步核对',{skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7')},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-17T10:00:00+08:00')});
 const stages:string[]=[];
 let requestId='';
 const example={
  ...firstMainCar.example,
  async submit(h:any,customer:any,input:any){
   const offer=await h.get('/public/luxury/maincar-offers/'+input.offerVersionId,customer);
   const legal=await h.get('/public/legal/luxury-application',customer);
   assert.equal(legal.status,'PUBLISHED');
   assert.ok(legal.confirmedAt);
   assert.equal(legal.title,'宁达汽车豪车订阅申请须知');
   assert.deepEqual(input.consents,[{documentId:legal.id,version:legal.version}]);
   assert.equal(offer.canApply,true);
   assert.equal(offer.applicationBillingPolicy,'MAINCAR_30D_PREPAID_V1');
   assert.equal(input.offerSnapshotHash,offer.snapshotHash);
   assert.equal(input.requestedStartDate,'2026-12-18');
   assert.equal(input.subscriptionMonths,3);
   assert.deepEqual(offer.termMonthlyFees,example.fees);
   const route='/customer/luxury/maincar-requests';
   const first=await h.post(route,input,customer);
   assert.deepEqual(await h.post(route,input,customer),first);
   const mine=await h.get(route+'/'+first.id,customer);
   const staff=await h.get('/admin/luxury/maincar-requests/'+first.id);
   assert.equal(mine.id,first.id);
   assert.equal(staff.id,mine.id);
   assert.equal(staff.customerId,customer.id);
   assert.equal(staff.applicationId,null);
   assert.equal(staff.offerSnapshot.snapshotHash,mine.offerSnapshot.snapshotHash);
   assert.equal(staff.requestedStartDate,input.requestedStartDate);
   assert.equal(staff.offerSnapshot.monthlyFeeAmount,3899900);
   assert.equal(staff.offerSnapshot.depositAmount,7799800);
   assert.equal(await h.db.mainCarRequest.count({where:{customerId:customer.id}}),1);
   assert.equal(await h.db.application.count({where:{customerId:customer.id}}),0);
   requestId=first.id;
   return first;
  },
  async checkpoint(phase:string){ stages.push(phase); }
 };
 await segmentedJourney(t.mock.timers,async(h,order,customer,vehicle)=>{
  const first=await h.db.mainCarRequest.findUniqueOrThrow({where:{id:requestId}});
  assert.equal(first.applicationId,order.applicationId);
  assert.equal(first.assignedVehicleId,vehicle.id);
  assert.equal(vehicle.model,'488 Spider');
  assert.equal(vehicle.year,2018);
  const snapshot=order.finalPlanSnapshot.mainCarSnapshot;
  assert.equal(snapshot.snapshotHash,first.offerSnapshot.snapshotHash);
  assert.equal(snapshot.sceneModels[0].name,'Urus');
  assert.equal(snapshot.monthlyFeeAmount,3899900);
  assert.equal(snapshot.depositAmount,7799800);
  const docs=await h.get('/customer/electronic-documents?orderId='+order.id,customer);
  assert.equal(docs.items.find((doc:any)=>doc.kind==='SUBSCRIPTION'&&doc.orderId===order.id)?.status,'ARCHIVED');
  const bills=await h.db.bill.findMany({where:{orderId:order.id}});
  assert.equal(bills.length,2);
  assert.ok(bills.every((b:any)=>b.status==='PAID'));
  assert.equal(bills.reduce((n:number,b:any)=>n+b.amount,0),11699700);
  const views=[await h.get('/customer/luxury/maincar-requests/'+requestId,customer),await h.get('/admin/luxury/maincar-requests/'+requestId)];
  for(const view of views){
   assert.equal(view.application.order.id,order.id);
   assert.equal(view.orderReadiness.ready,false);
   assert.deepEqual(view.orderReadiness.blockers.map((b:any)=>b.code),['MAINCAR_ORDER_CREATED']);
  }
  const reading=await h.get('/customer/luxury/subscriptions/'+order.id,customer);
  assert.equal(reading.monthlyPayment.prepaidRemainingMs,30*86400000);
  assert.equal(reading.monthlyUse.totalMs,90*86400000);
  assert.equal(reading.monthlyUse.startedAt,new Date().toISOString());
  assert.equal(h.externalCalls,0);
 },undefined,{...firstMainCar,example});
 assert.deepEqual(stages,['RECEIVED','REVIEWED','ASSIGNED','OFFERED','ORDERED','SIGNED','PAID','DELIVERED']);
});
