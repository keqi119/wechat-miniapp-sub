import test from 'node:test';
import assert from 'node:assert/strict';
import {flexRule,flexMillis,flexTerms} from '../src/luxury-blindbox/flex-policy';
import {drawPlan,initialMonths,requestedTerm,stockEnd} from '../src/luxury-blindbox/term-plan';
import {submitInitialBlindBoxInput} from '../src/luxury-blindbox/initial-input';
import {blindBoxInitialBills,type BlindBoxInitialQuote} from '../src/luxury-blindbox/initial-policy';
import {initialBlindBoxBillMatches} from '../src/luxury-blindbox/initial-payments';
import {blindBoxSupplyWindows} from '../src/luxury-blindbox/supply-cycles';
const r4='BLIND_BOX_R4',start=new Date('2028-01-31T03:00:00Z');
const metadata={monthlyFen:500000,depositFen:1000000};
const application={idempotencyKey:'draw-test-123456',requestedStartDate:'2028-01-31',poolVersionId:'pool',
 packageHash:'a'.repeat(64),consents:[{documentId:'luxuryApplication',version:1}]};
test('R5 customer selects one tier and a signed version, incompatible R4 fields are rejected',()=>{
 for(const subscriptionMonths of [3,6,12]){
  const request={...application,subscriptionMonths,ruleVersionId:flexRule};
  assert.equal(requestedTerm(flexRule,request),subscriptionMonths);
  assert.equal(submitInitialBlindBoxInput.safeParse(request).success,true);
  assert.throws(()=>requestedTerm(r4,request));
  assert.equal(submitInitialBlindBoxInput.safeParse({...request,segmentMonths:1}).success,false);
 }
 assert.throws(()=>requestedTerm(flexRule,{segmentMonths:3}));
 assert.throws(()=>requestedTerm(flexRule,{subscriptionMonths:5,ruleVersionId:flexRule}));
 assert.equal(requestedTerm(r4,{segmentMonths:2}),2);
});
test('only the first VIN cycle is reserved and the first month charged for all R5 terms',()=>{
 for(const segmentMonths of [3,6,12]){
  const source={...metadata,ruleVersionId:flexRule,segmentMonths};
  const plan=drawPlan(source,segmentMonths);
  assert.deepEqual(plan.subscription,flexTerms(segmentMonths));
  assert.equal(plan.segmentRentFen,500000);
  assert.equal(plan.totalFen,1500000);
  assert.equal(initialMonths(source,segmentMonths),1);
  const endsAt=stockEnd(start,flexRule,segmentMonths);
  assert.equal(+endsAt-+start,flexMillis.period);
  assert.equal(blindBoxSupplyWindows(flexRule,{startsAt:start,endsAt:new Date(+start+flexMillis.period*3)}).length,3);
  const quote={...source,...plan,expiresAt:start.toISOString()} as unknown as BlindBoxInitialQuote;
  const bills=blindBoxInitialBills(quote);
  assert.deepEqual(bills.map(b=>[b.sequence,b.amount]),[[0,1000000],[1,500000]]);
  assert.doesNotMatch(JSON.stringify(bills),/首段|全部付清/);
  const owner={orderId:'demo',customerId:'customer'};
  const ref={...owner,segmentMonths,packageSnapshot:source};
  const bill={...owner,...bills[1]!,serviceStageId:null,luxurySegmentId:null};
  assert.equal(initialBlindBoxBillMatches(ref,bill),true);
  assert.equal(initialBlindBoxBillMatches(ref,{...bill,sequence:2}),false);
  assert.equal(initialBlindBoxBillMatches(ref,{...bill,amount:500001}),false);
 }
});
test('R4 month-end clamping, multi-month invoices and original quote shape are preserved',()=>{
 const source={...metadata,ruleVersionId:r4,segmentMonths:2};
 assert.deepEqual(drawPlan(source,2),{segmentRentFen:1000000,totalFen:2000000,validityMonths:12});
 assert.equal(stockEnd(start,r4,2).toISOString(),'2028-03-31T03:00:00.000Z');
 const bills=blindBoxInitialBills({...source,expiresAt:start.toISOString()} as BlindBoxInitialQuote);
 assert.equal(bills.length,3);assert.match(bills[2]!.description,/全部付清/);
});
