import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allocateSubscriptionRent, refundSubscriptionRentAllocation, type RentAllocationInput, type RentAssignment} from '../src/partners/subscription-rent-allocation';

const at = (day: string) => Date.parse(day + 'T00:00:00+08:00');
const assignment = (id: string, startAt: number, endAt: number, fixed = false): RentAssignment => ({
  id, orderId:'order', customerId:'customer', ownerId:'owner-'+id, vehicleId:'car-'+id,
  agreementVersionId:'version-'+id, mode: fixed ? 'FIXED_RENT' : 'REVENUE_SHARE',
  partnerRateBps: fixed ? null : 5000, startAt, endAt,
});
const input = (overrides: Partial<RentAllocationInput> = {}): RentAllocationInput => ({
  allocationId:'allocation', orderId:'order', customerId:'customer', paymentId:'payment', sourceLineId:'line',
  feeKind:'BASE_RENT', receivedAmountFen:300001,
  period:{id:'service-month',startAt:at('2026-12-10'),endAt:at('2027-01-09')},
  assignments:[assignment('a',at('2026-12-01'),at('2026-12-20')), assignment('b',at('2026-12-20'),at('2027-02-01'),true)],
  ...overrides,
});

test('base rent clips actual handovers to service month, allocates once and preserves both cooperation snapshots', () => {
  const result = allocateSubscriptionRent(input());
  assert.deepEqual(result.rows.map(r => [r.assignmentId,r.amountFen,r.partnerAmountFen]), [['a',100000,50000],['b',200001,0]]);
  assert.equal(result.rows[0].durationMs, 864000000);
  assert.equal(result.rows[1].agreementVersionId, 'version-b');
  assert.equal(result.receivedAmountFen, 300001);
  assert.equal(result.unallocatedAmountFen, 0);
  assert.equal(result.platformAmountFen, 250001);
});

test('handover precision is elapsed time, not touched dates; rounding preserves every fen', () => {
  const startAt=at('2026-12-01'), endAt=startAt+86400000;
  const result=allocateSubscriptionRent(input({receivedAmountFen:101,period:{id:'short',startAt,endAt},assignments:[
    assignment('a',startAt,startAt+21600000),assignment('b',startAt+21600000,endAt),
  ]}));
  assert.deepEqual(result.rows.map(r=>r.amountFen),[25,76]);
  assert.equal(result.rows.reduce((sum,r)=>sum+r.amountFen,0),101);
});

test('uncovered time stays unallocated instead of enlarging supplier share; unused minimum is platform only', () => {
  const result=allocateSubscriptionRent(input({receivedAmountFen:300000,assignments:[assignment('a',at('2026-12-10'),at('2026-12-20'))]}));
  assert.equal(result.rows[0].amountFen,100000);
  assert.equal(result.unallocatedAmountFen,200000);
  assert.equal(result.platformAmountFen,50000);
  const minimum=allocateSubscriptionRent(input({feeKind:'UNUSED_MINIMUM_RENT',assignments:[]}));
  assert.equal(minimum.partnerAmountFen,0);
  assert.equal(minimum.platformAmountFen,300001);
  assert.equal(minimum.rows[0].assignmentId,null);
});

test('duplicate handover records deduplicate but simultaneous custody, changed duplicates and other customer fail', () => {
  const original=input();
  assert.equal(allocateSubscriptionRent({...original,assignments:[...original.assignments,original.assignments[0]]}).rows.length,2);
  assert.throws(()=>allocateSubscriptionRent({...original,assignments:[original.assignments[0],assignment('c',at('2026-12-19'),at('2027-01-09'))]}));
  assert.throws(()=>allocateSubscriptionRent({...original,assignments:[...original.assignments,{...original.assignments[0],ownerId:'changed'}]}));
  assert.throws(()=>allocateSubscriptionRent({...original,assignments:[{...original.assignments[0],customerId:'other'}]}));
});

