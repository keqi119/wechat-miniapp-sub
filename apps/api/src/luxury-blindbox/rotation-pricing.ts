import {DAY_MS, instant, money, roundedFen, source} from '../luxury-scenarios/pricing-types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAILY_FEN = 99_900;

export function rotationSchedule(deliveredAt: number, serviceEndAt: number) {
  instant(deliveredAt, 'deliveredAt');
  instant(serviceEndAt, 'serviceEndAt');
  if (serviceEndAt <= deliveredAt) throw new RangeError('serviceEndAt');
  const rotationDueAt = instant(deliveredAt + 720 * HOUR, 'rotationDueAt');
  const returnsAtServiceEnd = serviceEndAt <= rotationDueAt;
  return {
    rotationDueAt, notifyBy: returnsAtServiceEnd ? null : rotationDueAt - 72 * HOUR, returnsAtServiceEnd,
    normalRotation: {designationFeeFen: 0, serviceFeeFen: 0, customerTransportFen: 0},
  };
}

interface Interval {startAt: number; endAt: number}
interface Retention extends Interval {
  vehicleId: string;
  confirmedAt: number;
  confirmationId: string;
  availabilityEvidenceId: string;
}

/** Verified B02/B08 intersection: all four supplier conditions and customer responsibility held for this whole interval. */
export interface RotationLiabilityWindow extends Interval {
  dueAt: number;
  noticeDeliveredAt: number | null;
  noticeReceiptId: string | null;
  eligibleCandidateSnapshotId: string | null;
  drawEntryEvidenceId: string | null;
  exchangeArrangementId: string | null;
  customerFaultEvidenceId: string | null;
}

export interface RotationUse {
  vehicleId: string;
  handoverId: string;
  returnId: string;
  deliveredAt: number;
  /** Earlier of the signed segment and contract expiry. */
  serviceEndAt: number;
  actualReturnAt: number;
  retentions: readonly Retention[];
  liabilityWindows: readonly RotationLiabilityWindow[];
}

function checkedInterval({startAt, endAt}: Interval) {
  instant(startAt, 'startAt');
  instant(endAt, 'endAt');
  if (startAt >= endAt) throw new RangeError('rotation interval');
}

interface RetentionPreviewCustody {
  vehicleId: string;
  handoverId: string;
  deliveredAt: number;
  serviceEndAt: number;
  returnedAt: number | null;
}

export function rotationUseChargeFen(elapsedMs: number) {
  return roundedFen(BigInt(elapsedMs) * BigInt(DAILY_FEN), BigInt(DAY_MS));
}

export function previewRetentionRent(custody: RetentionPreviewCustody, startAt: number, endAt: number) {
  const {rotationDueAt} = rotationSchedule(custody.deliveredAt, custody.serviceEndAt);
  checkedInterval({startAt, endAt});
  if (custody.returnedAt !== null || startAt < rotationDueAt || endAt > custody.serviceEndAt) {
    throw new RangeError('retention window');
  }
  return {status:'ESTIMATE' as const, vehicleId:custody.vehicleId, handoverId:custody.handoverId, startAt, endAt,
    dailyRetentionFen: DAILY_FEN, estimatedMinutes: (endAt-startAt)/MINUTE, estimatedRetentionFen: rotationUseChargeFen(endAt-startAt), serviceFeeFen: 0,
    message: '本次为原车留用试算。须核验该车档期，并由双方确认留用起止时间后生效。基础套餐月费照常结算，留用费按实际使用时间核算。'};
}

function eligibleWindows(windows: readonly RotationLiabilityWindow[], dueAt: number, endAt: number) {
  return windows.filter(w => w.dueAt === dueAt && w.noticeDeliveredAt !== null && w.noticeDeliveredAt <= dueAt - 72 * HOUR &&
    [w.noticeReceiptId,w.eligibleCandidateSnapshotId,w.drawEntryEvidenceId,w.exchangeArrangementId,w.customerFaultEvidenceId]
      .every(id => typeof id === 'string' && id.trim().length > 0))
    .map(w => ({startAt: Math.max(w.startAt, dueAt), endAt: Math.min(w.endAt, endAt)}))
    .filter(w => w.endAt > w.startAt).sort((a,b) => a.startAt-b.startAt);
}

