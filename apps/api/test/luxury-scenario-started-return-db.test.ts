import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {pendingReceiptSibling,expectRejectedMutation} from './luxury-scenario-receipt-siblings';
import {command} from './seven-module-journey-fixtures';
import {terminationReadiness} from '../src/orders/termination';
for(const offset of [-60000,60000]){
 test('actual scene collection '+(offset<0?'before':'after')+' expiry settles once against the same vehicle and custody event',async(t)=>{
  await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,customer,order,booking,ret,scene,endAt,physical,refreshTestIdentity})=>{
   const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}}),q=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
   await h.post('/customer/luxury/scenarios/'+b.id+'/confirm-return',{...command(b.revision),quoteId:q.id,commercialHash:q.commercialHash},customer);
   await expectRejectedMutation(db,tx=>tx.auditLog.create({data:{actorId:h.maker.id,actorType:'ADMIN',resourceType:'LuxuryScenarioBooking',resourceId:b.id,action:'SCENE_REPLACEMENT_NATURAL_EXPIRY',data:{source:{bookingId:b.id},sourceHash:'a'.repeat(64)}}}),/invalid provider replacement expiry source/i);
   const updated=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:b.id}});
   const opened=await h.post('/admin/luxury/scenarios/'+b.id+'/exception',command(updated.revision));
   const path='/admin/luxury/fulfillment-cases/'+opened.id;
   t.mock.timers.setTime(+endAt+60000);await refreshTestIdentity();
   const e=await h.proof(h.maker);
   const fact=await h.post(path+'/responsibilities',{...command(opened.revision),kind:'PLATFORM_RESTORE_DELAY',startAt:endAt.toISOString(),endAt:null,evidenceId:e.id});
   t.mock.timers.setTime(+b.serviceEndAt+offset);await refreshTestIdentity();
   const collected=await physical('SWAP_RETURN',ret.id,8350);
   assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),0);
   assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),1);
   t.mock.timers.setTime(+b.serviceEndAt+120000);await refreshTestIdentity();
   const input=command(fact.revision);
   {
    const corrections=await pendingReceiptSibling(h,ret,offset>0);
    await h.reject(path+'/natural-expiry',input,h.maker,'SCENE_RECEIPT_RECONCILIATION');
    assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),0);assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),1);
    await corrections.rejectRemaining();
   }
   const first=await h.post(path+'/natural-expiry',input);assert.deepEqual(await h.post(path+'/natural-expiry',input),first);
   await assert.rejects(db.serial(async(tx:any)=>{
    await tx.vehicleAssignment.update({where:{id:scene.id},data:{endReadingKm:8351}});
    const {terminalSceneCustody}=await import('../src/luxury-scenarios/terminal-return');
    await terminalSceneCustody(tx,await tx.order.findUniqueOrThrow({where:{id:order.id}}));
   }),(e:any)=>e.getResponse?.().error.code==='SCENE_TERMINAL_CUSTODY');
   const event=await db.swapReceiptEvent.findFirstOrThrow({where:{changeId:ret.id,previousEventId:null}}),current=await db.order.findUniqueOrThrow({where:{id:order.id}});
   const f=await db.luxuryExceptionFact.findUniqueOrThrow({where:{id:first.fact.id}});assert.equal(f.sourceJson.terminalReceipt.eventId,event.id);
   assert.equal(current.status,'SETTLING');assert.equal(current.currentAssignmentId,null);
   assert.equal(f.sourceJson.terminalReceipt.handoverId,collected.id);
   const projection=await h.get('/customer/luxury/scenarios/'+b.id,customer);assert.equal(projection.terminalReceipt.id,event.id);assert.equal(projection.terminalReceipt.terminalFactHash,f.sourceHash);
   assert.equal((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:b.id}})).finalHandoverId,null);
   assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),0);
   assert.equal(await db.swapReceiptEvent.count({where:{changeId:ret.id,previousEventId:null}}),1);assert.equal(await db.vehicleReceiptEvent.count({where:{orderId:order.id}}),0);
   assert.equal(await db.vehicleAssignment.count({where:{orderId:order.id}}),2);
   assert.equal(await db.handover.count({where:{changeId:ret.id}}),1);assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),1);
   const segments=await db.usageSegment.findMany({where:{assignmentId:scene.id,endHandoverId:collected.id}});
   assert.equal(segments.length,1);assert.equal(segments[0].endReadingKm-segments[0].startReadingKm,350);
   const legal=await terminationReadiness(db,current);assert.equal(legal.legalReady,true);assert.equal(legal.custody.id,event.id);
   assert.equal(+legal.custody.receivedAt,+event.receivedAt);
  },'CUSTOMER_SCENE',true);
 });
}
