import test from 'node:test';
import assert from 'node:assert/strict';
import {custodyClock,assertActualDelivery,assertPriorCustody} from '../src/luxury-blindbox/custody-facts';

const deliveredAt=new Date('2026-12-11T06:40:23.000Z');
const day=24*60*60*1000;
const segment={id:'segment-a',startsAt:new Date(+deliveredAt-day),endsAt:new Date(+deliveredAt+50*day)};
const event={id:'handover-a',orderId:'order',customerId:'customer',vehicleId:'A',assignmentId:'assignment',actualAt:deliveredAt,
 status:'COMPLETED',completedAt:new Date(+deliveredAt+60000),type:'DELIVERY',executionMode:'ELECTRONIC',confirmationMode:'ONLINE_RECORD',readingKm:52};
const assignment={id:'assignment',orderId:'order',customerId:'customer',vehicleId:'A',deliveryHandoverId:'handover-a',startAt:deliveredAt,startReadingKm:52};
test('uses the completed actual handover instant and suppresses a rotation at the end of a segment',()=>{
 assert.doesNotThrow(()=>assertActualDelivery(event,assignment,segment,new Date(+deliveredAt+3*day)));
 assert.deepEqual(custodyClock(deliveredAt,segment.endsAt),{rotationDueAt:new Date(+deliveredAt+30*day),noticeDueAt:new Date(+deliveredAt+27*day)});
 assert.equal(custodyClock(deliveredAt,new Date(+deliveredAt+30*day)).noticeDueAt,null);
 for(const eventChange of [{status:'CUSTOMER_CONFIRMED'},{completedAt:null},{vehicleId:'B'},{actualAt:segment.endsAt},{readingKm:53}]){
  assert.throws(()=>assertActualDelivery({...event,...eventChange},assignment,segment,new Date(+deliveredAt+3*day)));
 }
});
test('requires real return of A before rotation to B; lawful delivery of A after B or a returned segment starts a fresh clock',()=>{
 const prior={id:'previous',vehicleId:'A',segmentReservationId:segment.id,returnedAt:deliveredAt,returnKind:'ROTATION'};
 assert.doesNotThrow(()=>assertPriorCustody(prior,'B',segment.id,'rotation:previous',deliveredAt));
 for(const [old,vehicle,source] of [[{...prior,returnedAt:null},'B','rotation:previous'],[prior,'A','rotation:previous'],[prior,'B','rotation:older'],
  [{...prior,returnedAt:new Date(+deliveredAt+1)},'B','rotation:previous']] as const)
  assert.throws(()=>assertPriorCustody(old,vehicle,segment.id,source,deliveredAt));
 assert.doesNotThrow(()=>assertPriorCustody({...prior,id:'next',vehicleId:'B'},'A',segment.id,'rotation:next',deliveredAt));
 assert.doesNotThrow(()=>assertPriorCustody({...prior,returnKind:'SEGMENT_RETURN'},'A','segment-b','reservation:segment-b',deliveredAt));
 assert.throws(()=>assertPriorCustody(prior,'A','segment-b','reservation:segment-b',deliveredAt));
});
