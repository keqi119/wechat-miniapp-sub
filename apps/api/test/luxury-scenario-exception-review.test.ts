import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRemedyTimeline} from '../src/luxury-scenarios/exception-timeline';
import {signingOutcomeResolved,verifiedSwapReceipt,requireDeferralSource,recoveryAcceptance} from '../src/luxury-scenarios/exception-evidence';
const H=3600000,T=12*H,expiry=T+60*H;
const base:any={reason:'CUSTOMER_SCENE',policyVersion:'LUXURY_SCENE_V1',ruleHash:'rule',effectiveReturnAt:T,effectiveReturnSourceId:'q',serviceEndAt:expiry,serviceEndSourceId:'stage',returnDisposition:'RESTORE_MAINCAR',actualReturnAt:null,asOf:expiry+3*H,mainMonthlyFen:4499900,occupiedMonthlyFen:4500000,dailyUpgradeFen:2400,graceUsedMs:0,segments:[]};
test('late signed extension preserves accrued liability, one grace and signed END disposition',()=>{
 const amended={at:T+2*H,returnAt:expiry,sourceId:'signed',dailyUpgradeFen:2400,chargeStartAt:T+2*H};
 const late={kind:'CUSTOMER_LATE',startAt:T,endAt:expiry+H,evidenceId:'proof'};
 const c=calculateRemedyTimeline({...base,segments:[late]},[amended],[]);
 assert.deepEqual(c.lines.map(l=>[l.kind,l.startAt,l.endAt]),[['LATE_SURCHARGE',T+H,T+2*H],['CONTINUED_UPGRADE',T+H,T+2*H],['LATE_SURCHARGE',expiry,expiry+H],['OCCUPIED_RENT',expiry,expiry+H]]);
 assert.equal(c.effectiveReturnSourceId,'signed');assert.equal(c.stopSource,'NATURAL_EXPIRY');
 const delay={...late,kind:'PLATFORM_RESTORE_DELAY'};
 const during=calculateRemedyTimeline({...base,asOf:T+4*H,segments:[{...delay,endAt:T+4*H}]},[amended],[]);
 assert.equal(during.lines.length,2);assert.equal(during.lines[0].endAt,T+2*H);
});
test('temporary custody across expiry charges its own price and none for platform refusal',()=>{
 const t={acceptedAt:expiry-H,deliveredAt:expiry-H,endedAt:null,monthlyFen:7200000,acceptanceId:'customer',deliveryId:'handover'};
 const first={kind:'CUSTOMER_LATE',startAt:expiry-H,endAt:expiry+H,evidenceId:'a'};
 const c=calculateRemedyTimeline({...base,actualReturnAt:expiry-H,segments:[first,{...first,kind:'PLATFORM_CANNOT_RECEIVE',startAt:expiry+H,endAt:expiry+2*H}]},[],[t]);
 assert.equal(c.lines.find(l=>l.kind==='OCCUPIED_RENT')?.displayFen,10000);assert.equal(c.graceUsedMs,H);
});
test('approved unprojected receipt blocks reuse of earlier physical source',async()=>{
 const tx={swapReceiptEvent:{findMany:async()=>[{id:'new',previousEventId:'old'},{id:'old'}]},swapReceiptReview:{findMany:async()=>[{eventId:'new',disposition:'REQUIRES_FINANCIAL_REVIEW'}]}};
 await assert.rejects(verifiedSwapReceipt(tx,'return'));
});
test('attempted and locally withdrawn signature waits for verified channel closure',()=>{
 const c={status:'REJECTED',electronicTask:{status:'WITHDRAWN',withdrawnAt:new Date(),stopStatus:'NEEDS_REVIEW',parties:[{attemptedAt:new Date()}]}};
 assert.equal(signingOutcomeResolved(c),false);assert.equal(signingOutcomeResolved({...c,electronicTask:{...c.electronicTask,stopStatus:'PROVIDER_CLOSED'}}),true);
});
test('an operator notice cannot establish that this customer postponed handover',()=>{
 const scope={record:{id:'case'},booking:{id:'b',customerId:'c'},facts:[]};
 assert.throws(()=>requireDeferralSource(scope,{id:'notice',hash:'h'},10,20));
 const response={id:'decision',kind:'CUSTOMER_DEFERRED',actorId:'c',caseId:'case',sourceHash:'h',sourceJson:{bookingId:'b',startAt:10,endAt:20}};
 assert.equal(requireDeferralSource({...scope,facts:[response]},{id:'decision',hash:'h'},10,20),response);
 assert.throws(()=>requireDeferralSource({...scope,facts:[{...response,actorId:'o'}]},{id:'decision',hash:'h'},10,20));
});
test('recovery needs an explicit hash of the actual paid compensation',()=>{
 const r={customerId:'c',sourceHash:'source',totalAmountFen:100,recoveryLines:[],recoveryHash:'hash'};
 assert.throws(()=>recoveryAcceptance(r,undefined));assert.throws(()=>recoveryAcceptance(r,'stale'));
 assert.equal(recoveryAcceptance(r,'hash')?.totalAmountFen,100);assert.equal(recoveryAcceptance({...r,totalAmountFen:0},undefined),null);
});
