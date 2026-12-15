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
  assert.ok(entry(first,vehicle.id).blockers.some((b:any)=>b.code==='INSURANCE'));
  await sceneInsurance(h,vehicle.id);
  const clean=await review();
  assert.deepEqual(clean.items.filter((r:any)=>!r.blockers.length).map((r:any)=>r.vehicleId).sort(),[...cars].sort(),
    JSON.stringify(clean.items.map((r:any)=>r.blockers)));
  assert.equal(clean.items.filter((i:any)=>i.associated).length,1);
  assert.equal(clean.items.filter((i:any)=>i.link==='MISSING').length,4);
  assert.equal(clean.items.every((i:any)=>i.ownerName&&i.year===2024),true);
  assert.equal(Date.parse(clean.throughDate)-Date.parse(date),29*86400000);
  assert.equal((await h.get(url+'&page=2&pageSize=3')).items.length,2);
  await h.db.vehicle.update({where:{id:cars[1]},data:{catalogPublished:false}});
  const supply='/admin/luxury/inventory/vehicles/'+cars[2]+'/supply';
  const control=await h.get(supply);
  await h.post(supply,{vehicleRevision:control.vehicleRevision,revision:control.revision,excluded:true,idempotencyKey:randomUUID(),reason:'运营留车'});
  await h.db.vehicleConditionAssessment.update({where:{vehicleId:cars[3]},data:{fireDamage:true}});
  await h.db.vehicle.update({where:{id:cars[4]},data:{status:'RESERVED'}});
  const changed=await review();
  for(const [i,code] of ['SHARED_OFF','EXCLUDED','CONDITION','OCCUPIED'].entries()){
   assert.ok(entry(changed,cars[i+1]).blockers.some((b:any)=>b.code===code),code);
  }
  assert.deepEqual(await counts(),before);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:source.id}}),source);
  assert.doesNotMatch(JSON.stringify(changed),/proof|customerId|holdId|agreementId|fileId|vin":/i);
 }finally{await h.close();}
});
