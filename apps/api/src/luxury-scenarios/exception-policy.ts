import { DAY_MS, exactKeys, instant, integer, money, roundedFen, source, type ReturnDisposition } from './pricing-types'

import {validateHolidayCalendar,restorationExitEligible,type HolidayCalendar} from './restoration-policy'

interface Interval { startAt: number; endAt: number; evidenceId: string }
interface TemporaryVehicle {
  monthlyFen: number
  acceptedAt: number
  deliveredAt: number
  endedAt: number | null
  acceptanceId: string
  deliveryId: string
}
export type ResponsibilitySegment = Interval & (
  { kind: 'CUSTOMER_LATE' | 'PLATFORM_CANNOT_RECEIVE' } |
  { kind: 'CUSTOMER_DEFERRED_HANDOVER'; readyEvidenceId: string; noticeEvidenceId: string } |
  { kind: 'PLATFORM_RESTORE_DELAY'; temporaryVehicle?: TemporaryVehicle }
)
type StopKind = 'MAINCAR_RESTORED' | 'PERMANENT_CHANGE' | 'CONTRACT_TERMINATED'
interface SupportedExceptionPolicy {
  reason: 'CUSTOMER_SCENE'
  policyVersion: 'LUXURY_SCENE_V1' | 'LUXURY_SCENE_V2'
}
export interface ExceptionFacts extends SupportedExceptionPolicy {
  holidayCalendar?: HolidayCalendar
  serviceScope?: 'SEGMENT'
  effectiveReturnAt: number
  effectiveReturnSourceId: string
  serviceEndAt: number
  serviceEndSourceId: string
  returnDisposition: ReturnDisposition
  actualReturnAt: number | null
  asOf: number
  mainMonthlyFen: number
  occupiedMonthlyFen: number
  dailyUpgradeFen: number
  ruleHash: string
  graceUsedMs: number
  segments: readonly ResponsibilitySegment[]
  compensationStop?: { kind: StopKind; at: number; evidenceId: string }
}

type LineKind = 'LATE_SURCHARGE' | 'CONTINUED_UPGRADE' | 'OCCUPIED_RENT' | 'TEMPORARY_COMPENSATION' |
  'TEMPORARY_PRICE_DIFFERENCE' | 'NO_VEHICLE_COMPENSATION' | 'NO_VEHICLE_SERVICE_REMISSION'
interface ExceptionLine {
  kind: LineKind
  startAt: number
  endAt: number
  evidenceId: string
  numerator: string
  denominator: string
  displayFen: number
}
export interface ExceptionCalculation extends SupportedExceptionPolicy {
  ruleHash: string
  effectiveReturnSourceId: string
  netFen: number
  roundingAdjustmentFen: number
  lines: ExceptionLine[]
  graceUsedMs: number
  qualifiesForExit: boolean
  stopSource: StopKind | 'NATURAL_EXPIRY' | null
  stopEvidenceId: string | null
}

const HOUR = 3_600_000
const DENOMINATOR = BigInt(30 * DAY_MS)

