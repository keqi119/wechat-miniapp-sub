import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {mainCarCustomer} from './maincar-request-fixture';
import {randomUUID} from 'node:crypto';
import {tokenHash} from '../src/auth/auth.service';

for(const months of [3,6,12] as const)test(`${months} 个月档按车型发布后新增的首车可走完本人申请、冻结报价、隔离签署、首期和交付`,{skip:missingDocuments('maincar')||process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-16T10:00:00+08:00')});
 // Exercise a deposit above twice the rent, between one and two rents, and below a single rent.
 const deposits={3:9740123,6:6400123,12:3100123};
 await segmentedJourney(t.mock.timers,async(h,order,customer,car)=>{
  const final=order.finalPlanSnapshot,offer=final.mainCarSnapshot;
  assert.equal(offer.stockMode,'MODEL');
  assert.equal(offer.vehicleIds.includes(car.id),false);
  assert.equal(offer.vehicleIds.length,1);
  assert.equal(offer.months,months);
  assert.equal(offer.depositAmount,deposits[months]);
  assert.equal(final.mainCarContractSource.vehicle.id,car.id);
  assert.equal(final.mainCarContractSource.firstMonthRentFen,offer.termMonthlyFees[months]);
  const application=await h.db.application.findUniqueOrThrow({where:{id:order.applicationId},include:{mainCarRequest:true}});
  assert.equal(application.mainCarRequest.assignedVehicleId,car.id);
  assert.deepEqual(application.mainCarSnapshot,offer);
  const read=(path:string)=>h.get('/customer/'+path,customer);
  const mine=await read('luxury/subscriptions/'+order.id);
  assert.equal(mine.monthlyFeeAmount,offer.termMonthlyFees[months]);
  assert.equal(mine.paidMonths,1);
  assert.equal(mine.depositRequiredAmount,deposits[months]);
  assert.equal(mine.depositAvailableAmount,deposits[months]);
  assert.equal(mine.monthlyPayment.prepaidRemainingMs,30*86400000);
  assert.equal(mine.monthlyUse.totalMs,months*30*86400000);
  const bills=await h.db.bill.findMany({where:{orderId:order.id}});
  assert.equal(bills.length,2);
  assert.equal(bills.find((b:any)=>b.type==='SUBSCRIPTION')?.amount,offer.termMonthlyFees[months]);
  assert.equal(bills.find((b:any)=>b.type==='DEPOSIT')?.amount,deposits[months]);
  assert.equal(bills.reduce((sum:number,b:any)=>sum+b.amount,0),offer.termMonthlyFees[months]+deposits[months]);
  const stranger=await mainCarCustomer(h,'另一位主驾');
  const token=randomUUID();
  await h.db.customerSession.create({data:{id:tokenHash(token),customerId:customer.id,appId:'test-standard',expiresAt:new Date(Date.now()+60000)}});
  const ev={id:customer.id,headers:{Authorization:'Bearer '+token}};
  const docs=await read('electronic-documents?orderId='+order.id);
  const contract=docs.items.find((doc:any)=>doc.kind==='SUBSCRIPTION'&&doc.orderId===order.id);
  assert.equal(contract?.status,'ARCHIVED');
  assert.equal((await read('electronic-documents/'+contract.id)).id,contract.id);
  const denied=async(path:string)=>{
   for(const other of [stranger,ev])assert.equal((await h.reject('/customer/'+path,undefined,other,'NOT_FOUND')).status,404);
  };
  await denied('electronic-documents/'+contract.id);
  await denied('applications/'+application.id);
  for(const other of [stranger,ev]){
   assert.equal((await h.get('/customer/records/orders',other)).total,0);
   assert.equal((await h.get('/customer/electronic-documents',other)).total,0);
   assert.equal((await h.get('/customer/records/bills',other)).total,0);
  }
  for(const path of ['applications/'+application.id,'orders/'+order.id,...bills.map((b:any)=>'bills/'+b.id)]){
   const detail=await read('records/'+path);
   assert.equal(detail.id,path.split('/')[1]);
   await denied('records/'+path);
  }
  assert.equal((await read('records/orders')).items.some((item:any)=>item.id===order.id),true);
  assert.equal((await read('records/bills')).total,2);
  assert.equal((await read('records/contracts')).total,1);
  assert.equal(bills.every((b:any)=>b.status==='PAID'),true);
  // Later stock operations cannot erase a signed order or expand its vehicle list.
  await h.db.vehicleListing.update({where:{subscriptionPlanId:application.subscriptionPlanId},data:{visible:false,revision:{increment:1}}});
  assert.equal((await read('records/orders/'+order.id)).id,order.id);
  assert.equal((await read('records/applications/'+application.id)).id,application.id);
  const signed=await h.db.order.findUniqueOrThrow({where:{id:order.id}});
  assert.deepEqual(signed.finalPlanSnapshot,final);
  assert.deepEqual(application.mainCarRequest.offerSnapshot,offer);
  assert.equal(h.externalCalls,0);
 },undefined,{dailyRent:true,prepaidMonths:months,matchedStock:{deposits}});
});
