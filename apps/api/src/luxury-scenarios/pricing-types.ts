export type ReturnDisposition = 'RESTORE_MAINCAR' | 'END_SUBSCRIPTION' | 'END_SEGMENT'
export const sceneDailyRentPricingRule = 'SCENE_DAILY_RENT_V1' as const
export type ScenePricingRule = typeof sceneDailyRentPricingRule
interface FrozenScenarioTerms {
  serviceScope?: 'SEGMENT'
  startAt: number
  endAt: number
  serviceEndAt: number
  termsSourceId: string
  mainMonthlyFen: number
  sceneMonthlyFen: number
  region: 'INSIDE_OUTER_RING' | 'OUTSIDE_OUTER_RING'
  distanceMeters: number
  distanceEvidenceId: string
}

// Constructed from verified server-side terms, route evidence and work orders.
export type ScenarioPricingInput = FrozenScenarioTerms & (
  { reason: 'CUSTOMER_SCENE'; days: number; pricingRule?: ScenePricingRule } |
  { reason: 'PROVIDER_REPLACEMENT'; workOrderId: string }
)
export interface ScenarioPrice {
  returnDisposition: ReturnDisposition
  serviceEndAt: number
  termsSourceId: string
  serviceFeeFen: number
  dailyUpgradeFen: number
  upgradeFen: number
  transportFen: number
  totalFen: number
  pricingRule?: ScenePricingRule
  sceneDailyRentFen?: number
  mainDailyCreditFen?: number
  chargeDays?: number
}

export const DAY_MS = 86_400_000
export function integer(value: number, field: string, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError(field)
  return value
}
export function instant(value: number, field: string) {
  return integer(value, field, 8_640_000_000_000_000)
}
export function money(value: number, field: string) {
  return integer(value, field, 2_147_483_647) // Existing billing columns are PostgreSQL INTEGER.
}
export function source(value: string, field: string) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(field)
}
export function exactKeys(value: object, keys: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('expected record')
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError('unexpected field ' + key)
}
export function roundedFen(numerator: bigint, denominator: bigint) {
  const magnitude = numerator < 0n ? -numerator : numerator
  const rounded = money(Number((2n * magnitude + denominator) / (2n * denominator)), 'amount overflow')
  return numerator < 0n && rounded ? -rounded : rounded
}
