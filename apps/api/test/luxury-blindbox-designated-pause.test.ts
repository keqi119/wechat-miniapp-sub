import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertPriorCustody} from '../src/luxury-blindbox/custody-facts';
import {flexMillis} from '../src/luxury-blindbox/flex-policy';

const key='resume:'+'f'.repeat(64);
const last={id:'A',vehicleId:'A',returnKind:'EXCHANGE_RETURN',segmentReservationId:'original',returnedAt:new Date(1000)};
const returned={vehicleId:'B',assignmentId:null,count:1,returnedAt:new Date(3200)};
const at=new Date(3200+7*flexMillis.day);
const bridge={sourceKey:key,reservationId:'original',custodyId:'A',from:+at,until:+at+flexMillis.period};
const designated={vehicleId:'B',receivedAt:3200};

test('free first draw after a verified pause can reuse either historical VIN, including the returned designated car',()=>{
 for(const vehicle of ['A','B','C']){
  assert.doesNotThrow(()=>assertPriorCustody(last,vehicle,'original',key,at,returned,{...bridge,designated}));
 }
});

test('an exchange pause requires a matching physical return, segment, identifier and approved resume window',()=>{
 const verified={...bridge,designated};
 for(const head of [null,{...returned,count:0},{...returned,assignmentId:'active'},
  {...returned,vehicleId:'C'},{...returned,returnedAt:null},{...returned,returnedAt:new Date(3000)}]){
  assert.throws(()=>assertPriorCustody(last,'B','original',key,at,head,verified));
 }
 for(const proof of [bridge,{...verified,sourceKey:key+'x'},{...verified,custodyId:'C'},
  {...verified,from:+at+1},{...verified,until:+at},{...verified,reservationId:'other'}]){
  assert.throws(()=>assertPriorCustody(last,'A','original',key,at,returned,proof));
 }
 const invalid={...returned,returnedAt:new Date(500)};
 assert.throws(()=>assertPriorCustody(last,'A','original',key,at,invalid,{...bridge,designated:{...designated,receivedAt:500}}));
 assert.throws(()=>assertPriorCustody(last,'A','original',key,at,returned));
 assert.throws(()=>assertPriorCustody({...last,returnKind:'SEGMENT_RETURN'},'A','original',key,at,null,verified));
});
