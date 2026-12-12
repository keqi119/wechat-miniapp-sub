import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {luxuryAppId} from '../src/business-scope/policy';
import {mainCarSources} from './maincar-request-fixture';
import {JourneyHarness} from './seven-module-journey-fixtures';

test('custody routes reject a legacy signed status, fake handover and unauthorized reconciliation',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
  const h=new JourneyHarness();
  try{
   await h.start();
   const customer=await h.customer('custody');
   const {vehicle,plan}=await mainCarSources(h);
   const application=await h.db.application.create({data:{customerId:customer.id,originAppId:luxuryAppId,vehicleId:vehicle.id,
    subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'synthetic'}});
   const order=await h.db.order.create({data:{applicationId:application.id,customerId:customer.id,vehicleId:vehicle.id,
    businessKind:'LUXURY_BLIND_BOX',originAppId:luxuryAppId,confirmedMileageKm:vehicle.mileageKm,contractMode:'ELECTRONIC',
    finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:'BLIND_BOX_V1_9'}}}});
   await h.db.contract.create({data:{orderId:order.id,customerId:customer.id,status:'SIGNED',executionMode:'ELECTRONIC',
    kind:'SUBSCRIPTION',documentHash:'synthetic-legacy'}});
   const path='/admin/luxury/blind-box/orders/'+order.id+'/custody';
   await h.reject(path,undefined,h.maker,'BLIND_BOX_R4_CONTRACT_REQUIRED');
   await h.reject(path+'/reconcile',{handoverId:'not-a-handover'},h.maker,'BLIND_BOX_R4_CONTRACT_REQUIRED');
   await h.reject(path+'/reconcile',{handoverId:'not-a-handover'},h.finance,'FORBIDDEN');
   assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id}}),0);
   assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
  }finally{await h.close();}
 });
