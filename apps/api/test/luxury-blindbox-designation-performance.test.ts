import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {quoteDesignatedVehicle} from '../src/luxury-blindbox/designated-price';
import {assessUsage,performanceInput,type PerformanceFacts} from '../src/luxury-blindbox/designation-performance';

const day=86400000,start=Date.parse('2027-04-01T03:00:00Z');
const quote=quoteDesignatedVehicle({termsSourceId:'terms',distanceEvidenceId:'file',region:'OUTSIDE_OUTER_RING',distanceMeters:12600,
 days:7,startAt:start,segmentStartAt:start-day,segmentEndAt:start+80*day});
const lines=[{key:'rent',amountFen:699300},{key:'service',amountFen:80000},{key:'transport',amountFen:9450}];
function source(duration:number):PerformanceFacts{
 return {checkoutId:'paid',assignmentId:'assigned',deliveredAt:new Date(start).toISOString(),returnedAt:new Date(start+duration).toISOString(),
  deliveryId:'drive',returnId:'returned',deliveryHash:'a'.repeat(64),returnHash:'b'.repeat(64)};
}
function scenario(duration:number,changes:Record<string,unknown>={}){
 const fact=source(duration);
 const command=performanceInput.parse({
  revision:0,reason:'依交接记录核算',idempotencyKey:'local-test',cause:'CUSTOMER_EARLY',handoverHash:canonicalHash(fact),
  shareEvidence:true,performedTransportFen:4200,transportEvidenceId:'proof',...changes,
 });
 return assessUsage(command,fact,quote,quote.quoteHash,lines,quote.totalFen);
}
test('voluntary early returns use actual time, three-day floor, once-only service and performed transport',()=>{
 for(const [duration,expected] of [[1,3],[3*day,3],[3*day+1,4],[4*day,4],[7*day-1,7]]){
  const m=scenario(duration);
  assert.equal(m.usage.days,expected);
  assert.equal(m.costFen,expected*99900+80000+4200);
  assert.equal(m.refundFen,quote.totalFen-m.costFen);
  assert.deepEqual(m.lines.map(l=>l.refundFen),[(7-expected)*99900,0,5250]);
 }
});
test('on-time and later returns only settle prepaid amounts, no implicit late fee',()=>{
 for(const duration of [7*day,7*day+7200000]){
  const m=scenario(duration,{cause:'ORDINARY',performedTransportFen:9450});
  assert.equal(m.refundFen,0);assert.equal(m.usage.days,7);
  assert.throws(()=>scenario(duration));
 }
 assert.throws(()=>scenario(day,{cause:'ORDINARY'}));
});
test('changed proof, duplicate or missing evidence, charges above cap and client overrides fail closed',()=>{
 for(const bad of [{handoverHash:'a'.repeat(64)},{transportEvidenceId:null},{transportEvidenceId:undefined},{performedTransportFen:9451},
  {performedTransportFen:-1},{performedTransportFen:1.1},{days:0},{adjustedRentFen:0},{cause:'CUSTOMER'},{cause:'UNAPPLIED'}])
  assert.throws(()=>scenario(day,bad));
 assert.throws(()=>scenario(0));
});
test('supplier and statutory relief require separate evidence and cannot increase any line',()=>{
 const exception={cause:'SUPPLIER_ADJUSTMENT',adjustedRentFen:10000,adjustedServiceFen:0,adjustmentEvidenceId:'separate'};
 const m=scenario(day,exception);
 assert.equal(m.refundFen,quote.totalFen-14200);
 assert.equal(m.usage.days,null);
 assert.equal(scenario(day,{...exception,cause:'LEGAL_ADJUSTMENT'}).refundFen,m.refundFen);
 for(const bad of [{adjustedRentFen:699301},{adjustedServiceFen:80001},{adjustmentEvidenceId:'proof'},{adjustmentEvidenceId:undefined}])
  assert.throws(()=>scenario(day,{...exception,...bad}));
});
