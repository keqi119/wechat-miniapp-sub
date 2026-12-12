import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
 quoteDesignatedVehicle,settleDesignatedEarlyReturn,type DesignatedQuoteInput,
} from '../src/luxury-blindbox/designated-price';

const hour=3_600_000,day=24*hour;
const startAt=Date.parse('2026-12-10T10:00:00+08:00');
const terms:DesignatedQuoteInput={
 termsSourceId:'terms-version-1',segmentStartAt:startAt-day,segmentEndAt:startAt+14*day,startAt,days:7,
 region:'INSIDE_OUTER_RING',distanceMeters:0,distanceEvidenceId:'distance-proof-1',
};
const seven=()=>quoteDesignatedVehicle(terms);

test('a complete seven-day designation quotes ¥6,993, a single ¥800 fee and independent transport',()=>{
 const inside=seven();
 assert.equal(inside.endAt,startAt+7*day);
 assert.equal(inside.designatedFeeFen,699300);
 assert.equal(inside.serviceFeeFen,80000);
 assert.equal(inside.transportFen,0);
 assert.equal(inside.totalFen,779300);
 assert.equal(inside.returnDisposition,'RESTORE_PACKAGE');
 const outside=quoteDesignatedVehicle({...terms,region:'OUTSIDE_OUTER_RING',distanceMeters:100000});
 assert.equal(outside.transportFen,75000);
 assert.equal(outside.totalFen,854300);
 assert.equal(quoteDesignatedVehicle({...terms,region:'OUTSIDE_OUTER_RING',distanceMeters:1234}).transportFen,926);
 assert.equal(quoteDesignatedVehicle({...terms,distanceMeters:100000}).transportFen,0);
});

test('accepts the inclusive 3–14 day count and exact segment end, rejects partial days and out-of-segment windows',()=>{
 const exact=quoteDesignatedVehicle({...terms,days:14});
 assert.equal(exact.returnDisposition,'END_SEGMENT');
 assert.equal(exact.endAt,terms.segmentEndAt);
 assert.equal(quoteDesignatedVehicle({...terms,days:3}).endAt,startAt+3*day);
 for(const days of [2,3.5,15])assert.throws(()=>quoteDesignatedVehicle({...terms,days}),RangeError);
 assert.throws(()=>quoteDesignatedVehicle({...terms,startAt:terms.segmentStartAt-1}),RangeError);
 assert.throws(()=>quoteDesignatedVehicle({...terms,segmentEndAt:startAt+7*day-1}),RangeError);
 assert.throws(()=>quoteDesignatedVehicle({...terms,distanceMeters:99.5}),RangeError);
 assert.throws(()=>quoteDesignatedVehicle({...terms,distanceEvidenceId:''}),TypeError);
});

test('confirmed early return bills at least three days, rounds up an occupied partial day and refunds the difference',()=>{
 const quote=seven();
 const settle=(actualReturnAt:number)=>settleDesignatedEarlyReturn({
  quote,expectedQuoteHash:quote.quoteHash,actualStartAt:startAt,actualReturnAt,performedTransportFen:0,
 });
 const afterTwo=settle(startAt+2*day);
 assert.equal(afterTwo.chargeDays,3);
 assert.equal(afterTwo.designatedFeeFen,299700);
 assert.equal(afterTwo.serviceFeeFen,80000);
 assert.equal(afterTwo.totalFen,379700);
 assert.equal(afterTwo.refundFen,399600);
 assert.equal(settle(startAt+3*day+hour).chargeDays,4);
 assert.throws(()=>settle(quote.endAt),RangeError);
 assert.throws(()=>settle(startAt),RangeError);
});

test('transport and actual occupied days are capped at the trusted quote and amendments fail verification',()=>{
 const quote=quoteDesignatedVehicle({...terms,region:'OUTSIDE_OUTER_RING',distanceMeters:100000});
 const facts={quote,expectedQuoteHash:quote.quoteHash,actualStartAt:startAt-2*day,actualReturnAt:startAt+6*day,performedTransportFen:100000};
 const settled=settleDesignatedEarlyReturn(facts);
 assert.equal(settled.chargeDays,7);
 assert.equal(settled.transportFen,75000);
 assert.equal(settled.totalFen,quote.totalFen);
 assert.equal(settled.refundFen,0);
 assert.equal(settleDesignatedEarlyReturn({...facts,actualStartAt:startAt,actualReturnAt:startAt+2*day,performedTransportFen:20000}).transportFen,20000);
 assert.throws(()=>settleDesignatedEarlyReturn({...facts,expectedQuoteHash:'b'.repeat(64)}),/quote/);
 assert.throws(()=>settleDesignatedEarlyReturn({...facts,quote:{...quote,totalFen:80000}}),/quote/);
 const requoted=quoteDesignatedVehicle({...terms,distanceEvidenceId:'another-verified-route'});
 assert.throws(()=>settleDesignatedEarlyReturn({...facts,quote:requoted}),/quote/);
});
