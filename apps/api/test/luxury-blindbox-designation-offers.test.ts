import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {offerInput,releaseInput,ensureOfferWindow,offerSource,verifiedOffer,offerSummary,assertOfferHolds} from '../src/luxury-blindbox/designation-offer-state';
import {designatedAvailability,designatedPreview} from '../src/luxury-blindbox/designated-preview';
const now=new Date('2027-01-01T00:00Z'),startsAt=new Date('2027-01-02T00:00Z');
const expiresAt=new Date(+now+60000);
const hash='a'.repeat(64);
const parsed={revision:0,expiresAt:expiresAt.toISOString(),availabilityHash:hash,previewHash:hash,
 region:'OUTSIDE_OUTER_RING',distanceMeters:12600,distanceEvidenceId:'file',idempotencyKey:'12345678'};
test('only a precise reviewed quote can be held before the start, no free-form totals or model overrides',()=>{
 assert.ok(offerInput.safeParse(parsed).success);
 for(const change of [{extra:true},{days:4},{totalFen:0},{modelId:'replacement'},{previewHash:'a'},{distanceMeters:0},{distanceMeters:-1},{distanceMeters:1.1},{revision:1.5}]){
  assert.equal(offerInput.safeParse({...parsed,...change}).success,false);
 }
 assert.equal(releaseInput.safeParse({sourceHash:hash,revision:0,reason:' '}).success,false);
 assert.ok(releaseInput.safeParse({sourceHash:hash,revision:0,reason:'改期'}).success);
 assert.throws(()=>ensureOfferWindow(now,startsAt,now));
 assert.throws(()=>ensureOfferWindow(new Date(+startsAt+1),startsAt,now));
 ensureOfferWindow(startsAt,startsAt,now);
});
async function fixture(end=false,redraw=false){
 const segmentEndAt=new Date(+startsAt+(end?3:10)*86400000);
 const source={orderId:'o',contractId:'c',customerId:'z',custodyId:'cu',ownerId:'old',originalModelId:'b',vehicleId:'used',
  assignmentId:'as',deliveryHandoverId:'ha',segmentId:'seg',packageHash:hash,deliveredAt:now,segmentEndAt,rotationDeadline:segmentEndAt,
  scope:[{label:'B',key:'b',years:[{year:2021,modelId:'b'}]},{key:'c',label:'C',years:[{year:2020,modelId:'c'}]}],
  designatedScope:[{modelId:'a',label:'A',year:2022}]};
 const car=(id:string,modelId:string)=>({id,modelId,lessorId:'lessor',lessorName:'合成车行',agreementVersionId:'version',agreementHash:hash});
 const availability=await designatedAvailability(source,{startsAt,days:3},now,async w=>+w.startsAt===+startsAt?
  [car('target','a')]:[car('support',redraw?'c':'b'),car('spare','c')]);
 const input={...offerInput.parse(parsed),days:3,startsAt,modelId:'a',availabilityHash:availability.items[0].availabilityHash};
 const evidence={id:'file',sha256:hash};
 const preview=designatedPreview(availability,input,evidence);
 const d={id:'d',orderId:'o',customerId:'z',contractId:'c',sourceHash:hash,modelId:'a',startsAt,
  endsAt:new Date(preview.endsAt),custodyId:'cu',appId:'app'};
 const sourceData=offerSource(d as any,availability,{...input,previewHash:preview.sourceHash},evidence);
 const offer={...d,id:'offer',designationId:'d',revision:0,createdAt:now,expiresAt,source:sourceData,sourceHash:canonicalHash(sourceData),status:'HELD'} as any;
 const holds=sourceData.legs.map(l=>({id:l.holdId,orderId:'o',designationOfferId:'offer',vehicleId:l.stock.id,
  kind:'LUXURY_BLIND_BOX_DESIGNATION',capacityRole:l.role,expiresAt,status:'HELD'}));
 return {offer,holds};
}
test('paired outbound and return legs stay bound to exact inventory, no identities or evidence leak into public quote',async()=>{
 const {offer,holds}=await fixture();
 const s=verifiedOffer(offer);
 assert.deepEqual(s.legs.map(l=>l.role),['OUTBOUND','RETURN']);
 assert.equal(s.legs[1].startsAt,offer.endsAt.toISOString());
 assertOfferHolds(offer,holds);
 for(const changes of [{orderId:'foreign'},{vehicleId:'other'},{status:'RELEASED'},{expiresAt:new Date(+expiresAt+1)},{capacityRole:'RETURN'},{kind:'LUXURY_BLIND_BOX'}]){
  assert.throws(()=>assertOfferHolds(offer,[{...holds[0],...changes},holds[1]]));
 }
 assert.throws(()=>assertOfferHolds(offer,holds.slice(1)));
 const view=offerSummary(offer,now);
 assert.equal(view.transportFen,9450);assert.equal(view.totalFen,389150);
 assert.ok(view.requiresB03);assert.equal(view.status,'HELD');assert.equal(view.canPay,false);
 assert.doesNotMatch(JSON.stringify(view),/vehicleId|target|agreement|evidence|customerId|lessorId|support|holdId|file|sha256/i);
 assert.equal(offerSummary(offer,expiresAt).status,'EXPIRED');
 assert.throws(()=>verifiedOffer({...offer,designationId:'next'}));
 assert.throws(()=>verifiedOffer({...offer,expiresAt:startsAt}));
 const altered=structuredClone(s);altered.quote.totalFen=1;
 assert.throws(()=>verifiedOffer({...offer,source:altered,sourceHash:canonicalHash(altered)}));
});
test('end of segment takes just one hold and pooled fallback never discloses a predetermined draw',async()=>{
 const end=await fixture(true);assertOfferHolds(end.offer,end.holds);
 assert.equal(end.holds.length,1);assert.equal(offerSummary(end.offer,now).returnKind,'END_SEGMENT');
 const redraw=await fixture(false,true);
 assert.equal(redraw.holds.length,2);assert.equal(offerSummary(redraw.offer,now).returnKind,'PACKAGE_REDRAW');
 assert.doesNotMatch(JSON.stringify(offerSummary(redraw.offer,now)),/spare|support/);
});
