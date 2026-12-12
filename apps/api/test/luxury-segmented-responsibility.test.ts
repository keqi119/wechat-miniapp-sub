import test from 'node:test';
import assert from 'node:assert/strict';
import {responsibilityProposal,ordinaryResponsibilityAmounts,ordinaryReturnFacts} from '../src/luxury-subscription/responsibility-policy';

const input={revision:2,sourceHash:'a'.repeat(64),idempotencyKey:'responsibility-1',chargedMonths:0,compensationAmount:35000,basis:'核验出租方未实际履行情况及协商处理依据',evidenceFileIds:['proof'],reductions:[{billId:'b1',amount:100000,commitmentCreditAmount:0},{billId:'b2',amount:100000,commitmentCreditAmount:0}]};
const physical={months:2,startedMonths:1,reason:'PROVIDER_FAULT'},bills=[{id:'b1',amount:100000},{id:'b2',amount:100000}];
test('responsibility requires explicit supported amounts and consumption instead of voluntary defaults',()=>{
 assert.equal(responsibilityProposal.safeParse({...input,chargedMonths:undefined}).success,false);
 assert.equal(responsibilityProposal.safeParse({...input,compensationAmount:undefined}).success,false);
 assert.deepEqual(ordinaryResponsibilityAmounts(physical,bills,input),{chargedMonths:0,originalRentAmount:200000,rentReductionAmount:200000,retainedRentAmount:0,compensationAmount:35000,commitmentCreditAmount:0});
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,bills,{...input,chargedMonths:2}));
 assert.throws(()=>ordinaryResponsibilityAmounts({...physical,reason:'CUSTOMER_VOLUNTARY'},bills,input));
});
test('only explicit credit for a consumed responsibility month satisfies minimum commitment',()=>{
 const reductions=[{billId:'b1',amount:50000,commitmentCreditAmount:50000},{billId:'b2',amount:100000,commitmentCreditAmount:0}];
 assert.equal(ordinaryResponsibilityAmounts(physical,bills,{...input,chargedMonths:1,reductions}).commitmentCreditAmount,50000);
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,bills,{...input,chargedMonths:0,reductions}));
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,bills,{...input,chargedMonths:1,reductions:[reductions[0],{...reductions[1],commitmentCreditAmount:1}]}));
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,bills,{...input,chargedMonths:1,reductions:[{...reductions[0],commitmentCreditAmount:50001},reductions[1]]}));
 assert.equal(responsibilityProposal.safeParse({...input,reductions:[{billId:'b1',amount:0},{billId:'b2',amount:0}]}).success,false);
});
test('responsibility cannot waive unrelated bills, duplicate reductions, or exceed original receivables',()=>{
 for(const reductions of [[{billId:'other',amount:1}],[{billId:'b1',amount:1},{billId:'b1',amount:1}],[{billId:'b1',amount:100001},{billId:'b2',amount:0}],[{billId:'b1',amount:1}]])assert.throws(()=>ordinaryResponsibilityAmounts(physical,bills,{...input,reductions}));
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,[{id:'b1',amount:2147483647},{id:'b2',amount:1}],{...input,reductions:[{billId:'b1',amount:0},{billId:'b2',amount:0}]}));
});
test('ordinary responsibility freezes exact completed return and excludes scene custody',()=>{
 const at=new Date('2026-12-07T08:00:00Z'),start=new Date('2026-12-04T08:00:00Z');
 const order={id:'o',customerId:'c'},segment={id:'s',orderId:'o',customerId:'c',status:'RETURNED',snapshotHash:'segment',months:2,startDate:new Date('2026-12-04'),actualDeliveryAt:start,actualReturnAt:at,deliveryHandoverId:'d',returnHandoverId:'r'};
 const delivery={id:'d',orderId:'o',customerId:'c',luxurySegmentId:'s',status:'COMPLETED',type:'DELIVERY',actualAt:start,assignmentId:'a',vehicleId:'v',readingKm:5,manifestHash:'dm'};
 const h={id:'r',orderId:'o',customerId:'c',luxurySegmentId:'s',status:'COMPLETED',type:'RETURN',actualAt:at,assignmentId:'a',vehicleId:'v',readingKm:10,manifestHash:'rm',segmentReturnReason:'PROVIDER_FAULT'};
 const assignment={id:'a',orderId:'o',customerId:'c',vehicleId:'v',status:'CLOSED',deliveryHandoverId:'d',returnHandoverId:'r',startAt:start,endAt:at,startReadingKm:5,endReadingKm:10};
 const receipt={id:'receipt',orderId:'o',handoverId:'r',assignmentId:'a',vehicleId:'v',receivedAt:at,readingKm:10,factHash:'receiptHash',revision:1};
 const result=ordinaryReturnFacts(order,segment,delivery,h,assignment,receipt);
 assert.equal(result.startedMonths,1);assert.equal(result.returnReceiptId,'receipt');
 for(const [target,changes] of [['h',{status:'PUBLISHED'}],['h',{luxurySegmentId:'old'}],['assignment',{changeId:'scene'}],['receipt',{assignmentId:'old'}],['receipt',{readingKm:9}],['delivery',{actualAt:new Date(+start-1)}]] as const){const values:any={delivery,h,assignment,receipt};values[target]={...values[target],...changes};assert.throws(()=>ordinaryReturnFacts(order,segment,values.delivery,values.h,values.assignment,values.receipt));}
});