function overdueEvent(windows: readonly RotationLiabilityWindow[], dueAt: number, endAt: number) {
  const qualified = eligibleWindows(windows, dueAt, endAt);
  let coveredThrough = dueAt;
  let attributableMs = 0;
  for (const window of qualified) {
    attributableMs += Math.max(0, window.endAt - Math.max(window.startAt, coveredThrough));
    coveredThrough = Math.max(coveredThrough, window.endAt);
  }
  const billableMs = Math.max(0, attributableMs - HOUR);
  return {
    dueAt, endAt, attributableMinutes: attributableMs / MINUTE,
    excludedMinutes: (endAt - dueAt - attributableMs) / MINUTE,
    graceMinutes: Math.min(attributableMs, HOUR) / MINUTE, billableMinutes: billableMs / MINUTE,
    amountFen: rotationUseChargeFen(billableMs),
  };
}

/** Price a returned draw package VIN from verified B04/B08 records. This is a cumulative assessment, never an incremental charge. */
export function settleRotationUse(use: RotationUse) {
  source(use.handoverId, 'handoverId');
  source(use.returnId, 'returnId');
  source(use.vehicleId, 'vehicleId');
  const schedule = rotationSchedule(use.deliveredAt, use.serviceEndAt);
  instant(use.actualReturnAt, 'actualReturnAt');
  if (use.actualReturnAt < use.deliveredAt) throw new RangeError('actualReturnAt');
  for (const window of use.liabilityWindows) {
    checkedInterval(window);
    instant(window.dueAt, 'dueAt');
    if (window.noticeDeliveredAt !== null) instant(window.noticeDeliveredAt, 'noticeDeliveredAt');
  }
  let dueAt = schedule.rotationDueAt;
  let retentionMs = 0;
  const confirmations = new Set<string>();
  const events: ReturnType<typeof overdueEvent>[] = [];
  const assessUntil = (until: number) => {
    const endAt = Math.min(use.actualReturnAt, until);
    if (dueAt < use.serviceEndAt && dueAt < endAt) events.push(overdueEvent(use.liabilityWindows, dueAt, endAt));
  };
  for (const retention of [...use.retentions].sort((a,b) => a.startAt-b.startAt)) {
    checkedInterval(retention);
    source(retention.confirmationId, 'confirmationId');
    source(retention.availabilityEvidenceId, 'availabilityEvidenceId');
    instant(retention.confirmedAt, 'confirmedAt');
    if (retention.vehicleId !== use.vehicleId || retention.startAt < dueAt || retention.endAt > use.serviceEndAt ||
        retention.confirmedAt > retention.startAt || confirmations.has(retention.confirmationId)) {
      throw new RangeError('retention confirmation does not cover the vehicle and interval');
    }
    confirmations.add(retention.confirmationId);
    assessUntil(retention.startAt);
    retentionMs += Math.max(0, Math.min(use.actualReturnAt, retention.endAt) - retention.startAt);
    dueAt = retention.endAt;
  }
  assessUntil(use.actualReturnAt);
  const retention = {feeKind: 'BLIND_BOX_RETENTION_RENT' as const, actualMinutes: retentionMs / MINUTE,
    amountFen: rotationUseChargeFen(retentionMs)};
  const overdue = {feeKind: 'BLIND_BOX_ROTATION_OVERDUE' as const, events,
    amountFen: money(events.reduce((sum, event) => sum + event.amountFen, 0), 'overdueFen')};
  return {vehicleId: use.vehicleId, handoverId: use.handoverId, returnId: use.returnId, ...schedule,
    retention, overdue, totalFen: money(retention.amountFen+overdue.amountFen, 'rotationTotalFen')};
}
