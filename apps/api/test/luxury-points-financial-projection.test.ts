import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPointsCommand, createPointsLedger, pointsLedgerView, type PointsFeeLine} from '../src/luxury-points/ledger';
import {settledBillPointCommands, refundedPointCommands, type PointsBillProof} from '../src/luxury-points/financial-projection';

const at = new Date('2026-12-10T10:00:00+08:00').getTime();
const line = (feeKind: PointsFeeLine['feeKind'], amountFen: number, product: PointsFeeLine['product'] = 'BLIND_BOX'): PointsFeeLine =>
  ({id: 'bill:' + feeKind, feeKind, amountFen, product, orderId: 'order'});
const payment = (amountFen: number) => ({id: 'payment', amountFen, kind: 'PAYMENT' as const});
const mixed: PointsBillProof = {
  customerId: 'owner', orderId: 'order', billStatus: 'PAID', amountFen: 1_700_000,
  lines: [line('SUBSCRIPTION_RENT', 620_300), line('BLIND_BOX_DESIGNATION', 299_700), line('SWAP_SERVICE', 80_000),
    line('DEPOSIT', 500_000), line('TRANSPORT', 100_000), line('PENALTY', 50_000), line('COMPENSATION', 50_000)],
  funding: [payment(1_700_000)],
};
function project(proof: PointsBillProof) {
  let ledger = createPointsLedger(proof.customerId);
  for (const command of settledBillPointCommands(proof)) ledger = applyPointsCommand(ledger, command, {expectedRevision: ledger.revision, at}).state;
  return ledger;
}

test('a fully settled mixed bill projects only paid rent, designated upgrade and service into points', () => {
  const view = pointsLedgerView(project(mixed), at);
  assert.equal(view.netConsumptionFen, 1_000_000);
  assert.equal(view.availablePoints, 1);
  assert.deepEqual(settledBillPointCommands({...mixed, funding: [payment(1_000_000)]}), []);
  assert.deepEqual(settledBillPointCommands({...mixed, billStatus: 'PENDING'}), []);
});

test('multiple sources fund fully settled used rent without counting unused commitments', () => {
  const proof: PointsBillProof = {...mixed, amountFen: 1_000_000, lines: [line('SUBSCRIPTION_RENT', 1_000_000)],
    funding: [payment(600_000), {kind: 'DEPOSIT_OFFSET', id: 'allocation', amountFen: 400_000, actualUseEvidenceId: 'actual-handover'}]};
  const view = pointsLedgerView(project(proof), at);
  assert.equal(view.availablePoints, 1);
  assert.equal(view.netConsumptionFen, 1_000_000);
  assert.deepEqual(settledBillPointCommands({...proof, funding: [payment(600_000), {kind: 'DEPOSIT_OFFSET', id: 'allocation', amountFen: 400_000}]}), []);
  assert.equal(pointsLedgerView(project({...proof, lines: [line('UNUSED_MINIMUM_RENT', 1_000_000)]}), at).netConsumptionFen, 0);
});

test('a fully settled R4 retention bill with an evidenced deposit offset counts once as actual use', () => {
  const paid = {...mixed, amountFen:1000000, lines:[line('BLIND_BOX_RETENTION_RENT',1000000)],
    funding:[{kind:'DEPOSIT_OFFSET' as const,id:'offset',amountFen:1000000,actualUseEvidenceId:'actual-return'}]};
  assert.equal(project(paid).netConsumptionFen, 1000000);
  assert.equal(project({...paid, billStatus:'PENDING'}).netConsumptionFen, 0);
  assert.deepEqual(settledBillPointCommands({...paid, funding:[{...paid.funding[0],actualUseEvidenceId:''}]}), []);
});

test('mixed fee allocation is never invented when several sources share one receipt balance', () => {
  assert.deepEqual(settledBillPointCommands({...mixed, funding: [payment(700_000), {...payment(1_000_000), id: 'other'}]}), []);
  assert.deepEqual(settledBillPointCommands({...mixed, lines: [...mixed.lines, line('COMPENSATION', 50_000)]}), []);
});

test('mixed partial refund needs exact fee evidence while excluded transport has zero points effect', () => {
  const initial = project(mixed);
  const refund = {customerId: 'owner', paymentId: 'payment', id: 'returned', amountFen: 100_000};
  assert.equal(refundedPointCommands(initial, refund), null);
  const transportOnly = refundedPointCommands(initial, {...refund, split: [{lineId: 'bill:TRANSPORT', amountFen: 100_000}]});
  assert.equal(transportOnly?.length, 1);
  const next = applyPointsCommand(initial, transportOnly![0], {expectedRevision: initial.revision, at}).state;
  assert.equal(pointsLedgerView(next, at).availablePoints, 1);
  assert.equal(refundedPointCommands(initial, {...refund, split: [{lineId: 'bill:SWAP_SERVICE', amountFen: 100_000}]}), null);
  assert.equal(refundedPointCommands(initial, {...refund, customerId: 'other'}), null);
  assert.equal(refundedPointCommands(initial, {...refund, amountFen: 1_700_000})?.length, 7);
});
