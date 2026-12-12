import {test} from 'node:test';
import assert from 'node:assert/strict';
import {VehicleAssetsService} from '../src/vehicle-assets/service';
import {BaasService} from '../src/vehicle-baas/service';
import {publicationReadiness,requireVehicleActivationReady} from '../src/vehicles/publish-readiness';
import {assetActor,assetCommand,assetError,assetFixture,assetNow} from './asset-ledger-fixture';
import {addPublicationFacts} from './publish-readiness-fixture';

function asset(powertrainType:string|null){
 const f=assetFixture(),vehicle=f.rows('vehicle')[0];Object.assign(vehicle,{modelDefinitionId:'authoritative-model',powertrainType:'PURE_ELECTRIC',batteryHealthPercent:90,modelDefinition:{powertrainType}});
 f.tx.modelDefinition={findUnique:async()=>({id:'authoritative-model',powertrainType})};
 f.seed('vehicleAssetProfile',{vehicleId:'vehicle',revision:1,batteryOwnership:'BAAS',batteryCapacityKwh:'100',notes:'历史档案'});
 return f;
}
const draft=()=>({...assetCommand(),vehicleId:'vehicle',vehicleRevision:3,assetRevision:1,provider:'合成服务商',contractNumber:'synthetic',batteryPackage:'合成电池包',effectiveFrom:'2027-01-15',effectiveTo:'2027-12-15',billingCycle:'MONTHLY',rentalAmount:100000,paymentDayOfMonth:15});
test('asset battery ownership and capacity cannot be edited for a non-electric or unknown linked model',async()=>{
 const service=new VehicleAssetsService();
 for(const type of ['FUEL','RANGE_EXTENDED',null])for(const changes of [{batteryOwnership:'OWNED'},{batteryCapacityKwh:'75'},{batteryCapacityKwh:null}]){
  const f=asset(type),before=structuredClone(f.rows('vehicleAssetProfile'));
  await assert.rejects(f.serial(tx=>service.patch(tx,assetActor,'vehicle',{...assetCommand(1),vehicleRevision:3,...changes})),assetError('BATTERY_NOT_APPLICABLE'));
  assert.deepEqual(f.rows('vehicleAssetProfile'),before);assert.equal(f.writes.length,0);
 }
});
test('ordinary non-electric asset changes preserve old battery data and publish no invented replacement values',async()=>{
 const f=asset('FUEL'),service=new VehicleAssetsService();
 const result=await f.serial(tx=>service.patch(tx,assetActor,'vehicle',{...assetCommand(1),vehicleRevision:3,notes:'补充登记信息'}));
 assert.equal(result.revision,2);assert.equal(result.vehicle.powertrainType,'FUEL');
 const stored=f.rows('vehicleAssetProfile')[0];assert.equal(stored.batteryOwnership,'BAAS');assert.equal(stored.batteryCapacityKwh,'100');assert.equal(f.rows('vehicle')[0].batteryHealthPercent,90);
});
test('new BaaS registrations require a known pure-electric model even if vehicle legacy fields say pure electric',async()=>{
 const service=new BaasService(()=>assetNow);
 for(const type of ['FUEL','RANGE_EXTENDED',null]){const f=asset(type);await assert.rejects(f.serial(tx=>service.create(tx,assetActor,draft())),assetError('BATTERY_NOT_APPLICABLE'));assert.equal(f.rows('vehicleBaasContract').length,0);}
 const pure=asset('PURE_ELECTRIC');const created=await pure.serial(tx=>service.create(tx,assetActor,draft()));assert.equal(created.status,'DRAFT');
});
function publication(modelPowertrain:string|null,legacyPowertrain='PURE_ELECTRIC'){
 const vehicle:any={id:'model-powertrain-publication',vin:'SYNTHET1C00000002',revision:1,powertrainType:legacyPowertrain,status:'DRAFT',modelDefinitionId:'model'};
 const tx:any={vehicle:{findUnique:async()=>vehicle},vehicleListing:{findMany:async()=>[]}},facts=addPublicationFacts(tx,vehicle);
 vehicle.modelDefinition={powertrainType:modelPowertrain};tx.modelDefinition.findUnique=async()=>({id:'model',powertrainType:modelPowertrain});
 return{vehicle,tx,...facts};
}
test('publication and activation resolve the linked model, not the stale vehicle battery classification',async()=>{
 for(const type of ['FUEL','RANGE_EXTENDED']){
  const f=publication(type);f.asset.batteryOwnership='BAAS';f.tx.vehicleBaasContract.findMany=async()=>{throw Error('Must not read old BaaS for non-electric publication');};
  const ready:any=await publicationReadiness(f.tx,f.vehicle.id,undefined,new Date('2026-12-03T00:00:00Z'));
  assert.equal(ready.powertrainType,type);assert.equal(ready.checks.length,6);assert.equal(ready.checks.find((c:any)=>c.key==='BAAS').required,false);assert.equal(ready.checks.find((c:any)=>c.key==='VEHICLE_INFO').passed,true);
  assert.equal((await requireVehicleActivationReady(f.tx,f.vehicle.id)as any).powertrainType,type);
 }
});
test('unknown model blocks publication with an explicit powertrain correction and no battery guidance',async()=>{
 const f=publication(null);f.asset.batteryOwnership='BAAS';f.tx.vehicleBaasContract.findMany=async()=>{throw Error('Unknown powertrain is not pure electric');};
 const ready:any=await publicationReadiness(f.tx,f.vehicle.id,undefined,new Date('2026-12-03T00:00:00Z'));
 assert.equal(ready.powertrainType,null);assert.equal(ready.ready,false);assert.equal(ready.checks.find((c:any)=>c.key==='BAAS').required,false);
 const messages=ready.checks.find((c:any)=>c.key==='VEHICLE_INFO').messages;assert(messages.some((s:string)=>s.includes('动力')));assert(messages.every((s:string)=>!s.includes('电池')));
 await assert.rejects(requireVehicleActivationReady(f.tx,f.vehicle.id));
});
