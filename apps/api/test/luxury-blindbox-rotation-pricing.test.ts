import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewRetentionRent, rotationSchedule, settleRotationUse, type RotationUse, type RotationLiabilityWindow} from '../src/luxury-blindbox/rotation-pricing';

const minute = 60_000;
const hour = 60 * minute;
const deliveredAt = Date.parse('2027-01-01T08:15:00+08:00');
const due = deliveredAt + 720 * hour;
const serviceEndAt = deliveredAt + 90 * 24 * hour;
const schedule = (end: number) => rotationSchedule(deliveredAt, end);
const normal = {designationFeeFen: 0, serviceFeeFen: 0, customerTransportFen: 0};
const proof = (startAt: number, endAt: number, dueAt = due): RotationLiabilityWindow => ({
  dueAt, startAt, endAt, noticeDeliveredAt: dueAt - 72 * hour, noticeReceiptId: 'receipt',
  eligibleCandidateSnapshotId: 'pool', drawEntryEvidenceId: 'entry', exchangeArrangementId: 'exchange',
  customerFaultEvidenceId: 'fault',
});
const use = (actualReturnAt: number, changes: Partial<RotationUse> = {}): RotationUse => ({
  deliveredAt, serviceEndAt, actualReturnAt, vehicleId: 'actual-car', handoverId: 'handover', returnId: 'return',
  retentions: [], liabilityWindows: [], ...changes,
});
const retained = (startAt: number, endAt: number, confirmationId = 'b04') => ({
  startAt, endAt, vehicleId: 'actual-car', confirmedAt: startAt - hour,
  confirmationId, availabilityEvidenceId: 'confirmed-supply',
});
test('actual delivery defines the deadline and a segment ending at or before it only requires a return', () => {
  assert.deepEqual(schedule(serviceEndAt), {rotationDueAt: due, notifyBy: due - 72 * hour, returnsAtServiceEnd: false, normalRotation: normal});
  for (const end of [due, due - 1]) {
    assert.deepEqual(schedule(end), {rotationDueAt: due, notifyBy: null, returnsAtServiceEnd: true, normalRotation: normal});
    assert.equal(settleRotationUse(use(due + 3 * hour, {serviceEndAt: end, liabilityWindows: [proof(due, due + 3 * hour)]})).totalFen, 0);
  }
});
test('normal exchange and a return before drawing are free; a successful draw alone cannot settle the former VIN', () => {
  assert.equal(settleRotationUse(use(due)).totalFen, 0);
  assert.equal(settleRotationUse(use(due - minute, {liabilityWindows:[proof(due, due + 3 * hour)]})).totalFen, 0);
  assert.throws(() => settleRotationUse(use(due, {returnId: ''})));
});

test('retention preview is bounded by real custody and effective service; accepts a subday or >14 days without a service fee', () => {
  const custody = {vehicleId:'actual-car', handoverId:'handover', deliveredAt, serviceEndAt, returnedAt:null};
  const preview = previewRetentionRent(custody, due, due + 720*minute);
  assert.equal(preview.estimatedRetentionFen, 49950);
  assert.equal(preview.serviceFeeFen, 0);
  assert.equal(preview.vehicleId, 'actual-car');
  assert.equal(preview.status, 'ESTIMATE');
  assert.equal(previewRetentionRent(custody, due, due + 21*24*hour).estimatedRetentionFen, 99900*21);
  assert.throws(() => previewRetentionRent(custody, due, serviceEndAt + 1));
  assert.throws(() => previewRetentionRent(custody, due - 1, due + hour));
  assert.throws(() => previewRetentionRent({...custody,returnedAt:due}, due, due + hour));
});
test('retention requires a confirmed available VIN and period within the segment, and charges only actual custody', () => {
  const term = retained(due, due + 21 * 24 * hour);
  const settlement = settleRotationUse(use(due + 720 * minute, {retentions: [term]}));
  assert.equal(settlement.retention.feeKind, 'BLIND_BOX_RETENTION_RENT');
  assert.equal(settlement.retention.amountFen, 49950);
  assert.equal(settlement.retention.actualMinutes, 720);
  assert.equal(settlement.totalFen, 49950);
  for (const bad of [
    {...term, vehicleId:'other'}, {...term, availabilityEvidenceId:''}, {...term, confirmedAt:due + 1},
    {...term, endAt: serviceEndAt+1}, {...term, startAt:due - minute},
  ]) assert.throws(() => settleRotationUse(use(serviceEndAt, {retentions:[bad]})));
});
test('qualified periods may overlap; gaps without customer fault never count and the one-hour grace is applied once', () => {
  const end = due + 200 * minute;
  const settlement = settleRotationUse(use(end, {liabilityWindows: [
    proof(due + 90 * minute, due + 150 * minute),
    proof(due, due + 30 * minute), proof(due + 100 * minute, due + 120 * minute),
  ]}));
  assert.equal(settlement.overdue.feeKind, 'BLIND_BOX_ROTATION_OVERDUE');
  assert.equal(settlement.overdue.amountFen, 2081);
  assert.equal(settlement.overdue.events[0].attributableMinutes, 90);
  assert.equal(settlement.overdue.events[0].billableMinutes, 30);
  assert.equal(settlement.totalFen, 2081);
  for (const minutes of [59,60,61]) {
    assert.equal(settleRotationUse(use(due + minutes*minute, {liabilityWindows: [proof(due,end)]})).totalFen, minutes === 61 ? 69 : 0);
  }
});
test('a late or missing notice, unverified supply, inaccessible draw, impossible exchange, or missing fault proof cannot trigger the penalty', () => {
  const end = due + 120 * minute;
  const original = proof(due, end);
  for (const override of [{noticeDeliveredAt:due - 72 * hour + 1}, {noticeReceiptId:''},
    {eligibleCandidateSnapshotId:''}, {drawEntryEvidenceId:''}, {exchangeArrangementId:''}, {customerFaultEvidenceId:''}]) {
    assert.equal(settleRotationUse(use(end, {liabilityWindows:[{...original,...override}]})).totalFen, 0);
  }
});
test('an authorised period terminates the previous overstay; the later rotation needs its own deadline notice', () => {
  const retainAt = due + 90 * minute, endAt = retainAt + 5 * 24 * hour, end = endAt + 61 * minute;
  const facts = use(end, {retentions: [retained(retainAt, endAt)], liabilityWindows: [proof(due, end)]});
  const first = settleRotationUse(facts);
  assert.equal(first.retention.amountFen, 499500);
  assert.equal(first.overdue.amountFen, 2081);
  const both = settleRotationUse({...facts, liabilityWindows: [...facts.liabilityWindows, proof(endAt,end,endAt)]});
  assert.equal(both.overdue.events.length, 2);
  assert.equal(both.overdue.amountFen, 2150);
  assert.equal(both.totalFen, 501650);
});
