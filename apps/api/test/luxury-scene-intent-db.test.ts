import test from 'node:test';
import assert from 'node:assert/strict';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {mainCarCustomer} from './maincar-request-fixture';
import {sceneSources} from './luxury-scenario-fixture';
import {command} from './seven-module-journey-fixtures';
import {shanghaiDay} from '../src/usage/rules';

const day=86400000;

test('场景意向可登记预计档期，客户开始预约仍须有实际车源并禁止越权',{skip:process.env.NODE_ENV!=='test'},()=>mainCarJourney(async(h:any,order:any,customer:any)=>{
 const previous=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  const {draft,vehicle}=await sceneSources(h,order.finalPlanSnapshot.mainCarContractSource.ownerId);
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'IN_USE'}});
  const date=Date.now()+10*day;
  const input={...command(order.revision),orderId:order.id,sceneOfferVersionId:draft.id,address:'合成预约意向',startAt:new Date(date).toISOString(),endAt:new Date(date+3*day).toISOString()};
  const offers='/customer/luxury/scene-orders/'+order.id+'/offers';
  const catalogue=await h.get(offers+'?modelDefinitionId='+vehicle.modelDefinitionId,customer);
  assert.deepEqual(catalogue.items.map((row:any)=>row.id),[draft.id]);
  assert.ok(catalogue.items[0].bookingPricing);
  const other=await mainCarCustomer(h,'合成预约越权查验');
  assert.equal((await h.raw(offers,undefined,other)).status,404);

  await h.reject('/customer/luxury/scenarios',input,customer,'SCENE_STOCK_UNAVAILABLE');
  const path='/admin/luxury/scenarios/intents';
  assert.equal((await h.raw(path,input,h.finance)).status,403);
  const intent=await h.post(path,input,h.maker);
  assert.equal(intent.reason,'CUSTOMER_SCENE');
  assert.equal(intent.confirmedOutboundQuoteId,null);
  assert.equal(await h.db.vehicleHold.count({where:{scenarioId:intent.id}}),0);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).status,'IN_USE');
  const inventory=await h.get('/admin/luxury/inventory?year='+shanghaiDay(new Date(date)).slice(0,4),h.maker);
  assert.ok(inventory.vehicles.some((row:any)=>row.vehicleId===vehicle.id&&row.intervals.some((interval:any)=>interval.status==='IN_USE')));
  assert.ok(inventory.pendingBookings.some((row:any)=>row.scenarioId===intent.id&&row.status==='DRAFT'&&row.modelDefinitionIds.includes(vehicle.modelDefinitionId)));
  assert.deepEqual(await h.post(path,input,h.maker),intent);
  assert.equal(await h.db.auditLog.count({where:{actorId:h.maker.id,resourceId:intent.id,action:'SCENE_INTENT_RECORDED'}}),1);
 }finally{
  if(previous===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
  else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=previous;
 }
}));