test('designation rent follows its actual car; service 800 and transport never enter partner share', () => {
  const designation=allocateSubscriptionRent(input({feeKind:'BLIND_BOX_DESIGNATION',receivedAmountFen:299700,targetAssignmentId:'a'}));
  assert.equal(designation.rows.length,1);
  assert.equal(designation.rows[0].assignmentId,'a');
  assert.equal(designation.partnerAmountFen,149850);
  const fixed=allocateSubscriptionRent(input({feeKind:'BLIND_BOX_DESIGNATION',receivedAmountFen:299700,targetAssignmentId:'b'}));
  assert.equal(fixed.partnerAmountFen,0);
  for(const feeKind of ['SWAP_SERVICE','TRANSPORT'] as const){
    const fee=allocateSubscriptionRent(input({feeKind,receivedAmountFen:80000}));
    assert.equal(fee.partnerAmountFen,0);
    assert.equal(fee.rows[0].assignmentId,null);
  }
  assert.throws(()=>allocateSubscriptionRent(input({feeKind:'BLIND_BOX_DESIGNATION'})));
});

test('refunds refer to frozen original rows, reverse cumulative rounding and are idempotent', () => {
  const receipt=allocateSubscriptionRent(input({receivedAmountFen:101}));
  const one=refundSubscriptionRentAllocation(receipt,{refundId:'r1',amountFen:1,priorRefunds:[]});
  const two=refundSubscriptionRentAllocation(receipt,{refundId:'r2',amountFen:1,priorRefunds:[one]});
  const rest=refundSubscriptionRentAllocation(receipt,{refundId:'r3',amountFen:99,priorRefunds:[one,two]});
  assert.equal(one.rows[0].originalAllocationId,'allocation');
  assert.equal(one.sourceLineId,'line');
  assert.equal([one,two,rest].reduce((sum,r)=>sum+r.amountFen,0),-101);
  assert.equal([one,two,rest].reduce((sum,r)=>sum+r.partnerAmountFen,0),-receipt.partnerAmountFen);
  assert.deepEqual(refundSubscriptionRentAllocation(receipt,{refundId:'r2',amountFen:1,priorRefunds:[one,two]}),two);
  assert.throws(()=>refundSubscriptionRentAllocation(receipt,{refundId:'r2',amountFen:2,priorRefunds:[one,two]}));
  assert.throws(()=>refundSubscriptionRentAllocation(receipt,{refundId:'r4',amountFen:1,priorRefunds:[one,two,rest]}));
});

test('R4 paid retention follows only actual VIN custody, while overdue is excluded from rent allocation', () => {
  const period = {id:'retention', startAt:at('2026-12-10'), endAt:at('2026-12-15')};
  const paid = allocateSubscriptionRent(input({feeKind:'BLIND_BOX_RETENTION_RENT', period, targetAssignmentId:'a', receivedAmountFen:499500}));
  assert.equal(paid.partnerAmountFen, 249750);
  assert.equal(paid.rows[0].vehicleId,'car-a');
  const reversed = refundSubscriptionRentAllocation(paid, {refundId:'later-refund',amountFen:499500,priorRefunds:[]});
  assert.equal(reversed.partnerAmountFen,-249750);
  assert.throws(() => allocateSubscriptionRent(input({feeKind:'BLIND_BOX_RETENTION_RENT',period,targetAssignmentId:'b'})));
  assert.throws(() => allocateSubscriptionRent(input({feeKind:'BLIND_BOX_RETENTION_RENT',targetAssignmentId:'a'})));
  const fixed = allocateSubscriptionRent(input({feeKind:'BLIND_BOX_RETENTION_RENT',period:{...period,startAt:at('2026-12-22'),endAt:at('2026-12-24')},targetAssignmentId:'b'}));
  assert.equal(fixed.partnerAmountFen,0);
  const late = allocateSubscriptionRent(input({feeKind:'BLIND_BOX_ROTATION_OVERDUE',receivedAmountFen:2081}));
  assert.equal(late.excludedAmountFen,2081);
  assert.equal(late.partnerAmountFen,0);
  assert.equal(late.platformAmountFen,0);
});

test('targeted refund reverses only the responsible original allocation and refuses excess capacity', () => {
  const receipt=allocateSubscriptionRent(input());
  const target=receipt.rows[0].key;
  const refund=refundSubscriptionRentAllocation(receipt,{refundId:'target',amountFen:60000,targets:[{allocationKey:target,amountFen:60000}],priorRefunds:[]});
  assert.equal(refund.rows.length,1);
  assert.equal(refund.rows[0].vehicleId,'car-a');
  assert.equal(refund.partnerAmountFen,-30000);
  assert.throws(()=>refundSubscriptionRentAllocation(receipt,{refundId:'excess',amountFen:50000,targets:[{allocationKey:target,amountFen:50000}],priorRefunds:[refund]}));
  assert.throws(()=>refundSubscriptionRentAllocation(receipt,{refundId:'bad',amountFen:1,targets:[{allocationKey:'other',amountFen:1}],priorRefunds:[]}));
});

