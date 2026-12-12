import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {factHash} from '../src/luxury-scenarios/exception-facts';
import {customerTerminationAmounts} from '../src/orders/termination-customer-amounts';

const order={id:'order',customerId:'customer',finalPlanSnapshot:{mainCarSnapshot:{schema:'LUXURY_MAINCAR_SEGMENTED_V1'}}};
const statement={hash:'immutable-statement',scenario:'ACTUAL_RETURN',confirmation:null,responses:{version:0,headId:null,openObjection:false}};
function fixture(overrides:any={}){
 const scope={orderId:order.id,customerId:order.customerId},source={schema:'LUXURY_FULFILLMENT_V1',...scope,caseId:'case',bookingId:'booking'};
 const entitlement={id:'settlement',...scope,caseId:'case',sourceJson:source,sourceHash:canonicalHash(source),status:'EXECUTED',calculationJson:{qualifiesForExit:true},...overrides.entitlement};
 const body={caseId:'case',revision:1,actorId:order.customerId,kind:'EXIT_REQUESTED',sourceJson:{settlementId:entitlement.id,settlementHash:entitlement.sourceHash,eligibilitySource:source,eligibilityHash:canonicalHash(source),remedies:['REFUND_UNPERFORMED_PREPAYMENT'],...overrides.exit}};
 const fact={id:'exit',...body,sourceHash:factHash(body)};
 const record={id:'case',bookingId:'booking',...scope,revision:1,facts:[fact],booking:{id:'booking',...scope,reason:'CUSTOMER_SCENE'},...overrides.record};
 return {luxuryFulfillmentCase:{findMany:async(q:any)=>{assert.deepEqual(q.where.orderId,order.id);assert.deepEqual(q.where.customerId,order.customerId);return overrides.none?[]:[record];}},luxurySettlement:{findFirst:async(q:any)=>{assert.equal(q.where.id,entitlement.id);assert.equal(q.where.caseId,'case');assert.equal(q.where.orderId,order.id);assert.equal(q.where.customerId,order.customerId);return entitlement;}},luxurySettlementLine:{count:async(q:any)=>{assert.equal(q.where.kind,'UNPERFORMED_SERVICE_REDUCTION');assert.equal(q.where.settlement.caseId,'case');return overrides.applied?1:0;}}};
}
test('ordinary annual closure hides the duplicate customer statement without changing legacy orders',async()=>{
 assert.deepEqual(await customerTerminationAmounts(fixture({none:true}),order,statement),{settlementSource:null,settlementSourcePurpose:null});
 const legacy=await customerTerminationAmounts({}, {...order,finalPlanSnapshot:{mainCarSnapshot:{schema:'LUXURY_MAINCAR_V1'}}},statement);
 assert.equal(legacy.settlementSource,statement);assert.equal(legacy.settlementSourcePurpose,null);
 assert.deepEqual(await customerTerminationAmounts({},order,null),{settlementSource:null,settlementSourcePurpose:null});
});
test('72-hour scenario entitlement keeps the exact confirmable amount source with a separate purpose label',async()=>{
 const result=await customerTerminationAmounts(fixture(),order,statement);
 assert.equal(result.settlementSource,statement);assert.equal(result.settlementSource.hash,'immutable-statement');
 assert.equal(result.settlementSourcePurpose,'SCENE_UNPERFORMED_REFUND');assert.equal('displayPurpose' in statement,false);
 // An already reviewed entitlement is enough to retain its later confirmation path.
 assert.equal((await customerTerminationAmounts(fixture({entitlement:{status:'REVIEWED'}}),order,statement)).settlementSource,statement);
});
test('performed refunds and unrelated or unverified entitlements cannot surface another confirmation',async()=>{
 for(const changed of [{applied:true},{entitlement:{calculationJson:{qualifiesForExit:false}}},{entitlement:{sourceHash:'tampered'}},{record:{customerId:'other'}},{exit:{eligibilityHash:'tampered'}},{exit:{remedies:[]}}]){
  assert.equal((await customerTerminationAmounts(fixture(changed),order,statement)).settlementSource,null);
 }
});
