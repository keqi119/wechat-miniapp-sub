import {calendarDay} from '../service-calendar/rules';
import {DAY_MS, money, roundedFen, source} from '../luxury-scenarios/pricing-types';

/** Beijing business dates: start included, end excluded. No implicit partial-day rounding. */
export interface FixedRentDayPeriod {startDay: string; endDayExclusive: string}
export interface FixedRentMonthInput {
  ownerId: string;
  vehicleId: string;
  agreementVersionId: string;
  month: string;
  monthlyAmountFen: number;
  contract: FixedRentDayPeriod;
  deployment: FixedRentDayPeriod;
  /** Only confirmed supplier-caused suspensions belong here, not customer vacancy. */
  supplierSuspensions: readonly (FixedRentDayPeriod & {id: string})[];
}
export interface FixedRentMonthResult {
  ruleVersion: 'FIXED_RENT_CALENDAR_DAYS_V1';
  ownerId: string;
  vehicleId: string;
  agreementVersionId: string;
  month: string;
  monthlyAmountFen: number;
  periodStartAt: string;
  periodEndAt: string;
  daysInMonth: number;
  availableDays: number;
  suspendedDays: number;
  payableDays: number;
  payableAmountFen: number;
  payableDayKeys: string[];
  suspendedDayKeys: string[];
  suspensionSourceIds: string[];
}

function period(value: FixedRentDayPeriod) {
  const start = calendarDay(value.startDay).getTime();
  const end = calendarDay(value.endDayExclusive).getTime();
  if (end <= start) throw new RangeError('FIXED_RENT_PERIOD_INVALID');
  return {start, end};
}

/** Pure calculation; the caller verifies signed version, unique coverage and confirmed evidence. */
export function calculateFixedRentMonth(input: FixedRentMonthInput): FixedRentMonthResult {
  for (const field of ['ownerId', 'vehicleId', 'agreementVersionId'] as const) source(input[field], field);
  money(input.monthlyAmountFen, 'monthlyAmountFen');
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new RangeError('FIXED_RENT_MONTH_INVALID');
  const first = calendarDay(input.month + '-01');
  const next = new Date(first); next.setUTCMonth(next.getUTCMonth() + 1);
  const start = first.getTime(), end = next.getTime();
  const daysInMonth = (end - start) / DAY_MS;
  const contract = period(input.contract), deployment = period(input.deployment);
  const seen = new Set<string>();
  const suspensions = input.supplierSuspensions.map(item => {
    source(item.id, 'suspension id');
    if (seen.has(item.id)) throw new Error('FIXED_RENT_DUPLICATE_SUSPENSION');
    seen.add(item.id);
    return {...period(item), id: item.id};
  });
  const payableDayKeys: string[] = [], suspendedDayKeys: string[] = [];
  const suspensionSourceIds = new Set<string>();
  for (let day = Math.max(start, contract.start, deployment.start); day < Math.min(end, contract.end, deployment.end); day += DAY_MS) {
    const key = new Date(day).toISOString().slice(0, 10);
    const blockers = suspensions.filter(item => item.start <= day && day < item.end);
    if (blockers.length) {
      suspendedDayKeys.push(key);
      blockers.forEach(item => suspensionSourceIds.add(item.id));
    } else payableDayKeys.push(key);
  }
  return {
    ruleVersion: 'FIXED_RENT_CALENDAR_DAYS_V1', ownerId: input.ownerId, vehicleId: input.vehicleId,
    agreementVersionId: input.agreementVersionId, month: input.month, monthlyAmountFen: input.monthlyAmountFen,
    periodStartAt: new Date(start - 8 * 3600000).toISOString(),
    periodEndAt: new Date(end - 8 * 3600000).toISOString(), daysInMonth,
    availableDays: payableDayKeys.length + suspendedDayKeys.length,
    suspendedDays: suspendedDayKeys.length, payableDays: payableDayKeys.length,
    payableAmountFen: roundedFen(BigInt(input.monthlyAmountFen) * BigInt(payableDayKeys.length), BigInt(daysInMonth)),
    payableDayKeys, suspendedDayKeys, suspensionSourceIds: [...suspensionSourceIds].sort(),
  };
}
