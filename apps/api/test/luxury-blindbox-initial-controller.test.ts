import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LuxuryBlindBoxInitialController} from '../src/luxury-blindbox/initial-controller';
import {luxuryAppId} from '../src/business-scope/policy';
import {ApplicationsController} from '../src/applications/applications';

const staffApp='wx-standard';

test('the blind-box customer collection cannot be read with a standard miniapp session',async()=>{
 const tx={
  customerSession:{findUnique:async()=>({id:'session',appId:staffApp,customerId:'customer',expiresAt:new Date('2099-01-01')})},
 };
 const controller=new LuxuryBlindBoxInitialController({serial:(fn:Function)=>fn(tx)} as any);
 await assert.rejects(controller.customerList({},{miniappAppId:staffApp,session:{id:'session'},customer:{id:'customer'}}),
  (error:any)=>error.getResponse().error.code==='NOT_FOUND');
});

test('submitting blindly when intake is disabled cannot write a request',async()=>{
 const before=process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;
 delete process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;
 try{
  const tx={
   customerSession:{findUnique:async()=>({id:'session',appId:luxuryAppId,customerId:'customer',expiresAt:new Date('2099-01-01')})},
  };
  const controller=new LuxuryBlindBoxInitialController({serial:(fn:Function)=>fn(tx)} as any);
  await assert.rejects(controller.submit({}, {miniappAppId:luxuryAppId,session:{id:'session'},customer:{id:'customer'}}),
   (error:any)=>error.getResponse().error.code==='BLIND_BOX_TRANSACTIONS_DISABLED');
 }finally{
  if(before!==undefined)process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED=before;
 }
});

test('standard admin review cannot reject a blind-box application and bypass its held request',async()=>{
 const actor={id:'operator',role:'OPERATIONS',active:true};
 const tx={
  $queryRaw:async()=>[],
  adminUser:{findUnique:async()=>actor},
  application:{findUnique:async()=>({businessKind:'LUXURY_BLIND_BOX',status:'IN_REVIEW'})},
 };
 const controller=new ApplicationsController({serial:(fn:Function)=>fn(tx)} as any);
 await assert.rejects(controller.review('application',{decision:'REJECTED',note:'review'}, {admin:actor}),
  (error:any)=>error.getResponse?.().error.code==='NOT_FOUND');
});