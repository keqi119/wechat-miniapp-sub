import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';

test('the initial main-car assignment cannot be used as an applied scene leg or final scene return',async()=>{
 await mainCarJourney(async(h:any,order:any)=>{
  const {requireScenarioLegSource}=await import('../src/luxury-scenarios/source');
  const assignment=await h.db.vehicleAssignment.findUniqueOrThrow({where:{id:order.currentAssignmentId}});
  await assert.rejects(requireScenarioLegSource(h.db,assignment.id),(e:any)=>e.getResponse?.().error.code==='SCENE_LEG_REQUIRED');
  assert.equal(await h.db.luxuryScenarioBooking.count({where:{orderId:order.id}}),0);
  assert.equal(await h.db.orderChange.count({where:{orderId:order.id,leg:'RETURN'}}),0);
 });
});

for(const disposition of ['RESTORE_MAINCAR','END_SUBSCRIPTION'] as const){
 test('confirmed provider replacement uses its actual '+disposition+' physical and legal chain',async(tctx)=>{
  await runScenarioJourney(tctx,disposition);
 });
}
test('paid customer scene executes both actual legs with one signed trip charge',async(t)=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',undefined,'CUSTOMER_SCENE');
});
