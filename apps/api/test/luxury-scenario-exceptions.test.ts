import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculateScenarioException as calc, type ExceptionFacts, type ResponsibilitySegment } from '../src/luxury-scenarios/exception-policy'

const H = 3600000, T = 10 * H
const base: ExceptionFacts = {
  reason: 'CUSTOMER_SCENE', policyVersion: 'LUXURY_SCENE_V1',
  effectiveReturnAt: T, asOf: T + 100 * H, serviceEndAt: T + 99 * H,
  effectiveReturnSourceId: 'terms-v2', serviceEndSourceId: 'signed-service-end', actualReturnAt: null, mainMonthlyFen: 4499900,
  occupiedMonthlyFen: 3600000, dailyUpgradeFen: 20000, ruleHash: 'frozen-policy',
  returnDisposition: 'RESTORE_MAINCAR', graceUsedMs: 0, segments: []
}
function segment(kind: 'CUSTOMER_LATE' | 'PLATFORM_RESTORE_DELAY' | 'PLATFORM_CANNOT_RECEIVE', hours: number): ResponsibilitySegment {
  return { kind, startAt: T, endAt: T + hours * H, evidenceId: 'verified' }
}
const temp = { monthlyFen: 3500000, acceptedAt: T, deliveredAt: T, endedAt: null, acceptanceId: 'client-acceptance', deliveryId: 'delivered' }
const late = (hours: number) => segment('CUSTOMER_LATE', hours)
const delay = (hours: number) => ({ ...segment('PLATFORM_RESTORE_DELAY', hours), kind: 'PLATFORM_RESTORE_DELAY' as const })

test('deduct grace once, covering both occupancy and surcharge across expiry', () => {
  assert.equal(calc({ ...base, segments: [late(49)] }).netFen, 240000)
  assert.equal(calc({ ...base, segments: [late(1)] }).netFen, 0)
  assert.equal(calc({ ...base, serviceEndAt: T + H / 2, segments: [late(2)] }).netFen, 9167)
  assert.equal(calc({ ...base, graceUsedMs: H, segments: [late(1)] }).netFen, 5000)
  assert.equal(calc({ ...base, segments: [segment('PLATFORM_CANNOT_RECEIVE', 49)] }).netFen, 0)
})

test('platform owes compensation and remission by actual possession without grace', () => {
  assert.equal(calc({ ...base, segments: [delay(48)] }).netFen, -499993)
  assert.equal(calc({ ...base, segments: [{ ...delay(48), temporaryVehicle: temp }] }).netFen, -166660)
  const temporaryVehicle = { ...temp, deliveredAt: T + 12 * H, endedAt: T + 36 * H }
  assert.equal(calc({ ...base, segments: [{ ...delay(48), temporaryVehicle }] }).netFen, -333327)
})

test('stop at natural expiry or effective written change', () => {
  const expiry = calc({ ...base, serviceEndAt: T + 12 * H, segments: [delay(24)] })
  assert.equal(expiry.netFen, -124998)
  assert.equal(expiry.stopSource, 'NATURAL_EXPIRY')
  assert.equal(expiry.stopEvidenceId, 'signed-service-end')
  const changed = calc({ ...base, compensationStop: { kind: 'PERMANENT_CHANGE', at: T + 12 * H, evidenceId: 'signed' }, segments: [delay(24)] })
  assert.equal(changed.netFen, -124998)
  assert.equal(changed.stopSource, 'PERMANENT_CHANGE')
})

test('72 hours continuous platform delay, including temporary substitute', () => {
  const delayed = (ms: number) => calc({ ...base, asOf: T + ms, segments: [{ ...delay(72), endAt: T + ms, temporaryVehicle: temp }] })
  assert.equal(delayed(72 * H - 1000).qualifiesForExit, false)
  assert.equal(delayed(72 * H).qualifiesForExit, true)
})

test('round only the signed settlement total and disclose display residual', () => {
  const result = calc({ ...base, mainMonthlyFen: 3000000, segments: [{ ...delay(1), endAt: T + 432 }] })
  assert.equal(result.netFen, -1)
  assert.deepEqual(result.lines.map(l => l.displayFen), [-1, -1])
  assert.equal(result.roundingAdjustmentFen, 1)
  assert.doesNotThrow(() => JSON.stringify(result))
})

