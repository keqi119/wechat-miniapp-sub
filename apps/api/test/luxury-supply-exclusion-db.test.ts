import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {shanghaiDay} from '../src/usage/rules';

test('exclude and restore luxury supply independently of vehicle, price and signed sources, with locking and replay',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const {JourneyHarness}=await import('./seven-module-journey-fixtures');
 const {sceneSources}=await import('./luxury-scenario-fixture');
 const {eligibleMainCarStock}=await import('../src/luxury-maincar/holds');
 const h=new JourneyHarness();
 try{
  await h.start();
  const {vehicle,draft}=await sceneSources(h);
  const vehicleId=vehicle.id,route='/admin/luxury/inventory/vehicles/'+vehicleId+'/supply';
  const read=()=>h.get(route);
  const before=await h.db.vehicle.findUniqueOrThrow({where:{id:vehicleId}});
  const offers=()=>h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:draft.id}});
  const slots=()=>h.db.vehicleListing.findMany({where:{vehicleId},orderBy:{id:'asc'}});
  const offer=await offers(),initial=await slots();
  const available=()=>eligibleMainCarStock(h.db,offer.snapshot as any,vehicleId,shanghaiDay(new Date()));
  const year=shanghaiDay(new Date()).slice(0,4);
  const schedule=()=>h.get('/admin/vehicles/'+vehicleId+'/schedule?year='+year);
  const {readCandidates}=await import('../src/luxury-scenarios/inventory');
  const {readBlindBoxWindowStock}=await import('../src/luxury-blindbox/stock-window');
  const today=shanghaiDay(new Date());
  const scene=async()=>h.db.$transaction(tx=>readCandidates(tx,offer.snapshot as any,{fromDate:today,throughDate:today}));
  const startsAt=new Date(),endsAt=new Date(+startsAt+4*3600_000);
  const draw=async()=>h.db.$transaction(tx=>readBlindBoxWindowStock(tx,
   {startsAt,endsAt,scope:[{years:[{modelId:vehicle.modelDefinitionId!,year:(offer.snapshot as any).models[0].modelYear}]}]},startsAt));
  await available();
  assert.ok((await scene()).some(x=>x.vehicleId===vehicleId));
  assert.ok((await draw()).some(x=>x.id===vehicleId));
  assert.deepEqual(await read(),{vehicleId,vehicleRevision:before.revision,excluded:false,revision:0,reason:null,changedAt:null});
  const cmd={revision:0,vehicleRevision:before.revision,idempotencyKey:randomUUID(),reason:'运营暂停后续分配',excluded:true};
  assert.equal((await h.raw(route,cmd,h.finance)).status,403);
  assert.equal((await h.raw(route,{...cmd,reason:'  '})).status,400);
  assert.equal((await h.raw(route,{...cmd,vehicleRevision:before.revision+1})).status,409);
  assert.equal((await read()).revision,0);
  const [a,b]=await Promise.all([h.raw(route,cmd),h.raw(route,{...cmd,idempotencyKey:randomUUID(),reason:'另一名运营调整'})]);
  assert.equal([a,b].filter(r=>r.status>=200&&r.status<300).length,1);
  assert.equal([a,b].filter(r=>r.status===409).length,1);
  const first=await read();
  assert.equal(first.revision,1);
  assert.equal(first.excluded,true);
  if(first.reason===cmd.reason)assert.deepEqual(await h.post(route,cmd),first);
  assert.equal((await h.raw(route,{...cmd,reason:'内容已更换'})).status,409);
  assert.equal((await schedule()).current.includes('EXCLUDED'),true);
  await assert.rejects(available(),(e:any)=>e.getStatus()===409&&e.getResponse().error.code==='LUXURY_SUPPLY_EXCLUDED');
  assert.equal((await scene()).some(x=>x.vehicleId===vehicleId),false);
  assert.equal((await draw()).some(x=>x.id===vehicleId),false);
  const query={id:vehicleId,luxurySupply:{isNot:{excluded:true}}};
  assert.equal(await h.db.vehicle.count({where:query}),0);
  const restore={...cmd,revision:1,idempotencyKey:randomUUID(),reason:'授权已核实',excluded:false};
  const reopened=await h.post(route,restore);
  assert.deepEqual(await h.post(route,restore),reopened);
  assert.equal(reopened.revision,2);
  assert.equal(reopened.excluded,false);
  assert.equal((await schedule()).current.includes('EXCLUDED'),false);
  assert.equal(await h.db.vehicle.count({where:query}),1);
  await available();
  assert.ok((await scene()).some(x=>x.vehicleId===vehicleId));
  assert.ok((await draw()).some(x=>x.id===vehicleId));
  assert.deepEqual(await h.db.vehicle.findUniqueOrThrow({where:{id:vehicleId}}),before);
  assert.deepEqual(await offers(),offer);
  assert.deepEqual(await slots(),initial);
 }finally{await h.close();}
});
