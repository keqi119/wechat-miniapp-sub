import test from 'node:test';
import assert from 'node:assert/strict';
import {unperformedBillSource,unperformedPrincipal} from '../src/luxury-scenarios/finance-unperformed';
import {collectionBillFact} from '../src/collections/facts';
import {applyCompensation} from '../src/billing/credits';

test('31-day month, first day waived at fixed 30-day rate, then all remaining service ends',()=>{
 assert.deepEqual(unperformedPrincipal(31000,30000,1033,0),{remainingEarnedFen:0,additionalReductionFen:29967});
 assert.deepEqual(unperformedPrincipal(31000,30000,800,150),{remainingEarnedFen:200,additionalReductionFen:29850});
});
test('a frozen period is absent from confirmed collection debt and preserves the request for replay',()=>{
 const exitFreeze={exitFactId:'f',exitFactHash:'a'.repeat(64),periodStartAt:1000,requestedAt:999};
 const bill={id:'b',orderId:'o',customerId:'c',type:'SUBSCRIPTION',status:'PENDING',amount:10000,paidAmount:0,dueDate:'2026-11-01',payments:[],exitFreeze};
 const fact=collectionBillFact(bill,{id:'o',customerId:'c'},'2026-11-04');
 assert.equal(fact.confirmedOverdueAmount,0);assert.deepEqual((fact.sourceSnapshot as any).exitFreeze,exitFreeze);
});
test('existing payment in flight prevents any compensation posting',async()=>{
 const tx={bill:{findUniqueOrThrow:async()=>({id:'b',orderId:'o',customerId:'c',type:'SUBSCRIPTION',status:'PENDING',amount:10000,paidAmount:0,credits:[],adjustments:[],payments:[{status:'PENDING',amount:10000,refunds:[],allocations:[]}]})}};
 await assert.rejects(applyCompensation(tx,{orderId:'o',customerId:'c',amount:3000},['b'],'actor'),(e:any)=>e.getResponse?.().error.code==='BILL_FUNDS_REVIEW');
});

test('a personal or owner-initiated default termination cannot stand for the customer no-penalty election',async()=>{
 const {isNoPenaltyExit}=await import('../src/luxury-scenarios/termination-exit');
 assert.equal(isNoPenaltyExit('AGREED06',{reasonKind:'PERSONAL'},'c'),false);
 assert.equal(isNoPenaltyExit('AGREED06',{reasonKind:'NO_FAULT'},'c'),true);
 assert.equal(isNoPenaltyExit('UNILATERAL',{holderId:'owner',ground:'UNCURED_RENT_DEFAULT'},'c'),false);
 assert.equal(isNoPenaltyExit('UNILATERAL',{holderId:'c',ground:'SAFETY_OR_UNUSABLE'},'c'),true);
});

test('a prior unused-period waiver above actual-month unused principal is retained in full',()=>{
 assert.deepEqual(unperformedPrincipal(31000,1000,0,1033),{remainingEarnedFen:29967,additionalReductionFen:0});
});

test('two one-fen reversals of the same two-fen adjustment restore both sides of the stop',async()=>{
 const startAt=Date.parse('2026-11-01T00:00:00+08:00'),stop=new Date(startAt+86400000).toISOString();
 const scope={orderId:'o',customerId:'c',billId:'b'};
 const original={id:'original',kind:'NO_VEHICLE_SERVICE_REMISSION',lineKey:'k',direction:1,settlement:{calculationJson:{lines:[{key:'k',startAt,endAt:startAt+2*86400000}]}}};
 const correction=(id:string)=>({...scope,id,direction:-1,amount:1,line:{id:id+'-line',direction:-1,kind:original.kind,sourceJson:{originalLineId:'original'}}});
 const adjustments=[correction('one'),{...scope,id:'posted',direction:1,amount:2,line:original},correction('two')];
 const tx={billAdjustment:{findMany:async()=>adjustments},luxurySettlementLine:{findUniqueOrThrow:async()=>original}};
 const source=await unperformedBillSource(tx,{...scope,id:'b',amount:31000},{startDate:'2026-11-01',endDate:'2026-12-01'},stop,1000);
 assert.equal(source.priorEarned,0);assert.equal(source.priorUnused,0);
 assert.equal(source.additionalReductionFen,1000);
 assert.deepEqual(source.intervals.flatMap((i:any)=>i.postings.map((p:any)=>p.adjustmentId)).sort(),['one','posted','two']);
});