test('ready car, notice and customer evidence exclude that interval and interrupt eligibility', () => {
  const postponed = {
kind: 'CUSTOMER_DEFERRED_HANDOVER' as const, startAt: T + 48 * H, endAt: T + 49 * H,
    evidenceId: 'customer-delayed', readyEvidenceId: 'ready-to-deliver', noticeEvidenceId: 'received'
}
  const facts = { ...base, asOf: T + 74 * H, segments: [delay(48), postponed, { ...delay(74), startAt: T + 49 * H }] }
  assert.equal(calc(facts).qualifiesForExit, false)
  assert.throws(() => calc({ ...facts, segments: [{ ...postponed, readyEvidenceId: '' }] }))
  assert.throws(() => calc({ ...facts, segments: [{ ...postponed, noticeEvidenceId: '' }] }))
})

test('an effective extension excludes time before the new return agreement', () => {
  const effectiveReturnAt = T + 4 * H
  assert.throws(() => calc({ ...base, effectiveReturnAt, segments: [late(8)] }))
  assert.equal(calc({ ...base, effectiveReturnAt, segments: [{ ...late(8), startAt: effectiveReturnAt }] }).netFen, 15000)
})

test('reject overflow in occupied rent even with valid epoch and monthly inputs', () => {
  const endAt = T + 100 * 24 * H
  assert.throws(() => calc({
...base, serviceEndAt: T + 1, occupiedMonthlyFen: 2_147_483_647, asOf: endAt,
    segments: [{ ...late(2), endAt }]
}))
})

test('invalid times, values, responsibilities and evidence fail closed', () => {
  const cases = [
    { segments: [late(49), delay(48)] }, { segments: [late(101)] }, { segments: [{ ...late(2), startAt: T - 1 }] },
    { segments: [{ ...late(2), endAt: T }] }, { actualReturnAt: T + H, segments: [late(2)] },
    { segments: [{ ...delay(24), temporaryVehicle: { ...temp, acceptanceId: '' } }] },
    { segments: [{ ...delay(24), temporaryVehicle: { ...temp, acceptedAt: base.asOf + 1 } }] },
    { returnDisposition: 'END_SUBSCRIPTION', serviceEndAt: T, segments: [delay(2)] },
    { segments: [{ ...delay(24), kind: 'UNSUPPORTED' }] }, { graceUsedMs: H + 1 }, { mainMonthlyFen: -1 },
    { occupiedMonthlyFen: Number.MAX_SAFE_INTEGER, serviceEndAt: T + 1, segments: [late(99)], asOf: Number.MAX_SAFE_INTEGER + 1 }
  ]
  for (const input of cases) assert.throws(() => calc({ ...base, ...input } as ExceptionFacts))
})

test('only the published customer scene policy strategy has implemented remedies', () => {
  const facts = { ...base, segments: [delay(48)] }
  for (const invalid of [
    { reason: 'PROVIDER_REPLACEMENT' }, { reason: 'UNKNOWN' }, { reason: undefined },
    { policyVersion: 'UNAPPROVED' }, { policyVersion: undefined }
  ]) {
    assert.throws(() => calc({ ...facts, ...invalid } as ExceptionFacts), /unsupported exception policy/)
  }
  assert.equal(calc(facts).policyVersion, 'LUXURY_SCENE_V1')
})

test('customer already holds the scene car and later accepts it as a temporary vehicle', () => {
  const temporaryVehicle = { ...temp, deliveredAt: T - H, acceptedAt: T + 24 * H }
  const result = calc({ ...base, segments: [{ ...delay(48), temporaryVehicle }] })
  assert.equal(result.netFen, -333327)
  const noCar = result.lines.find(line => line.kind === 'NO_VEHICLE_COMPENSATION')
  const substitute = result.lines.find(line => line.kind === 'TEMPORARY_COMPENSATION')
  assert.deepEqual([noCar?.startAt, noCar?.endAt], [T, temporaryVehicle.acceptedAt])
  assert.deepEqual([substitute?.startAt, substitute?.endAt], [temporaryVehicle.acceptedAt, T + 48 * H])
  assert.throws(() => calc({ ...base, segments: [{ ...delay(48), temporaryVehicle: { ...temporaryVehicle, endedAt: T + H } }] }))
})
