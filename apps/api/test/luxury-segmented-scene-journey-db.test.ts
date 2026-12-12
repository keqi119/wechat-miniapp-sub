import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {command} from './seven-module-journey-fixtures';

test('segmented customer scene signs and funds exact current segment, ends with actual return and retains annual qualification',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'END_SEGMENT',undefined,'CUSTOMER_SCENE',false,3,true);
});

test('actual scene custody at segment expiry closes only that segment and remains verifiable before customer handover confirmation',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,booking,ret,endAt,physical,refreshTestIdentity})=>{
  const current=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}}),quote=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
  await h.post('/customer/luxury/scenarios/'+booking.id+'/confirm-return',{...command(current.revision),quoteId:quote.id,commercialHash:quote.commercialHash},customer);
  const booked=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}}),opened=await h.post('/admin/luxury/scenarios/'+booking.id+'/exception',command(booked.revision)),path='/admin/luxury/fulfillment-cases/'+opened.id;
  t.mock.timers.setTime(+endAt+60000);await refreshTestIdentity();const proof=await h.proof(h.maker);
  const fact=await h.post(path+'/responsibilities',{...command(opened.revision),kind:'PLATFORM_RESTORE_DELAY',startAt:endAt.toISOString(),endAt:null,evidenceId:proof.id});
  t.mock.timers.setTime(+booked.serviceEndAt+60000);await refreshTestIdentity();
  const collected=await physical('SWAP_RETURN',ret.id,8350),receipt=await db.swapReceiptEvent.findFirstOrThrow({where:{changeId:ret.id,previousEventId:null}});
  assert.equal(collected.status,'PUBLISHED');assert.equal(collected.confirmedAt,null);
  const input=command(fact.revision),finished=await h.post(path+'/natural-expiry',input);assert.deepEqual(await h.post(path+'/natural-expiry',input),finished);
  const orderNow=await db.order.findUniqueOrThrow({where:{id:order.id}}),segment=await db.luxuryServiceSegment.findUniqueOrThrow({where:{id:booked.termsSourceId}}),annual=await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}});
  assert.equal(orderNow.status,'ACTIVE');assert.equal(orderNow.currentAssignmentId,null);assert.equal(segment.status,'RETURNED');assert.equal(segment.returnHandoverId,collected.id);assert.equal(+segment.actualReturnAt,+receipt.receivedAt);assert.equal(annual.status,'PAUSED');assert.equal(annual.closedAt,null);assert.equal(segment.responsibilitySettlementRequired,true);assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),0);
  const {readCompletedSegmentCustody}=await import('../src/luxury-subscription/scene-return');const custody=await readCompletedSegmentCustody(db,orderNow,segment);assert.equal(custody.receiptId,receipt.id);assert.equal(custody.handoverId,collected.id);assert.equal(custody.readingKm,8350);
  assert.equal((await db.handover.findUniqueOrThrow({where:{id:collected.id}})).confirmedAt,null);
 },'CUSTOMER_SCENE',true,3,true);
});
test('segmented scene restores main car through verified swap chain without creating continuous service stages',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',undefined,'CUSTOMER_SCENE',false,3,true,true);
});
test('early actual scene return cancels only unstarted restoration and preserves annual responsibility for fee review',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,booking,ret,startAt,physical,refreshTestIdentity})=>{
  assert.ok(ret);t.mock.timers.setTime(+startAt+86400000+60000);await refreshTestIdentity();
  const returned=await physical('RETURN',null,8050),annual=await h.get('/customer/luxury/subscriptions/'+order.id,customer);
  assert.equal(annual.status,'PAUSED');assert.equal(annual.usedMonths,1);assert.equal(annual.segments[0].returnHandoverId,returned.id);assert.equal(annual.segments[0].responsibilitySettlementRequired,true);
  const closed=await db.orderChange.findUniqueOrThrow({where:{id:ret.id}});assert.equal(closed.status,'CANCELLED');assert.equal(closed.returnHandoverId,null);assert.equal(closed.deliveryHandoverId,null);
  const scene=await h.get('/customer/luxury/scenarios/'+booking.id,customer);assert.equal(scene.earlyReturnFinanceAvailable,true);assert.ok(scene.closedAt);assert.equal((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).finalHandoverId,returned.id);
  const review=await h.get('/customer/luxury/subscriptions/'+order.id+'/scenes/'+booking.id+'/early-return-finance',customer);assert.equal(review.orderId,order.id);assert.equal(review.bookingId,booking.id);
  assert.equal(await db.returnSettlement.count({where:{orderId:order.id}}),0);
 },'CUSTOMER_SCENE',false,5,true);
});
