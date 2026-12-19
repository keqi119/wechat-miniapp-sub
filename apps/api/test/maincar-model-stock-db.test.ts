import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {shanghaiDay} from '../src/usage/rules';

test('one model, five eligible vehicles, independent authorization and availability, no implicit writes',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const {JourneyHarness}=await import('./seven-module-journey-fixtures');
 const {sceneSources,alternateMainCar,sceneInsurance}=await import('./luxury-scenario-fixture');
 const h=new JourneyHarness();
 try{
  await h.start();
  const {vehicle,draft}=await sceneSources(h);
  const {ownerId}=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}});
  const source=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:draft.id}});
  const productVersionId=source.productVersionId;
  const cars=[vehicle.id];
  for(let i=0;i<4;i++){
   const added=await alternateMainCar(h,vehicle,ownerId);
   const file=await h.proof(h.maker,'vehicle',true);
   await h.db.vehicle.update({where:{id:added.id},data:{coverFileId:file.id,mediaFileIds:[file.id]}});
   cars.push(added.id);
  }
  const counts=async()=>({listings:await h.db.vehicleListing.count(),plans:await h.db.subscriptionPlan.count(),offers:await h.db.mainCarOfferVersion.count()});
  const before=await counts();
  const endpoint='/admin/luxury/maincar-stock/'+productVersionId;
  const date=shanghaiDay(new Date());
  const url=endpoint+'?startDate='+date;
  assert.equal((await h.raw(url,undefined,h.finance)).status,403);
  assert.equal((await h.raw(endpoint+'?startDate=2026-02-30')).status,400);
  assert.equal((await h.raw(url+'&offerVersionId=unrelated')).status,409);
  const review=()=>h.get(url);
  const entry=(d:any,id:string)=>d.items.find((item:any)=>item.vehicleId===id);
  const first=await review();
  assert.equal(first.productVersionId,productVersionId);
  assert.equal(first.offerVersionId,draft.id);
  assert.equal(first.total,5);
  const calendar=(id:string)=>'/admin/luxury/inventory/vehicles/'+encodeURIComponent(id)+'/first-month?startDate='+date;
  assert.equal((await h.raw(calendar(vehicle.id),undefined,h.finance)).status,403);
  assert.equal((await h.raw(calendar(vehicle.id)+'&skipInsurance=true')).status,400);
  const initialDay=await h.get(calendar(vehicle.id),h.maker);
 const nextDay=shanghaiDay(new Date(Date.parse(date+'T00:00:00+08:00')+86400000));
 const future=calendar(vehicle.id).replace(date,nextDay);
 assert.equal((await h.raw(future+'&deliveryTime=24:00:00',undefined,h.maker)).status,400);
 assert.equal((await h.raw(calendar(vehicle.id)+'&deliveryTime=00:00:00',undefined,h.maker)).status,400);
 const planned=await h.get(future+'&deliveryTime=13:05:26',h.maker);
 assert.equal(planned.startsAt,new Date(nextDay+'T13:05:26+08:00').toISOString());
 assert.equal(Date.parse(planned.endsAt)-Date.parse(planned.startsAt),720*3600000);
 assert.equal((await h.get(future,h.maker)).startsAt,new Date(nextDay+'T00:00:00+08:00').toISOString());
 assert.equal((await h.raw(url+'&deliveryTime=13:05:26',undefined,h.maker)).status,400);
  assert.equal(initialDay.occupancy,'FREE');assert.equal(initialDay.currentValid,false);
  assert.deepEqual(initialDay.blockers.filter((b:any)=>b.target==='insurance').map((b:any)=>b.code).sort(),
   ['INSURANCE_COMMERCIAL_GAP','INSURANCE_COMPULSORY_TRAFFIC_GAP']);
  assert.doesNotMatch(JSON.stringify(initialDay),/policyId|proof|ownerName|customerId|holdId|agreementId|fileId|vin":/i);
  const uninsured=entry(first,vehicle.id);
  assert.equal(uninsured.occupancy,'FREE');assert.equal(uninsured.currentValid,false);
  assert.deepEqual(uninsured.blockers.filter((b:any)=>b.reason==='GAP').map((b:any)=>b.insuranceType).sort(),['COMMERCIAL','COMPULSORY_TRAFFIC']);
  assert.equal(Date.parse(first.endsAt)-Date.parse(first.startsAt),720*3600000);
  assert.equal(first.checkedAt,first.startsAt);
  await sceneInsurance(h,vehicle.id);
  const clean=await review();
  assert.deepEqual(clean.items.filter((r:any)=>!r.blockers.length).map((r:any)=>r.vehicleId).sort(),[...cars].sort(),
    JSON.stringify(clean.items.map((r:any)=>r.blockers)));
  assert.equal(clean.items.filter((i:any)=>i.associated).length,1);
  assert.equal(clean.items.filter((i:any)=>i.link==='MISSING').length,4);
  assert.equal(clean.items.every((i:any)=>i.ownerName&&i.year===2024),true);
  assert.equal(clean.throughDate,shanghaiDay(new Date(Date.parse(clean.endsAt)-1)));
  assert.equal(Date.parse(clean.endsAt)-Date.parse(clean.startsAt),30*86400000);
  assert.equal((await h.get(url+'&page=2&pageSize=3')).items.length,2);
  await h.db.vehicle.update({where:{id:cars[1]},data:{catalogPublished:false}});
  const supply='/admin/luxury/inventory/vehicles/'+cars[2]+'/supply';
  const control=await h.get(supply);
  await h.post(supply,{vehicleRevision:control.vehicleRevision,revision:control.revision,excluded:true,idempotencyKey:randomUUID(),reason:'运营留车'});
  await h.db.vehicleConditionAssessment.update({where:{vehicleId:cars[3]},data:{fireDamage:true}});
  await h.db.vehicle.update({where:{id:cars[4]},data:{status:'RESERVED'}});
  const nowFree=await h.get(calendar(vehicle.id),h.maker);
  assert.equal(nowFree.currentValid,true);
  assert.equal(Date.parse(nowFree.endsAt)-Date.parse(nowFree.startsAt),720*3600000);
  const reserved=await h.get(calendar(cars[4]),h.maker);
  assert.equal(reserved.occupancy,'OCCUPIED');
  assert.equal(reserved.blockers.some((r:any)=>r.code==='OCCUPIED'),true);
  const changed=await review();
  for(const [i,code] of ['SHARED_OFF','EXCLUDED','CONDITION','OCCUPIED'].entries()){
   assert.ok(entry(changed,cars[i+1]).blockers.some((b:any)=>b.code===code),code);
  }
  assert.deepEqual(await counts(),before);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:source.id}}),source);
  assert.doesNotMatch(JSON.stringify(changed),/proof|customerId|holdId|agreementId|fileId|vin":/i);
 }finally{await h.close();}
});
