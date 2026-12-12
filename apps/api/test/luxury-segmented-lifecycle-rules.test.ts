import {test} from 'node:test';
import assert from 'node:assert/strict';
import {annualExpiry,segmentCalendar,segmentCapacity,validateSegmentReservation,chargedServiceMonths,isSegmentedOrder} from '../src/luxury-subscription/rules';

test('annual expiry is tied to contract effective time, including leap day and Shanghai time',()=>{
 assert.equal(annualExpiry(new Date('2028-02-29T15:30:00+08:00')).toISOString(),'2029-02-28T07:30:00.000Z');
 assert.equal(annualExpiry(new Date('2026-12-31T23:59:00+08:00')).toISOString(),'2027-12-31T15:59:00.000Z');
});
test('each segment has its own complete month anchor with stable end-of-month behavior',()=>{
 assert.deepEqual(segmentCalendar('2027-01-31',3).map(p=>[p.startDay,p.endDayExclusive]),[['2027-01-31','2027-02-28'],['2027-02-28','2027-03-31'],['2027-03-31','2027-04-30']]);
 assert.equal(segmentCalendar('2027-06-10',1)[0].endDayExclusive,'2027-07-10');
 for(const count of [0,1.5,13])assert.throws(()=>segmentCalendar('2027-01-01',count));
});
test('used and reserved capacity remain distinct, cancelled segments restore capacity',()=>{
 assert.deepEqual(segmentCapacity(6,[{status:'RETURNED',months:2,chargedMonths:1},{status:'CANCELLED',months:2},{status:'CONFIRMED',months:2}]),{usedMonths:1,reservedMonths:2,remainingMonths:3});
 assert.throws(()=>segmentCapacity(3,[{status:'ACTIVE',months:4}]));
});
test('voluntary short return consumes the started whole service month, boundary has no duplicate month',()=>{
 const rows=segmentCalendar('2027-01-31',3);
 assert.equal(chargedServiceMonths(rows,new Date('2027-02-02T10:00:00+08:00')),1);
 assert.equal(chargedServiceMonths(rows,new Date('2027-02-28T00:00:00+08:00')),1);
 assert.equal(chargedServiceMonths(rows,new Date('2027-02-28T00:01:00+08:00')),2);
 assert.equal(chargedServiceMonths(rows,new Date('2027-06-01T10:00:00+08:00')),3);
});
test('reservation requires calendar lead time, available duration and annual end, including active overlaps',()=>{
 const sub={contractEffectiveAt:new Date('2026-12-01T00:00:00+08:00'),validUntil:new Date('2027-12-01T00:00:00+08:00'),availableMonths:3,status:'PAUSED',closedAt:null};
 const now=new Date('2026-12-03T10:00:00+08:00');
 assert.equal(validateSegmentReservation(sub,[],'2026-12-08',1,now,false).length,1);
 assert.throws(()=>validateSegmentReservation(sub,[],'2026-12-04',1,now,false));
 assert.throws(()=>validateSegmentReservation(sub,[],'2026-12-08',1,now,true));
 assert.throws(()=>validateSegmentReservation(sub,[],'2027-11-02',1,now,false));
 assert.throws(()=>validateSegmentReservation(sub,[{status:'ACTIVE',months:1,startDate:new Date('2026-12-01'),endDate:new Date('2027-01-01')}],'2026-12-08',1,now,false));
 assert.throws(()=>validateSegmentReservation({...sub,status:'TERMINATED',closedAt:now},[],'2026-12-08',1,now,false));
});
test('new rule is identified from frozen schema, never from business name alone',()=>{
 assert.equal(isSegmentedOrder({businessKind:'LUXURY_MAINCAR',finalPlanSnapshot:{mainCarSnapshot:{schema:'LUXURY_MAINCAR_SEGMENTED_V1'}}}),true);
 assert.equal(isSegmentedOrder({businessKind:'LUXURY_MAINCAR',finalPlanSnapshot:{mainCarSnapshot:{schema:'LUXURY_MAINCAR_V1'}}}),false);
});
