import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateFixedRentMonth, type FixedRentMonthInput} from '../src/partners/fixed-rent';

const input = (overrides: Partial<FixedRentMonthInput> = {}): FixedRentMonthInput => ({
  ownerId: 'owner-a', vehicleId: 'car-a', agreementVersionId: 'agreement-v1',
  month: '2026-12', monthlyAmountFen: 310001,
  contract: {startDay: '2026-01-01', endDayExclusive: '2027-01-01'},
  deployment: {startDay: '2026-01-01', endDayExclusive: '2027-01-01'},
  supplierSuspensions: [], ...overrides,
});

test('available but idle vehicle earns the full monthly guarantee in Shanghai calendar month', () => {
  const result = calculateFixedRentMonth(input());
  assert.equal(result.payableAmountFen, 310001);
  assert.equal(result.payableDays, 31);
  assert.equal(result.periodStartAt, '2026-11-30T16:00:00.000Z');
  assert.equal(result.periodEndAt, '2026-12-31T16:00:00.000Z');
  assert.equal(result.agreementVersionId, 'agreement-v1');
});

test('month lengths use 28, 29, 30 and 31 actual calendar days and round only once', () => {
  for (const [month, endDayExclusive, days, expected] of [
    ['2026-02', '2026-03-01', 28, 10714],
    ['2028-02', '2028-03-01', 29, 10345],
    ['2026-04', '2026-05-01', 30, 10000],
    ['2026-12', '2027-01-01', 31, 9677],
  ] as const) {
    const result = calculateFixedRentMonth(input({month, monthlyAmountFen: 300000,
      contract: {startDay: `${month}-01`, endDayExclusive},
      deployment: {startDay: `${month}-01`, endDayExclusive: `${month}-02`}}));
    assert.equal(result.daysInMonth, days);
    assert.equal(result.payableAmountFen, expected);
  }
});

test('contract and deployment clip supply; overlapping supplier suspensions deduct a day once', () => {
  const result = calculateFixedRentMonth(input({
    contract: {startDay: '2026-12-05', endDayExclusive: '2026-12-25'},
    deployment: {startDay: '2026-12-10', endDayExclusive: '2026-12-28'},
    supplierSuspensions: [
      {id: 'early', startDay: '2026-11-01', endDayExclusive: '2026-12-12'},
      {id: 'one', startDay: '2026-12-11', endDayExclusive: '2026-12-14'},
      {id: 'two', startDay: '2026-12-12', endDayExclusive: '2026-12-15'},
      {id: 'outside', startDay: '2026-12-25', endDayExclusive: '2027-01-01'},
    ],
  }));
  assert.equal(result.availableDays, 15);
  assert.equal(result.suspendedDays, 5);
  assert.equal(result.payableDays, 10);
  assert.equal(result.payableAmountFen, 100000);
  assert.deepEqual(result.suspendedDayKeys, ['2026-12-10','2026-12-11','2026-12-12','2026-12-13','2026-12-14']);
  assert.deepEqual(result.suspensionSourceIds, ['early', 'one', 'two']);
});

test('supply outside the month and fully suspended supply earn zero', () => {
  assert.equal(calculateFixedRentMonth(input({deployment: {startDay: '2027-01-01', endDayExclusive: '2027-02-01'}})).payableAmountFen, 0);
  assert.equal(calculateFixedRentMonth(input({supplierSuspensions: [{id: 'all',startDay: '2026-11-01',endDayExclusive: '2027-02-01'}]})).payableAmountFen, 0);
});

test('invalid dates, timestamp ambiguity, invalid periods and non-integer money are rejected', () => {
  for (const patch of [
    {month: '2026-13'}, {monthlyAmountFen: 1.1}, {monthlyAmountFen: -1}, {monthlyAmountFen: 2147483648},
    {deployment: {startDay: '2026-02-30', endDayExclusive: '2027-01-01'}},
    {deployment: {startDay: '2026-12-01T16:00:00Z', endDayExclusive: '2027-01-01'}},
    {deployment: {startDay: '2026-12-02', endDayExclusive: '2026-12-01'}},
    {supplierSuspensions: [{id:'s',startDay:'2026-12-01',endDayExclusive:'2026-12-02'}, {id:'s',startDay:'2026-12-02',endDayExclusive:'2026-12-03'}]},
  ]) assert.throws(() => calculateFixedRentMonth(input(patch)));
  assert.equal(calculateFixedRentMonth(input({monthlyAmountFen: 2147483647})).payableAmountFen, 2147483647);
});