test('net received input does not deduct a prepayment waiver twice and rejects invalid amounts or rates', () => {
  const receipt=allocateSubscriptionRent(input({receivedAmountFen:200000}));
  assert.equal(receipt.receivedAmountFen,200000);
  for(const receivedAmountFen of [-1,1.5,2147483648])assert.throws(()=>allocateSubscriptionRent(input({receivedAmountFen})));
  assert.throws(()=>allocateSubscriptionRent(input({assignments:[{...input().assignments[0],partnerRateBps:10001}]})));
  assert.throws(()=>allocateSubscriptionRent(input({assignments:[{...input().assignments[1],partnerRateBps:5000}]})));
  assert.throws(()=>allocateSubscriptionRent(input({period:{id:'bad',startAt:1,endAt:1}})));
});

test('a prior refund with changed vehicle attribution or inconsistent rounding cannot be replayed', () => {
  const original=allocateSubscriptionRent(input());
  const refund=refundSubscriptionRentAllocation(original,{refundId:'r1',amountFen:100,priorRefunds:[]});
  const changed=structuredClone(refund);
  changed.rows[0].vehicleId='foreign-car';
  assert.throws(()=>refundSubscriptionRentAllocation(original,{refundId:'r2',amountFen:1,priorRefunds:[changed]}));
  const badRounding=structuredClone(refund);
  badRounding.rows[0].partnerAmountFen++;
  badRounding.partnerAmountFen++;
  badRounding.rows[0].platformAmountFen--;
  badRounding.platformAmountFen--;
  assert.throws(()=>refundSubscriptionRentAllocation(original,{refundId:'r2',amountFen:1,priorRefunds:[badRounding]}));
  assert.throws(()=>refundSubscriptionRentAllocation(original,{refundId:'r2',amountFen:1,priorRefunds:[refund,refund]}));
});

test('full refunds reverse unallocated and pass-through balances without calling either platform rent', () => {
  const partial=allocateSubscriptionRent(input({assignments:[]}));
  const reverse=refundSubscriptionRentAllocation(partial,{refundId:'gap',amountFen:300001,priorRefunds:[]});
  assert.equal(reverse.unallocatedAmountFen,-300001);
  assert.equal(reverse.platformAmountFen,0);
  const transport=allocateSubscriptionRent(input({feeKind:'TRANSPORT',receivedAmountFen:7500}));
  assert.equal(transport.excludedAmountFen,7500);
  assert.equal(transport.platformAmountFen,0);
  const refund=refundSubscriptionRentAllocation(transport,{refundId:'transport',amountFen:7500,priorRefunds:[]});
  assert.equal(refund.excludedAmountFen,-7500);
  assert.equal(refund.platformAmountFen,0);
});

test('persisted JSON object key order does not break refund source identity', () => {
  const original=allocateSubscriptionRent(input());
  const prior=refundSubscriptionRentAllocation(original,{refundId:'first',amountFen:1,priorRefunds:[]});
  const reorder=(value: any): any=>Array.isArray(value)?value.map(reorder):value&&typeof value==='object'
    ?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reorder(item)])):value;
  const next=refundSubscriptionRentAllocation(reorder(original),{refundId:'next',amountFen:1,priorRefunds:[reorder(prior)]});
  assert.equal(next.amountFen,-1);
});

test('partial refunds keep partner share rounded from remaining net receipts at the frozen rate', () => {
  const original=allocateSubscriptionRent(input({receivedAmountFen:2,
    assignments:[assignment('a',at('2026-12-10'),at('2027-01-09'))]}));
  assert.equal(original.partnerAmountFen,1);
  const first=refundSubscriptionRentAllocation(original,{refundId:'r1',amountFen:1,priorRefunds:[]});
  assert.equal(first.partnerAmountFen,0);
  assert.equal(first.platformAmountFen,-1);
  const second=refundSubscriptionRentAllocation(original,{refundId:'r2',amountFen:1,priorRefunds:[first]});
  assert.equal(second.partnerAmountFen,-1);
  assert.equal(second.platformAmountFen,0);
});