function validateFacts(f: ExceptionFacts) {
  exactKeys(f, ['reason', 'policyVersion', 'effectiveReturnAt', 'effectiveReturnSourceId', 'serviceEndAt', 'serviceEndSourceId', 'returnDisposition', 'actualReturnAt', 'asOf',
    'mainMonthlyFen', 'occupiedMonthlyFen', 'dailyUpgradeFen', 'ruleHash', 'graceUsedMs', 'segments', 'compensationStop', 'serviceScope', 'holidayCalendar'])
  if (f.serviceScope !== undefined && f.serviceScope !== 'SEGMENT') throw new TypeError('serviceScope')
  if (f.reason !== 'CUSTOMER_SCENE' || !['LUXURY_SCENE_V1','LUXURY_SCENE_V2'].includes(f.policyVersion)) {
    throw new TypeError('unsupported exception policy')
  }
  if(f.policyVersion==='LUXURY_SCENE_V2')validateHolidayCalendar(f.holidayCalendar!);
  else if(f.holidayCalendar!==undefined)throw new TypeError('unexpected holiday policy');
  instant(f.effectiveReturnAt, 'effectiveReturnAt')
  instant(f.asOf, 'asOf')
  instant(f.serviceEndAt, 'serviceEndAt')
  if (f.effectiveReturnAt > f.asOf || f.effectiveReturnAt > f.serviceEndAt) throw new RangeError('effectiveReturnAt')
  if (!(f.effectiveReturnAt === f.serviceEndAt ? ['END_SUBSCRIPTION','END_SEGMENT'].includes(f.returnDisposition) : f.returnDisposition === 'RESTORE_MAINCAR')) {
    throw new TypeError('inconsistent returnDisposition')
  }
  if (f.actualReturnAt !== null && instant(f.actualReturnAt, 'actualReturnAt') > f.asOf) throw new RangeError('future actualReturnAt')
  source(f.effectiveReturnSourceId, 'effectiveReturnSourceId')
  source(f.ruleHash, 'ruleHash')
  source(f.serviceEndSourceId, 'serviceEndSourceId')
  integer(f.graceUsedMs, 'graceUsedMs', HOUR)
  money(f.mainMonthlyFen, 'mainMonthlyFen')
  money(f.occupiedMonthlyFen, 'occupiedMonthlyFen')
  money(f.dailyUpgradeFen, 'dailyUpgradeFen')
  if (!Array.isArray(f.segments)) throw new TypeError('segments')
  if (f.compensationStop !== undefined) {
    const stop = f.compensationStop
    exactKeys(stop, ['kind', 'at', 'evidenceId'])
    if (!['MAINCAR_RESTORED', 'PERMANENT_CHANGE', 'CONTRACT_TERMINATED'].includes(stop.kind)) throw new TypeError('stop kind')
    if (instant(stop.at, 'stop.at') > f.asOf) throw new RangeError('future stop')
    source(stop.evidenceId, 'stop evidence')
  }
}

function validateSegment(s: ResponsibilitySegment, previousEnd: number, f: ExceptionFacts) {
  const fields = ['kind', 'startAt', 'endAt', 'evidenceId']
  if (s.kind === 'CUSTOMER_DEFERRED_HANDOVER') fields.push('readyEvidenceId', 'noticeEvidenceId')
  if (s.kind === 'PLATFORM_RESTORE_DELAY') fields.push('temporaryVehicle')
  exactKeys(s, fields)
  source(s.evidenceId, 'segment evidence')
  if (instant(s.startAt, 'segment start') < previousEnd || instant(s.endAt, 'segment end') > f.asOf || s.endAt <= s.startAt) {
    throw new RangeError('invalid or overlapping responsibility interval')
  }
  switch (s.kind) {
    case 'CUSTOMER_LATE':
    case 'PLATFORM_CANNOT_RECEIVE':
      if (f.actualReturnAt !== null && s.endAt > f.actualReturnAt) throw new RangeError('vehicle already returned')
      return
    case 'CUSTOMER_DEFERRED_HANDOVER':
      source(s.readyEvidenceId, 'ready evidence')
      source(s.noticeEvidenceId, 'notice evidence')
      if (f.returnDisposition !== 'RESTORE_MAINCAR') throw new TypeError('no maincar handover owed')
      return
    case 'PLATFORM_RESTORE_DELAY': {
      if (f.returnDisposition !== 'RESTORE_MAINCAR') throw new TypeError('no maincar restoration owed')
      const t = s.temporaryVehicle
      if (t === undefined) return
      exactKeys(t, ['monthlyFen', 'acceptedAt', 'deliveredAt', 'endedAt', 'acceptanceId', 'deliveryId'])
      source(t.acceptanceId, 'temporary acceptance')
      source(t.deliveryId, 'temporary delivery')
      money(t.monthlyFen, 'temporary monthlyFen')
      if (instant(t.acceptedAt, 'acceptedAt') > f.asOf || instant(t.deliveredAt, 'deliveredAt') > f.asOf) {
        throw new RangeError('temporary delivery')
      }
      if (t.endedAt !== null && (instant(t.endedAt, 'temporary endedAt') <= Math.max(t.acceptedAt, t.deliveredAt) || t.endedAt > f.asOf)) {
        throw new RangeError('temporary endedAt')
      }
      if (t.deliveredAt >= s.endAt || (t.endedAt !== null && t.endedAt <= s.startAt)) throw new RangeError('unrelated temporary interval')
      return
    }
    default: throw new TypeError('responsibility kind')
  }
}

