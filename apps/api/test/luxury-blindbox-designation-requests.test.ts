import {test} from 'node:test';
import assert from 'node:assert/strict';
import {designatedAvailability,type DesignatedSource} from '../src/luxury-blindbox/designated-preview';
import {designationSubtotal,quoteDesignatedVehicle} from '../src/luxury-blindbox/designated-price';
import {designationInput,designationQuery,customerOptions,pickDesignation,publicState} from '../src/luxury-blindbox/designation-requests';

const now=new Date('2027-01-01T02:00Z'),startsAt=new Date('2027-01-02T02:00Z'),days=7;
const source:DesignatedSource={orderId:'order1',contractId:'contract1',customerId:'customer-private',ownerId:'owner-private',custodyId:'c1',
 vehicleId:'current',originalModelId:'a',assignmentId:'assignment',deliveryHandoverId:'delivery',segmentId:'seg',packageHash:'5'.repeat(64),
 deliveredAt:now,segmentEndAt:new Date('2027-03-01T00:00Z'),rotationDeadline:new Date('2027-01-31T02:00Z'),
 designatedScope:[{modelId:'a',label:'A',year:2023},{modelId:'b',label:'B',year:2025}],
 scope:[{key:'a',label:'A',years:[{modelId:'a',year:2023}]}]};
function availability(changed=false){
 return designatedAvailability(source,{startsAt,days},now,async window=>
  (+window.startsAt===+startsAt?[{id:'target-private',modelId:'b'},{id:'other-private',modelId:'a'}]:
   [{id:changed?'new-private':'return-private',modelId:'a'}]) as any);
}
test('B04 A pre-confirmation estimate is the same integer subtotal as the quote, without transport promise',()=>{
 for(const d of [3,7,14]){
  const q=quoteDesignatedVehicle({days:d,segmentStartAt:+now,segmentEndAt:+source.segmentEndAt,startAt:+startsAt,
   termsSourceId:'R4-designation',region:'OUTSIDE_OUTER_RING',distanceEvidenceId:'proof',distanceMeters:100000});
  const s=designationSubtotal(d);
  assert.deepEqual(s,{dailyFen:99900,designatedFeeFen:d*99900,serviceFeeFen:80000,subtotalFen:q.totalFen-75000});
 }
 for(const d of [-1,0,2,3.1,15,NaN,Infinity])assert.throws(()=>designationSubtotal(d));
});
test('only signed available models are returned, cross-package is labelled and no supply identities leak',async()=>{
 const response=customerOptions(await availability());
 assert.deepEqual(response.items.map(x=>[x.modelId,x.fromOriginalPool,x.returnKind]),[['a',true,'ORIGINAL_MODEL'],['b',false,'ORIGINAL_MODEL']]);
 assert.equal(response.canPay,false);assert.equal(response.locked,false);
 assert.doesNotMatch(JSON.stringify(response),/private|vehicleId|support|ownerId|customerId|contractId|packageHash|assignmentId/);
 assert.equal(response.subtotalFen,779300);
});
test('the submission fingerprint covers the requested time, car and return supply',async()=>{
 const a=await availability(),row=customerOptions(a).items[1];
 const body={custodyId:'c1',modelId:row.modelId,startsAt:startsAt.toISOString(),days,availabilityHash:row.availabilityHash,
  outboundLocation:'  甲地  ',returnLocation:'乙地',idempotencyKey:'r4-designation-1'};
 const input=designationInput.parse(body),proposal=pickDesignation(a,input);
 assert.equal(proposal.outboundLocation,'甲地');assert.equal(proposal.kind,'R4_DESIGNATION_REQUEST');assert.equal(proposal.modelId,'b');
 assert.equal(proposal.returnKind,'ORIGINAL_MODEL');
 for(const patch of [{custodyId:'c2'},{modelId:'a'},{days:3},{startsAt:now}])assert.throws(()=>pickDesignation(a,{...input,...patch}));
 const changed=await availability(true);assert.throws(()=>pickDesignation(changed,input));
 for(const patch of [{totalFen:0},{days:2},{days:15},{days:4.5},{outboundLocation:' '},{returnLocation:'a\0b'},{startsAt:'2027-01-02'}])
  assert.equal(designationInput.safeParse({...body,...patch}).success,false);
 assert.equal(designationQuery.safeParse({custodyId:'c1',startsAt:body.startsAt,days:'7',appId:'foreign'}).success,false);
});
test('unconfirmed request expires at departure, a completed decision is stable',()=>{
 assert.equal(publicState({status:'REQUESTED',startsAt},new Date(+startsAt-1)),'REQUESTED');
 assert.equal(publicState({status:'REQUESTED',startsAt},startsAt),'EXPIRED');
 for(const status of ['CANCELLED','DECLINED','CLOSED'])assert.equal(publicState({status,startsAt},startsAt),status);
});
