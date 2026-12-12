import test from 'node:test';
import assert from 'node:assert/strict';
import {expectRejectedMutation} from './luxury-scenario-receipt-siblings';
import {prepareReplacement06} from './luxury-replacement-06-fixture';
import {command} from './seven-module-journey-fixtures';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {terminationReadiness} from '../src/orders/termination';
test('actual provider work-order replacement collected before expiry settles once without a customer compensation case',async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,customer,order,booking,scene,out,ret,physical,refreshTestIdentity})=>{
  const bid=booking.id,base='/admin/luxury/scenarios/'+bid,action=base+'/replacement-expiry';
  const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:bid}}),q=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
  await h.post('/customer/luxury/scenarios/'+bid+'/confirm-return',{...command(b.revision),quoteId:q.id,commercialHash:q.commercialHash},customer);
  const version=(await h.get(base)).revision;
  t.mock.timers.setTime(+b.serviceEndAt-60000);await refreshTestIdentity();
  const r=await physical('SWAP_RETURN',ret.id,8350);
  await h.reject(action,command(version),h.maker,'SCENE_EXPIRY_NOT_DUE');
  assert.ok(!(await h.get(base)).adminAvailableActions.includes('replacement-expiry'));
  const signing=await prepareReplacement06(h,customer,order);await signing.sign();
  t.mock.timers.setTime(+b.serviceEndAt+60000);await refreshTestIdentity();
  async function assertPendingSignature(){
   const detail=await h.get(base);assert.ok(!detail.adminAvailableActions.includes('replacement-expiry'));
   assert.ok(detail.adminBlockers.some((v:any)=>v.code==='SCENE_TERMINATION_SIGNATURE_PENDING'));
   await h.reject(action,command(version),h.maker,'SCENE_TERMINATION_SIGNATURE_PENDING');
   assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),0);
   assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),1);
   assert.equal((await db.vehicleAssignment.findUniqueOrThrow({where:{id:scene.id}})).status,'CLOSED');
  }
  await assertPendingSignature();await signing.withdraw();await assertPendingSignature();await signing.resolve();
  const {readScenario}=await import('../src/luxury-scenarios/views');
  const projection=await readScenario(db,bid);
  assert.deepEqual(projection.adminAvailableActions,['replacement-expiry'],JSON.stringify(projection.adminBlockers));
  assert.deepEqual((await h.get(base)).adminAvailableActions,projection.adminAvailableActions);
  const i=command(version),first=await h.post(action,i);assert.deepEqual(await h.post(action,i),first);
  const where={orderId:order.id},auditWhere={resourceId:bid,resourceType:'LuxuryScenarioBooking',action:'SCENE_REPLACEMENT_NATURAL_EXPIRY'};
  assert.equal(await db.auditLog.count({where:auditWhere}),1);
  const audit=await db.auditLog.findFirstOrThrow({where:auditWhere}),event=await db.swapReceiptEvent.findFirstOrThrow({where:{changeId:ret.id}});
  assert.equal(audit.data.source.terminalReceipt.eventId,event.id);assert.equal(audit.data.source.workOrder.id,b.workOrderId);assert.equal(audit.actorId,h.maker.id);
  assert.equal(await db.returnSettlement.count({where}),1);assert.equal(await db.vehicleAssignment.count({where}),2);
  const outboundFacts=await db.handover.findMany({where:{changeId:out.id},select:{type:true}});
  assert.deepEqual(outboundFacts.map((f:any)=>f.type).sort(),['SWAP_DELIVERY','SWAP_RETURN']);
  assert.deepEqual(await db.handover.findMany({where:{changeId:ret.id},select:{id:true,type:true}}),[{id:r.id,type:'SWAP_RETURN'}]);
  assert.equal(await db.vehicleReceiptEvent.count({where}),0);assert.equal(await db.luxuryFulfillmentCase.count({where:{bookingId:bid}}),0);
  assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),0);
  const seg=await db.usageSegment.findMany({where:{assignmentId:scene.id,endHandoverId:r.id}});assert.equal(seg.length,1);assert.equal(seg[0].endReadingKm-seg[0].startReadingKm,350);
  const view=await h.get('/customer/luxury/scenarios/'+bid,customer);
  assert.equal(view.terminalReceipt.id,event.id);assert.equal(view.effectiveReturnDisposition,'END_SUBSCRIPTION');assert.equal(view.adminAvailableActions,undefined);assert.equal(view.terminalReceipt.workOrder,undefined);
  const latest=await db.order.findUniqueOrThrow({where:{id:order.id}}),legal=await terminationReadiness(db,latest);
  assert.equal(latest.status,'SETTLING');assert.equal(legal.normalExpiry,true);assert.equal(+legal.custody.receivedAt,+event.receivedAt);
  const financial=await h.get('/customer/orders/'+order.id+'/termination',customer);
  assert.ok(financial.case.id);assert.equal(financial.settlementSource.legalBasis,'NORMAL_EXPIRY');assert.equal(financial.settlementSource.terminationId,null);assert.equal(financial.settlementSource.binding.terminationId,null);assert.equal(financial.settlementSource.amounts.compensationAmount,0);
  await expectRejectedMutation(db,tx=>tx.auditLog.update({where:{id:audit.id},data:{actorId:'altered'}}),/immutable provider replacement expiry source/i);
  await expectRejectedMutation(db,tx=>tx.auditLog.delete({where:{id:audit.id}}),/immutable provider replacement expiry source/i);
  await expectRejectedMutation(db,tx=>tx.auditLog.create({data:{...auditWhere,actorType:'ADMIN',actorId:h.maker.id,data:audit.data}}),/unique constraint|duplicate key/i);
 },'PROVIDER_REPLACEMENT',true);
});

