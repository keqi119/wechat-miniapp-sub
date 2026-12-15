import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {refundObligationPerformance} from '../src/billing/refund-obligations';
// Task9b distinguishes missing acceptance evidence from proven late initiation.
// An unlinked refund consumes channel capacity without settling this debt.
test('review elapsed deadlines against proved acceptance, independent of cash and unrelated transfers',async()=>{
 const source={originalPaymentAmount:1000,refs:{proposalHash:'proposal',baselineRefundIds:[]}};
 const row={id:'obligation',orderId:'order',customerId:'customer',ownerId:'owner',paymentId:'payment',sourceKind:'CANCEL04',
  sourceId:'case',sourceHash:canonicalHash(source),source,amount:1000,triggerAt:new Date('2026-11-08T01:00:00Z'),
  factAt:new Date('2026-11-08T01:00:00Z'),amountConfirmedAt:new Date('2026-11-08T01:00:00Z'),workingDays:3};
 const other={id:'other-refund',amount:200,status:'SUCCEEDED',customerId:'customer',succeededAt:new Date('2026-11-09'),
  providerRefundId:'synthetic-other'};
 const p={id:'payment',status:'SUCCEEDED',amount:1000,providerTransactionId:'synthetic',succeededAt:new Date('2026-11-01'),
  customerId:'customer',bill:{orderId:'order',customerId:'customer'},refunds:[other]};
 const tx={depositApplication:{findMany:async()=>[]},refund:{findMany:async()=>p.refunds},refundObligation:{findMany:async()=>[]},
  payment:{findUnique:async()=>p},refundObligationDeadline:{findUnique:async()=>null}};
 const read=()=>refundObligationPerformance(tx,row,new Date('2026-11-30'));
 const v=await read();
 assert.equal(v.deadlinePassed,true);assert.equal(v.overdue,true);assert.equal(v.initiationTimeliness,'UNPROVED');
 assert.equal(v.acceptedAmount,0);assert.equal(v.completedAmount,0);assert.equal(v.remainingAmount,1000);
 assert.equal(v.availablePaymentCapacity,800);assert.equal(v.requiresRefundSourceReview,true);assert.equal(v.calendarBlocksExecution,false);
 const same={...other,amount:1000,preDeliveryCancellationId:'case',preDeliveryCancellationSourceHash:'proposal'};
 p.refunds=[same];
 const done=await read();
 assert.equal(done.completedAmount,1000);assert.equal(done.remainingAmount,0);
 assert.equal(done.completedBeforeDeadline,true);assert.equal(done.initiationTimeliness,'UNPROVED');
 assert.ok(done.dueAt);
 const cutoff=Date.parse(done.dueAt!);
 for(const delta of [0,1]){
  const linked={...same,acceptedAt:new Date(cutoff+delta),succeededAt:new Date(cutoff+1000)};
  p.refunds=[linked];
  const proof=await read();
  assert.equal(proof.acceptedAmount,1000);assert.equal(proof.overdue,false);
  assert.equal(proof.initiationTimeliness,delta===0?'ON_TIME':'LATE');
  assert.equal(proof.completedBeforeDeadline,false);
 }
});