export function calculateScenarioException(f: ExceptionFacts): ExceptionCalculation {
  validateFacts(f)
  const stop = f.compensationStop
  const end = Math.min(f.serviceEndAt, stop?.at ?? f.serviceEndAt)
  const effectiveStop = stop && stop.at < f.serviceEndAt ? stop : null
  const stopped = end <= f.asOf
  const lines: ExceptionLine[] = []
  let total = 0n
  let displayTotal = 0n
  let graceUsedMs = f.graceUsedMs
  let previousEnd = f.effectiveReturnAt
  let continuousStart: number | null = null

  function add(kind: LineKind, startAt: number, endAt: number, ratePer30Days: number, evidenceId: string) {
    if (endAt <= startAt || ratePer30Days === 0) return
    const numerator = BigInt(endAt - startAt) * BigInt(ratePer30Days)
    const displayFen = roundedFen(numerator, DENOMINATOR)
    lines.push({ kind, startAt, endAt, evidenceId, numerator: numerator.toString(), denominator: DENOMINATOR.toString(), displayFen })
    total += numerator
    displayTotal += BigInt(displayFen)
  }
  function noVehicle(start: number, finish: number, evidence: string) {
    if(f.policyVersion==='LUXURY_SCENE_V1')add('NO_VEHICLE_COMPENSATION', start, finish, -100000 * 30, evidence)
    add('NO_VEHICLE_SERVICE_REMISSION', start, finish, -f.mainMonthlyFen, evidence)
  }

  for (const s of f.segments) {
    validateSegment(s, previousEnd, f)
    if (s.kind !== 'PLATFORM_RESTORE_DELAY' || s.startAt !== previousEnd) continuousStart = null
    previousEnd = s.endAt
    if (s.kind === 'CUSTOMER_LATE') {
      const waived = Math.min(s.endAt - s.startAt, HOUR - graceUsedMs)
      graceUsedMs += waived
      const start = s.startAt + waived
      add('LATE_SURCHARGE', start, s.endAt, 100000 * 30, s.evidenceId)
      add('CONTINUED_UPGRADE', start, Math.min(s.endAt, f.serviceEndAt), f.dailyUpgradeFen * 30, s.evidenceId)
      add('OCCUPIED_RENT', Math.max(start, f.serviceEndAt), s.endAt, f.occupiedMonthlyFen, s.evidenceId)
    }
    if (s.kind === 'PLATFORM_RESTORE_DELAY') {
      continuousStart ??= s.startAt
      const finish = Math.min(s.endAt, end)
      const t = s.temporaryVehicle
      if (!t) {
        noVehicle(s.startAt, finish, s.evidenceId)
        continue
      }
      const temporaryStart = Math.max(s.startAt, t.acceptedAt, t.deliveredAt)
      const returned = Math.min(finish, t.endedAt ?? finish)
      noVehicle(s.startAt, Math.min(temporaryStart, finish), s.evidenceId)
      if(f.policyVersion==='LUXURY_SCENE_V1')add('TEMPORARY_COMPENSATION', temporaryStart, returned, -50000 * 30, s.evidenceId)
      add('TEMPORARY_PRICE_DIFFERENCE', temporaryStart, returned, -Math.max(0, f.mainMonthlyFen - t.monthlyFen), s.evidenceId)
      noVehicle(Math.max(s.startAt, returned), finish, s.evidenceId)
    }
  }
  const netFen = roundedFen(total, DENOMINATOR)
  return {
    reason: f.reason, policyVersion: f.policyVersion,
    lines, netFen, roundingAdjustmentFen: Number(BigInt(netFen) - displayTotal), graceUsedMs,
    qualifiesForExit: restorationExitEligible(f,continuousStart,previousEnd,stopped),
    stopSource: stopped ? effectiveStop?.kind ?? 'NATURAL_EXPIRY' : null,
    stopEvidenceId: stopped ? effectiveStop?.evidenceId ?? f.serviceEndSourceId : null, ruleHash: f.ruleHash, effectiveReturnSourceId: f.effectiveReturnSourceId
  }
}