test('provider natural expiry before the first 06 signature preserves the terminal and refund sources',async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,customer,order,booking,ret,physical,refreshTestIdentity})=>{
  const base='/admin/luxury/scenarios/'+booking.id,mine='/customer/orders/'+order.id;
  const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
  const q=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
  await h.post('/customer/luxury/scenarios/'+b.id+'/confirm-return',{...command(b.revision),quoteId:q.id,commercialHash:q.commercialHash},customer);
  const version=(await h.get(base)).revision;
  t.mock.timers.setTime(+b.serviceEndAt-60000);await refreshTestIdentity();
  await physical('SWAP_RETURN',ret.id,8350);
  const signing=await prepareReplacement06(h,customer,order);
  async function assertUnattempted(){
   const task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:signing.taskId},include:{parties:true}});
   assert.equal(task.uploadStatus,'UPLOADED');
   assert.equal(task.parties.length,3);
   assert.ok(task.parties.every((p:any)=>p.attemptedAt===null&&p.status==='PENDING'));
   assert.equal(await db.electronicSigningOperation.count({where:{taskId:task.id,kind:'SIGN'}}),0);
   assert.deepEqual(signing.channelCalls,['UPLOAD']);
  }
  await assertUnattempted();
  t.mock.timers.setTime(+b.serviceEndAt+60000);await refreshTestIdentity();
  const closed=await h.post(base+'/replacement-expiry',command(version));
  const before=await h.get(mine+'/termination',customer);
  assert.equal(before.custody.terminalFactHash,closed.terminalFactHash);
  assert.equal(before.settlementSource.legalBasis,'NORMAL_EXPIRY');
  assert.equal(before.settlementSource.terminationId,null);
  const refunds=await h.get(mine+'/refund-obligations',customer);
  assert.ok(refunds.dependencies.some((d:any)=>d.code==='EXIT_AMOUNT_CONFIRMATION_REQUIRED'&&d.sourceHash===before.settlementSource.hash));
  await assert.rejects(signing.sign(),(e:any)=>e.getResponse?.().error.code==='SCENE_REPLACEMENT_ALREADY_EXPIRED');
  await assertUnattempted();
  const after=await h.get(mine+'/termination',customer);
  assert.equal(after.case.effectiveAt,null);
  assert.deepEqual(after.custody,before.custody);
  assert.deepEqual(after.settlementSource,before.settlementSource);
  assert.deepEqual(await h.get(mine+'/refund-obligations',customer),refunds);
  const scene=await h.get(base);
  assert.equal(scene.terminalReceipt.terminalFactHash,closed.terminalFactHash);
 },'PROVIDER_REPLACEMENT',true);
});
