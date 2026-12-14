import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';

test('R4 early collection holds until signed reduction is executed, then only shares the repriced component',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,booking,scene,startAt,physical,refreshTestIdentity})=>{
  const row=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:scene.vehicleId}});
  const ref={agreementVersionId:row.agreementVersionId,vehicleId:scene.vehicleId,assignmentId:scene.id};
  const read=async()=>(await h.get('/admin/partners/'+row.ownerId+'/scene-rent?'+new URLSearchParams(ref))).result;
  t.mock.timers.setTime(+startAt+2*86400000+60000);await refreshTestIdentity();
  await physical('RETURN',null,8050);
  assert.deepEqual(await read(),{state:'REVIEW'});
  const root='/luxury/subscriptions/'+order.id+'/scenes/'+booking.id+'/early-return-finance';
  const admin='/admin'+root;
  const proof=await h.proof(customer,'evidence',true);
  const maker=await h.staff('FINANCE','结算经办'),finance=await h.staff('FINANCE','独立复核');
  const body=(s:any)=>({revision:s.revision,sourceHash:s.sourceHash,idempotencyKey:crypto.randomUUID()});
  const proposed=await h.post(admin+'/propose',{...body(await h.get(admin)),performedTransportFen:0,evidenceFileIds:[proof.id]},maker);
  const confirmed=await h.post('/customer'+root+'/confirm',body(proposed.settlement),customer);
  t.mock.timers.setTime(+startAt+2*86400000+120000);
  const reviewed=await h.post(admin+'/review',body(confirmed.settlement),finance);
  assert.deepEqual(await read(),{state:'REVIEW'});
  const cmd=body(reviewed.settlement);
  const done=await h.post(admin+'/execute',cmd,maker);
  assert.deepEqual(await h.post(admin+'/execute',cmd,maker),done);
  assert.equal(done.settlement.status,'EXECUTED');
  const result=await read();assert.equal(result.state,'READY');
  const [line]=result.lines;
  assert.equal(line.days,7);assert.equal(line.chargedDays,3);
  assert.equal(line.reductionFen,320012);assert.equal(line.totalReductionFen,320012);
  assert.equal(line.basisFen,240009);assert.equal(line.partnerFen,182407);assert.equal(line.platformFen,57602);
  assert.equal(await db.refundObligation.count({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION',amount:320012}}),1);
  const {exerciseSceneStatement}=await import('./partner-base-statement-fixture');
  t.mock.timers.setTime(+startAt+35*86400000);await refreshTestIdentity();
  await exerciseSceneStatement(db,()=>h.get('/admin/partners/'+row.ownerId+'/scene-rent?'+new URLSearchParams(ref)));
 },'CUSTOMER_SCENE',false,7,true,false,{dailyRent:true,signedScene:true});
});
