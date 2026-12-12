import test from 'node:test';
import assert from 'node:assert/strict';
import {publicationReadiness,requireVehicleActivationReady} from '../src/vehicles/publish-readiness';
import {addPublicationFacts} from './publish-readiness-fixture';

const at=new Date('2026-12-02T00:00:00Z');
function fixture(powertrainType:string|null){
 const vehicle:any={id:'powertrain-car',vin:'SYNTHET1C00000002',powertrainType,status:'DRAFT',revision:1};
 const tx:any={vehicle:{findUnique:async()=>vehicle},vehicleListing:{findMany:async()=>[]}};
 const facts=addPublicationFacts(tx,vehicle);
 return {vehicle,tx,...facts};
}
test('fuel and range-extended vehicles activate without hidden battery ownership facts',async()=>{
 for(const type of ['FUEL','RANGE_EXTENDED']){
  const f=fixture(type);f.asset.batteryOwnership='UNKNOWN';
  assert.equal((await requireVehicleActivationReady(f.tx,f.vehicle.id)).ready,true,type);
  f.vehicle.vin='bad';await assert.rejects(requireVehicleActivationReady(f.tx,f.vehicle.id),(error:any)=>error.response.error.readiness.checks[0].messages.includes('请填写17位有效VIN'));
 }
});
test('non-electric publication ignores stale BaaS facts but preserves every other check',async()=>{
 for(const type of ['FUEL','RANGE_EXTENDED']){
  const f=fixture(type),before=await publicationReadiness(f.tx,f.vehicle.id,undefined,at);
  f.asset.batteryOwnership='BAAS';f.tx.vehicleBaasContract.findMany=async()=>{throw Error('Non-electric publication must not read BaaS');};
  const after=await publicationReadiness(f.tx,f.vehicle.id,undefined,at);
  assert.deepEqual(after.checks,before.checks,type);assert.equal(after.checks.find(c=>c.key==='BAAS')?.required,false);
  assert.equal(after.checks.find(c=>c.key==='PRODUCT')?.passed,false,'missing product remains blocked');
  f.asset.batteryOwnership='UNKNOWN';assert.equal((await publicationReadiness(f.tx,f.vehicle.id,undefined,at)).checks[0].passed,true);
 }
});
test('pure electric retains battery ownership and BaaS requirements',async()=>{
 for(const type of ['PURE_ELECTRIC']){
  const f=fixture(type);f.asset.batteryOwnership='UNKNOWN';
  await assert.rejects(requireVehicleActivationReady(f.tx,f.vehicle.id),(error:any)=>error.response.error.readiness.checks[0].messages.includes('请明确电池归属为买断或BAAS'));
  assert.equal((await publicationReadiness(f.tx,f.vehicle.id,undefined,at)).checks[0].passed,false);
  f.asset.batteryOwnership='BAAS';const check=(await publicationReadiness(f.tx,f.vehicle.id,undefined,at)).checks.find(c=>c.key==='BAAS');
  assert.equal(check?.required,true);assert.equal(check?.passed,false);assert.deepEqual(check?.messages,['请登记本车BAAS合同资料']);
 }
});

test('unclassified history requires model powertrain confirmation without BaaS requirements',async()=>{ const f=fixture(null);const ready=await publicationReadiness(f.tx,f.vehicle.id,undefined,at);assert.equal(ready.powertrainType,null);assert(ready.checks[0].messages.some(v=>v.includes('动力')));assert.equal(ready.checks.find(v=>v.key==='BAAS')?.required,false); });
