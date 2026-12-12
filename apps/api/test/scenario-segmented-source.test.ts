import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {quoteScenario} from '../src/luxury-scenarios/pricing';
import {segmentedSceneSource} from '../src/luxury-scenarios/service-source';
import {scenarioFinalReturnFacts} from '../src/luxury-scenarios/early-return-source';
import {calculateScenarioException} from '../src/luxury-scenarios/exception-policy';
import {calculateRemedyTimeline} from '../src/luxury-scenarios/exception-timeline';

test('segment end uses END_SEGMENT and retains historical continuous disposition',()=>{
 const input={reason:'CUSTOMER_SCENE' as const,days:3,startAt:1000000000,endAt:1259200000,serviceEndAt:1259200000,termsSourceId:'segment-2',mainMonthlyFen:1000000,sceneMonthlyFen:1100000,region:'INSIDE_OUTER_RING' as const,distanceMeters:0,distanceEvidenceId:'e'};
 assert.equal(quoteScenario({...input,serviceScope:'SEGMENT'}).returnDisposition,'END_SEGMENT');
 assert.equal(quoteScenario(input).returnDisposition,'END_SUBSCRIPTION');
 assert.equal(quoteScenario({...input,serviceScope:'SEGMENT',serviceEndAt:input.endAt+86400000}).returnDisposition,'RESTORE_MAINCAR');
});
test('normal and early segment returns freeze exact physical custody without closing annual terms',()=>{
 const at=new Date('2027-02-05T09:00:00Z'),assignment={id:'a',orderId:'o',customerId:'c',status:'CLOSED',returnHandoverId:'h',deliveryHandoverId:'delivered',vehicleId:'v',startAt:new Date('2027-02-01T09:00:00Z'),endAt:at,endReadingKm:200};
 const src={order:{id:'o',customerId:'c'},booking:{id:'b',termsSourceId:'seg'},q:{id:'q',commercialHash:'quoted'},s:{serviceScope:'SEGMENT',startAt:'2027-02-01T09:00:00Z',endAt:'2027-02-08T09:00:00Z',price:{dailyUpgradeFen:5000,transportFen:0,totalFen:115000}}};
 const segment={id:'seg',status:'RETURNED',returnHandoverId:'h',actualReturnAt:at,snapshotHash:'original-segment'},h={id:'h',orderId:'o',customerId:'c',luxurySegmentId:'seg',assignmentId:'a',vehicleId:'v',status:'COMPLETED',type:'RETURN',actualAt:at,readingKm:200},receipt={id:'r',handoverId:'h',assignmentId:'a',vehicleId:'v',receivedAt:at,readingKm:200,factHash:'receipt'};
 const f=scenarioFinalReturnFacts(src,segment,assignment,h,receipt);
 assert.equal(f.segmentHash,'original-segment');assert.equal(f.confirmedDays,7);assert.equal(f.actualReturnAt,+at);assert.equal(f.confirmedTotalFen,115000);
 assert.throws(()=>scenarioFinalReturnFacts(src,segment,assignment,{...h,luxurySegmentId:'another'},receipt));
 assert.throws(()=>scenarioFinalReturnFacts(src,segment,{...assignment,customerId:'other'},h,receipt));
 assert.throws(()=>scenarioFinalReturnFacts(src,segment,assignment,h,{...receipt,readingKm:201}));
 assert.throws(()=>scenarioFinalReturnFacts(src,{...segment,status:'ACTIVE'},assignment,h,receipt));
});
test('END_SEGMENT has no restoration obligation and extension retains segment semantics',()=>{
 const day=86400000,base={reason:'CUSTOMER_SCENE' as const,policyVersion:'LUXURY_SCENE_V1' as const,serviceScope:'SEGMENT' as const,effectiveReturnAt:10*day,effectiveReturnSourceId:'q',serviceEndAt:10*day,serviceEndSourceId:'seg',returnDisposition:'END_SEGMENT' as const,actualReturnAt:11*day,asOf:11*day,mainMonthlyFen:1000000,occupiedMonthlyFen:1000000,dailyUpgradeFen:5000,ruleHash:'frozen',graceUsedMs:0,segments:[]};
 assert.equal(calculateScenarioException(base).stopSource,'NATURAL_EXPIRY');
 assert.throws(()=>calculateScenarioException({...base,segments:[{kind:'PLATFORM_RESTORE_DELAY',startAt:10*day,endAt:11*day,evidenceId:'invalid-restoration'}]}));
 const extended=calculateRemedyTimeline({...base,effectiveReturnAt:9*day,returnDisposition:'RESTORE_MAINCAR'},[{at:9*day,returnAt:10*day,sourceId:'signed',dailyUpgradeFen:5000,chargeStartAt:9*day}],[]);
 assert.equal(extended.effectiveReturnSourceId,'signed');assert.equal(extended.netFen,0);
});
test('annual segment scene source needs exact immutable scope and actual delivery',()=>{
 const order={id:'o',customerId:'c'},sub={id:'annual',orderId:'o',customerId:'c',snapshotHash:'annual-hash',monthlyFeeAmount:1000000};
 const snapshot={schema:'LUXURY_SERVICE_SEGMENT_V1',subscriptionSnapshotHash:sub.snapshotHash,monthlyFeeAmount:1000000,startDate:'2027-02-01',endDate:'2027-03-01',months:1,vehicleId:'v'};
 const segment={id:'segment-2',subscriptionId:sub.id,orderId:'o',customerId:'c',snapshot,snapshotHash:canonicalHash(snapshot),months:1,startDate:new Date('2027-02-01'),endDate:new Date('2027-03-01'),status:'ACTIVE',vehicleId:'v',deliveryHandoverId:'h',actualDeliveryAt:new Date('2027-02-01T01:00:00Z')};
 const h={id:'h',orderId:'o',customerId:'c',luxurySegmentId:segment.id,type:'DELIVERY',vehicleId:'v',status:'COMPLETED',completedAt:new Date(),actualAt:segment.actualDeliveryAt,assignmentId:'a',executionMode:'ELECTRONIC',confirmationMode:'ONLINE_RECORD'};
 assert.equal(segmentedSceneSource(order,sub,segment,h).snapshot.period.endDate,'2027-03-01');
 assert.throws(()=>segmentedSceneSource(order,sub,{...segment,customerId:'other'},h));
 assert.throws(()=>segmentedSceneSource(order,sub,segment,{...h,luxurySegmentId:'other'}));
 assert.throws(()=>segmentedSceneSource(order,sub,{...segment,snapshot:{...snapshot,months:2}},h));
 assert.throws(()=>segmentedSceneSource(order,sub,segment,{...h,status:'CUSTOMER_CONFIRMED'}));
});
