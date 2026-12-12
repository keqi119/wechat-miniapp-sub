import test from 'node:test';
import assert from 'node:assert/strict';
import {cancellation04Source,assertNeverDelivered04} from '../src/orders/cancellation04-source';
import {applyCancellation04,Cancellation04Service} from '../src/orders/cancellation04';
import {cancellation04Readiness,completeCancellation04} from '../src/orders/cancellation04-gates';
const code=(expected:string)=>(e:any)=>e.getResponse?.().error?.code===expected;
function fixture(formed:boolean,segmented=true){
 const order:any={id:'order',customerId:'customer',vehicleId:'vehicle',revision:0,status:formed?'AWAITING_PAYMENT':'AWAITING_SIGNATURE',contractMode:'ELECTRONIC',businessKind:'LUXURY_MAINCAR',serviceAnchor:null,effectiveTermsVersionId:null,finalPlanSnapshot:{mainCarSnapshot:{schema:segmented?'LUXURY_MAINCAR_SEGMENTED_V1':'LUXURY_MAINCAR_V1'}}};let writes=0;
 const mutate=async()=>{writes++;return {};};
 const tx:any={order:{findUnique:async()=>order,findUniqueOrThrow:async()=>order,update:async({data}:any)=>{writes++;return {...order,...data};}},orderChange:{findFirst:async()=>null,count:async()=>0},handover:{findFirst:async()=>null,count:async()=>0,updateMany:mutate},orderServiceStage:{findFirst:async()=>null},contract:{findFirst:async()=>null,findMany:async()=>[{id:'contract',status:formed?'SIGNED':'DRAFT'}]},electronicSigningTask:{findMany:async()=>[],update:mutate},vehicle:{findUnique:async()=>({id:'vehicle',status:'RESERVED',reservedOrderId:'order'}),update:mutate},orderPreDeliveryCancellation:{findFirst:async()=>null,count:async()=>0},orderTermination:{findFirst:async()=>null},fadadaTask:{count:async()=>0},bill:{findMany:async()=>[],updateMany:mutate},entitlement:{updateMany:mutate},auditLog:{create:mutate}};
 return {order,tx,writes:()=>writes};
}
test('formed annual segmented contract cannot create or apply old pre-delivery cancellation',async()=>{
 const f=fixture(true);await assertNeverDelivered04(f.tx,f.order);
 await assert.rejects(cancellation04Source(f.tx,'order'),code('SEGMENTED_CANCELLATION_ROUTE'));
 await assert.rejects(applyCancellation04(f.tx,{record:{orderId:'order'},facts:[{kind:'EFFECTIVE'}]}),code('SEGMENTED_CANCELLATION_ROUTE'));assert.equal(f.writes(),0);
 const view=await new Cancellation04Service({serial:(fn:any)=>fn(f.tx)} as any).read('order',undefined,'customer');assert.equal(view.canPropose,false);assert.equal(view.blockers[0].code,'SEGMENTED_CANCELLATION_ROUTE');
 const readiness=await cancellation04Readiness(f.tx,f.order,{role:'OPERATIONS'});assert.equal(readiness.canCancel,false);assert.equal(readiness.blockers[0].code,'SEGMENTED_CANCELLATION_ROUTE');assert.equal(readiness.actions[0].enabled,false);
});
test('genuinely unsigned annual request still has the existing zero-funds withdrawal path',async()=>{
 const f=fixture(false),readiness=await cancellation04Readiness(f.tx,f.order,{role:'OPERATIONS'});assert.equal(readiness.canCancel,true);assert.equal(readiness.cancellationKind,'UNFORMED_WITHDRAWAL');
 const result=await completeCancellation04(f.tx,f.order,0,'撤回未成立申请','operator');assert.equal(result.status,'CANCELLED');assert.ok(f.writes()>0);
});
test('legacy signed maincar keeps its original cancellation source and review path',async()=>{
 const f=fixture(true,false);await assertNeverDelivered04(f.tx,f.order);await assert.rejects(cancellation04Source(f.tx,'order'),code('CANCELLATION_ORIGINAL_REQUIRED'));
 const readiness=await cancellation04Readiness(f.tx,f.order,{role:'OPERATIONS'});assert.equal(readiness.actions[0].enabled,true);assert.ok(!readiness.blockers.some((b:any)=>b.code==='SEGMENTED_CANCELLATION_ROUTE'));
});
