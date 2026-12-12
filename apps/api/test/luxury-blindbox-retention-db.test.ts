import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {luxuryAppId} from '../src/business-scope/policy';
import {mainCarSources} from './maincar-request-fixture';
import {JourneyHarness} from './seven-module-journey-fixtures';

test('R4 retention endpoints refuse unsigned historical order, missing authority and fabricated payable',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness(),old=process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;
 try{
  await h.start();process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED='true';
  const customer=await h.customer('b04'),{vehicle,plan}=await mainCarSources(h);
  const application=await h.db.application.create({data:{customerId:customer.id,originAppId:luxuryAppId,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'test'}});
  const order=await h.db.order.create({data:{applicationId:application.id,customerId:customer.id,vehicleId:vehicle.id,
   businessKind:'LUXURY_BLIND_BOX',originAppId:luxuryAppId,confirmedMileageKm:vehicle.mileageKm,contractMode:'ELECTRONIC',finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:'BLIND_BOX_V1_9'}}}});
  const path='/admin/luxury/blind-box/orders/'+order.id+'/retentions';
  const body={custodyId:'synthetic',startsAt:'2030-04-03T00:00:00Z',endsAt:'2030-04-03T12:00:00Z',handoverLocation:'上海',idempotencyKey:randomUUID()};
  await h.reject(path,body,h.maker,'BLIND_BOX_R4_CONTRACT_REQUIRED');
  await h.reject(path,body,h.finance,'FORBIDDEN');
  assert.equal(await h.db.luxuryBlindBoxRetention.count({where:{orderId:order.id}}),0);
  assert.equal(await h.db.bill.count({where:{orderId:order.id,type:'BLIND_BOX_RETENTION_RENT'}}),0);
  const rotation='/admin/luxury/blind-box/orders/'+order.id+'/custodies/old/rotation-settlement';
  await h.reject(rotation,undefined,h.reviewer,'BLIND_BOX_R4_CONTRACT_REQUIRED');
  await h.reject(rotation+'/preview',{intervals:[]},h.reviewer,'BLIND_BOX_R4_CONTRACT_REQUIRED');
  await h.reject(rotation+'/settle',{intervals:[],confirmed:true,sourceHash:'a'.repeat(64)},h.reviewer,'BLIND_BOX_R4_CONTRACT_REQUIRED');
  assert.equal(await h.db.luxuryBlindBoxRotationSettlement.count({where:{orderId:order.id}}),0);
  assert.equal(await h.db.bill.count({where:{orderId:order.id,type:'BLIND_BOX_ROTATION_OVERDUE'}}),0);
  assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
 }finally{if(old===undefined)delete process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;else process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED=old;await h.close();}
});
