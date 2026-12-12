import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quoteScenario, sceneBookingPricing } from '../src/luxury-scenarios/pricing'
import { customerChargeAmount } from '../src/luxury-scenarios/finance'

const DAY = 86_400_000
const quote = {
  reason: 'CUSTOMER_SCENE' as const, days: 7, startAt: DAY, endAt: 8 * DAY, serviceEndAt: 16 * DAY,
  termsSourceId: 'frozen-order-terms', mainMonthlyFen: 4499900, sceneMonthlyFen: 4999900,
  region: 'INSIDE_OUTER_RING' as const, distanceMeters: 100000, distanceEvidenceId: 'ops-distance'
}

test('one fee, approved upgrade and transport tariffs, including half fen', () => {
  const inside = quoteScenario(quote)
  assert.equal(inside.dailyUpgradeFen, 20000)
  assert.equal(inside.upgradeFen, 140000)
  assert.equal(inside.transportFen, 0)
  assert.equal(inside.totalFen, 220000)
  assert.equal(quoteScenario({ ...quote, region: 'OUTSIDE_OUTER_RING' }).totalFen, 295000)
  assert.equal(quoteScenario({ ...quote, distanceMeters: 2, region: 'OUTSIDE_OUTER_RING' }).transportFen, 2)
  assert.equal(quoteScenario({ ...quote, sceneMonthlyFen: 3 }).totalFen, 80000)
})

test('complete days and frozen end decide return disposition', () => {
  for (const days of [3, 14]) assert.equal(quoteScenario({ ...quote, days, endAt: (days + 1) * DAY }).returnDisposition, 'RESTORE_MAINCAR')
  const atEnd = quoteScenario({ ...quote, serviceEndAt: quote.endAt })
  assert.equal(atEnd.returnDisposition, 'END_SUBSCRIPTION')
  assert.equal(atEnd.serviceFeeFen, 80000)
  for (const days of [2, 15, 3.5]) assert.throws(() => quoteScenario({ ...quote, days, endAt: (days + 1) * DAY }))
  for (const bad of [{ endAt: quote.endAt - 1 }, { serviceEndAt: quote.endAt - 1 }, { termsSourceId: '' },
  { serviceFeeFen: 2 }, { returnDisposition: 'END_SUBSCRIPTION' }, { region: 'UNKNOWN' },
  { distanceMeters: -1 }, { sceneMonthlyFen: 1.1 }, { startAt: '2026-12-01' }, { mainMonthlyFen: Number.NaN },
  { distanceEvidenceId: ' ' }]) assert.throws(() => quoteScenario({ ...quote, ...bad } as typeof quote))
})

test('verified replacement may last hours and does not invent charges', () => {
  const { days, ...base } = quote
  const emergency = { ...base, reason: 'PROVIDER_REPLACEMENT' as const, workOrderId: 'verified-ticket', endAt: DAY + 3600000 }
  assert.equal(quoteScenario(emergency).totalFen, 0)
  assert.throws(() => quoteScenario({ ...emergency, workOrderId: '' }))
  assert.throws(() => quoteScenario({ ...emergency, approvedFeesFen: 10000 } as typeof emergency))
})

test('approved daily-rental pricing quotes the signed main-car credit and the rounded scene day rate', () => {
  const pricingRule = 'SCENE_DAILY_RENT_V1' as const
  const booking = sceneBookingPricing(4099900, 4499900, pricingRule)
  assert.equal(booking.pricingRule, pricingRule)
  assert.equal(booking.sceneDailyRentFen, 230000)
  assert.equal(booking.mainDailyCreditFen, 136663)
  assert.equal(booking.dailyUpgradeFen, 93337)
  const current = quoteScenario({ ...quote, pricingRule, mainMonthlyFen: 4099900, sceneMonthlyFen: 4499900 })
  assert.equal(current.pricingRule, pricingRule)
  assert.equal(current.sceneDailyRentFen, booking.sceneDailyRentFen)
  assert.equal(current.mainDailyCreditFen, booking.mainDailyCreditFen)
  assert.equal(current.chargeDays, 7)
  assert.equal(current.upgradeFen, 653359)
  assert.equal(current.totalFen, 733359)
  assert.equal(sceneBookingPricing(3000000, 6000000, pricingRule).dailyUpgradeFen, 200000)
  assert.equal(sceneBookingPricing(3000000, 4000000, pricingRule).sceneDailyRentFen, 200000)
  assert.equal(sceneBookingPricing(3000000, 4000001, pricingRule).sceneDailyRentFen, 210000)
  assert.equal(sceneBookingPricing(6000000, 100000, pricingRule).dailyUpgradeFen, 0)
  assert.equal(sceneBookingPricing(3000000, 3000000, pricingRule).dailyUpgradeFen, 50000)
  assert.equal(quoteScenario(quote).pricingRule, undefined)
})

test('bill verification recomputes frozen upgrade fees and rejects missing pricing sources and altered operands', () => {
  const { startAt, endAt, distanceEvidenceId, ...inputs } = quote
  const snapshot = {
    ...inputs,
    startAt: new Date(startAt).toISOString(),
    endAt: new Date(endAt).toISOString(),
    evidence: { id: distanceEvidenceId },
    price: quoteScenario(quote)
  }
  assert.equal(customerChargeAmount(snapshot), 220000)
  const pricingRule = 'SCENE_DAILY_RENT_V1' as const
  const current = { ...snapshot, rule: { pricingRule }, sceneProductVersionId: 'pricing-version', price: quoteScenario({ ...quote, pricingRule }) }
  assert.equal(customerChargeAmount(current), current.price.totalFen)
  assert.throws(() => customerChargeAmount({ ...current, sceneProductVersionId: null }))
  assert.throws(() => customerChargeAmount({ ...current, rule: {} }))
  assert.throws(() => customerChargeAmount({ ...current, mainMonthlyFen: quote.mainMonthlyFen + 100 }))
  assert.throws(() => customerChargeAmount({ ...current, price: { ...current.price, chargeDays: 6 } }))
})
