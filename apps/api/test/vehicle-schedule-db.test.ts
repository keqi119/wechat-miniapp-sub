import test from 'node:test';
import assert from 'node:assert/strict';
import {shanghaiDay} from '../src/usage/rules';

test('real schedule endpoint reads one actual vehicle through current staff session without any write',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
  const {JourneyHarness}=await import('./seven-module-journey-fixtures');
  const {sceneSources}=await import('./luxury-scenario-fixture');
  const h=new JourneyHarness();
  try{
   await h.start();
   const {vehicle}=await sceneSources(h);
   const year=Number(shanghaiDay(new Date()).slice(0,4));
   const url='/admin/vehicles/'+vehicle.id;
   const before=await h.get(url,h.maker);
   const result=await h.get(url+'/schedule?year='+year,h.maker);
   assert.equal(result.vehicleId,vehicle.id);
   assert.equal(result.year,year);assert.equal(result.revision,before.revision);
   assert.equal(result.shared,before.catalogPublished);assert.ok(result.membership);
   assert.equal(result.membership.electric,false);assert.ok(Array.isArray(result.current));
   assert.doesNotMatch(JSON.stringify(result),/orderId|customerId|snapshot|monthlyFee|plateNumber|scenarioId|holdId/i);
   const after=await h.get(url,h.maker);
   assert.equal(after.revision,before.revision);
   assert.equal(after.catalogPublished,before.catalogPublished);
  }finally{await h.close();}
 });
