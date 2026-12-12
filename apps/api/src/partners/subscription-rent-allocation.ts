import {canonicalHash} from '../customers/types';
import {instant, integer, money, roundedFen, source} from '../luxury-scenarios/pricing-types';

export type RentFeeKind = 'BASE_RENT' | 'BLIND_BOX_DESIGNATION' | 'BLIND_BOX_RETENTION_RENT' | 'BLIND_BOX_ROTATION_OVERDUE' |
  'UNUSED_MINIMUM_RENT' | 'SWAP_SERVICE' | 'TRANSPORT';
export interface RentAssignment {
  id: string;
  orderId: string;
  customerId: string;
  ownerId: string;
  vehicleId: string;
  agreementVersionId: string;
  mode: 'REVENUE_SHARE' | 'FIXED_RENT';
  partnerRateBps: number | null;
  startAt: number;
  endAt: number;
}
export interface RentAllocationInput {
  allocationId: string;
  orderId: string;
  customerId: string;
  paymentId: string;
  sourceLineId: string;
  feeKind: RentFeeKind;
  /** Verified receipt for this fee line, already net of pre-collection waivers. Refunds are separate events. */
  receivedAmountFen: number;
  period: {id: string; startAt: number; endAt: number};
  assignments: readonly RentAssignment[];
  targetAssignmentId?: string;
}
export interface RentAllocationRow {
  key: string;
  classification: 'VEHICLE' | 'PLATFORM_ONLY' | 'UNALLOCATED' | 'EXCLUDED';
  assignmentId: string | null;
  ownerId: string | null;
  vehicleId: string | null;
  agreementVersionId: string | null;
  mode: RentAssignment['mode'] | null;
  partnerRateBps: number | null;
  startAt: number;
  endAt: number;
  durationMs: number;
  amountFen: number;
  partnerAmountFen: number;
  platformAmountFen: number;
}
export interface RentAllocation {
  ruleVersion: 'SUBSCRIPTION_RENT_ALLOCATION_V1';
  allocationId: string;
  orderId: string;
  customerId: string;
  paymentId: string;
  sourceLineId: string;
  feeKind: RentFeeKind;
  period: RentAllocationInput['period'];
  receivedAmountFen: number;
  partnerAmountFen: number;
  platformAmountFen: number;
  unallocatedAmountFen: number;
  excludedAmountFen: number;
  rows: RentAllocationRow[];
}
export interface RentRefundTarget {allocationKey: string; amountFen: number}
export interface RentAllocationRefund {
  refundId: string;
  originalAllocationId: string;
  originalSnapshotHash: string;
  requestHash: string;
  paymentId: string;
  sourceLineId: string;
  amountFen: number;
  partnerAmountFen: number;
  platformAmountFen: number;
  unallocatedAmountFen: number;
  excludedAmountFen: number;
  rows: (RentAllocationRow & {originalAllocationId: string})[];
}
export interface RentAllocationRefundInput {
  refundId: string;
  amountFen: number;
  priorRefunds: readonly RentAllocationRefund[];
  /** Required when a confirmed refund belongs to specific handovers rather than the whole source fee line. */
  targets?: readonly RentRefundTarget[];
}

function range(start: number, end: number) {
  instant(start, 'startAt'); instant(end, 'endAt');
  if (end <= start) throw new RangeError('RENT_PERIOD_INVALID');
}
function assignmentSnapshot(a: RentAssignment): RentAssignment {
  for (const field of ['id', 'orderId', 'customerId', 'ownerId', 'vehicleId', 'agreementVersionId'] as const) source(a[field], field);
  range(a.startAt, a.endAt);
  if (a.mode === 'REVENUE_SHARE') integer(a.partnerRateBps as number, 'partnerRateBps', 10000);
  else if (a.mode !== 'FIXED_RENT' || a.partnerRateBps !== null) throw new Error('RENT_COOPERATION_MODE_INVALID');
  return {id: a.id, orderId: a.orderId, customerId: a.customerId, ownerId: a.ownerId, vehicleId: a.vehicleId,
    agreementVersionId: a.agreementVersionId, mode: a.mode, partnerRateBps: a.partnerRateBps, startAt: a.startAt, endAt: a.endAt};
}

/** Largest remainder, ties resolved by stable row order; gross amount is conserved without floating point. */
function distribute(amount: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (total === 0n) {
    if (amount) throw new Error('RENT_ALLOCATION_CAPACITY_EXCEEDED');
    return weights.map(() => 0);
  }
  const parts = weights.map((weight, index) => ({index, amount: BigInt(amount) * BigInt(weight) / total,
    remainder: BigInt(amount) * BigInt(weight) % total}));
  let residual = BigInt(amount) - parts.reduce((sum, part) => sum + part.amount, 0n);
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const part of ranked) {if (!residual) break; part.amount++; residual--;}
  return parts.map(part => Number(part.amount));
}

function partnerAtNet(row: RentAllocationRow, netAmountFen: number) {
  return row.mode === 'REVENUE_SHARE' ? roundedFen(BigInt(netAmountFen) * BigInt(row.partnerRateBps!), 10000n) : 0;
}

/** Caller supplies server-verified handovers, one service-month fee receipt, and frozen cooperation versions. */
export function allocateSubscriptionRent(input: RentAllocationInput): RentAllocation {
  for (const field of ['allocationId', 'orderId', 'customerId', 'paymentId', 'sourceLineId'] as const) source(input[field], field);
  source(input.period.id, 'period id'); range(input.period.startAt, input.period.endAt);
  money(input.receivedAmountFen, 'receivedAmountFen');
  if (!['BASE_RENT', 'BLIND_BOX_DESIGNATION', 'BLIND_BOX_RETENTION_RENT', 'BLIND_BOX_ROTATION_OVERDUE', 'UNUSED_MINIMUM_RENT', 'SWAP_SERVICE', 'TRANSPORT'].includes(input.feeKind)) throw new Error('RENT_FEE_KIND_INVALID');
  const unique = new Map<string, RentAssignment>();
  for (const raw of input.assignments) {
    const a = assignmentSnapshot(raw);
    if (a.orderId !== input.orderId || a.customerId !== input.customerId) throw new Error('RENT_ASSIGNMENT_SCOPE_MISMATCH');
    const previous = unique.get(a.id);
    if (previous && canonicalHash(previous) !== canonicalHash(a)) throw new Error('RENT_ASSIGNMENT_CHANGED');
    unique.set(a.id, a);
  }
  const assignments = [...unique.values()].filter(a => a.startAt < input.period.endAt && a.endAt > input.period.startAt)
    .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id));
  for (let i = 1; i < assignments.length; i++) {
    if (assignments[i].startAt < assignments[i - 1].endAt) throw new Error('RENT_ASSIGNMENT_OVERLAP');
  }
  const rows: RentAllocationRow[] = [];
  const row = (classification: RentAllocationRow['classification'], a: RentAssignment | null, startAt: number, endAt: number): RentAllocationRow => ({
    key: JSON.stringify([input.allocationId, a?.id ?? classification]), classification,
    assignmentId: a?.id ?? null, ownerId: a?.ownerId ?? null, vehicleId: a?.vehicleId ?? null,
    agreementVersionId: a?.agreementVersionId ?? null, mode: a?.mode ?? null, partnerRateBps: a?.partnerRateBps ?? null,
    startAt, endAt, durationMs: endAt - startAt, amountFen: 0, partnerAmountFen: 0, platformAmountFen: 0,
  });
  if (input.feeKind === 'BASE_RENT') {
    for (const a of assignments) rows.push(row('VEHICLE', a, Math.max(a.startAt, input.period.startAt), Math.min(a.endAt, input.period.endAt)));
    const gap = input.period.endAt - input.period.startAt - rows.reduce((sum, r) => sum + r.durationMs, 0);
    if (gap) rows.push({...row('UNALLOCATED', null, input.period.startAt, input.period.endAt), durationMs: gap});
  } else if (input.feeKind === 'BLIND_BOX_DESIGNATION' || input.feeKind === 'BLIND_BOX_RETENTION_RENT') {
    const a = assignments.find(a => a.id === input.targetAssignmentId);
    if (input.feeKind === 'BLIND_BOX_RETENTION_RENT' && (!a || a.startAt > input.period.startAt || a.endAt < input.period.endAt)) {
      throw new Error('RENT_RETENTION_CUSTODY_REQUIRED');
    }
    if (!a) throw new Error('RENT_DESIGNATION_ASSIGNMENT_REQUIRED');
    rows.push(row('VEHICLE', a, Math.max(a.startAt, input.period.startAt), Math.min(a.endAt, input.period.endAt)));
  } else {
    const excluded = input.feeKind === 'TRANSPORT' || input.feeKind === 'BLIND_BOX_ROTATION_OVERDUE';
    rows.push(row(excluded ? 'EXCLUDED' : 'PLATFORM_ONLY', null, input.period.startAt, input.period.endAt));
  }
  const amounts = distribute(input.receivedAmountFen, rows.map(r => r.durationMs));
  rows.forEach((r, index) => {
    r.amountFen = amounts[index];
    r.partnerAmountFen = partnerAtNet(r, r.amountFen);
    r.platformAmountFen = ['VEHICLE', 'PLATFORM_ONLY'].includes(r.classification) ? r.amountFen - r.partnerAmountFen : 0;
  });
  return {ruleVersion: 'SUBSCRIPTION_RENT_ALLOCATION_V1', allocationId: input.allocationId,
    orderId: input.orderId, customerId: input.customerId, paymentId: input.paymentId, sourceLineId: input.sourceLineId,
    feeKind: input.feeKind, period: {...input.period}, receivedAmountFen: input.receivedAmountFen,
    partnerAmountFen: rows.reduce((sum, r) => sum + r.partnerAmountFen, 0),
    platformAmountFen: rows.reduce((sum, r) => sum + r.platformAmountFen, 0),
    unallocatedAmountFen: rows.filter(r => r.classification === 'UNALLOCATED').reduce((sum, r) => sum + r.amountFen, 0),
    excludedAmountFen: rows.filter(r => r.classification === 'EXCLUDED').reduce((sum, r) => sum + r.amountFen, 0), rows};
}

/** Append-only reversal of the original receipt. Never re-read current vehicle ownership or agreement rates. */
export function refundSubscriptionRentAllocation(original: RentAllocation, input: RentAllocationRefundInput): RentAllocationRefund {
  source(input.refundId, 'refundId'); money(input.amountFen, 'refund amount');
  if (!input.amountFen) throw new RangeError('RENT_REFUND_AMOUNT_INVALID');
  const targets = input.targets ? [...input.targets].sort((a, b) => a.allocationKey.localeCompare(b.allocationKey)) : null;
  const requestHash = canonicalHash({amountFen: input.amountFen, targets});
  const originalSnapshotHash = canonicalHash(original);
  const seen = new Set<string>(), capacities = new Map(original.rows.map(r => [r.key, {row: r, refunded: 0, partnerRefunded: 0}]));
  if (original.ruleVersion !== 'SUBSCRIPTION_RENT_ALLOCATION_V1' || capacities.size !== original.rows.length ||
    original.rows.reduce((sum, r) => sum + r.amountFen, 0) !== original.receivedAmountFen) throw new Error('RENT_ORIGINAL_ALLOCATION_INVALID');
  let existing: RentAllocationRefund | undefined;
  for (const prior of input.priorRefunds) {
    if (seen.has(prior.refundId) || prior.originalAllocationId !== original.allocationId || prior.originalSnapshotHash !== originalSnapshotHash ||
      prior.paymentId !== original.paymentId || prior.sourceLineId !== original.sourceLineId) throw new Error('RENT_REFUND_SOURCE_MISMATCH');
    seen.add(prior.refundId);
    if (prior.refundId === input.refundId) existing = prior;
    const priorKeys = new Set<string>();
    for (const r of prior.rows) {
      const state = capacities.get(r.key);
      if (!state || priorKeys.has(r.key) || r.originalAllocationId !== original.allocationId || r.amountFen >= 0 || r.partnerAmountFen > 0) throw new Error('RENT_REFUND_SOURCE_MISMATCH');
      money(-r.amountFen, 'prior refund amount'); money(-r.partnerAmountFen, 'prior partner refund');
      for (const key of ['classification', 'assignmentId', 'ownerId', 'vehicleId', 'agreementVersionId', 'mode', 'partnerRateBps', 'startAt', 'endAt', 'durationMs'] as const) {
        if (r[key] !== state.row[key]) throw new Error('RENT_REFUND_SOURCE_MISMATCH');
      }
      const expectedPlatform = ['VEHICLE', 'PLATFORM_ONLY'].includes(r.classification) ? r.amountFen - r.partnerAmountFen : 0;
      if (r.platformAmountFen !== expectedPlatform) throw new Error('RENT_REFUND_SOURCE_MISMATCH');
      priorKeys.add(r.key); state.refunded -= r.amountFen; state.partnerRefunded -= r.partnerAmountFen;
      if (state.refunded > state.row.amountFen || state.partnerRefunded > state.row.partnerAmountFen) throw new Error('RENT_REFUND_CAPACITY_EXCEEDED');
    }
    if (prior.amountFen >= 0 || prior.rows.reduce((sum, r) => sum + r.amountFen, 0) !== prior.amountFen ||
      prior.rows.reduce((sum, r) => sum + r.partnerAmountFen, 0) !== prior.partnerAmountFen ||
      prior.rows.reduce((sum, r) => sum + r.platformAmountFen, 0) !== prior.platformAmountFen ||
      prior.rows.filter(r => r.classification === 'UNALLOCATED').reduce((sum, r) => sum + r.amountFen, 0) !== prior.unallocatedAmountFen ||
      prior.rows.filter(r => r.classification === 'EXCLUDED').reduce((sum, r) => sum + r.amountFen, 0) !== prior.excludedAmountFen) throw new Error('RENT_REFUND_SOURCE_MISMATCH');
  }
  for (const state of capacities.values()) {
    const expected = state.row.partnerAmountFen - partnerAtNet(state.row, state.row.amountFen - state.refunded);
    if (expected !== state.partnerRefunded) throw new Error('RENT_REFUND_HISTORY_INVALID');
  }
  if (existing) {
    if (existing.requestHash !== requestHash) throw new Error('RENT_REFUND_IDEMPOTENCY_CONFLICT');
    return existing;
  }
  const states = [...capacities.values()];
  const available = states.map(s => s.row.amountFen - s.refunded);
  if (input.amountFen > available.reduce((sum, amount) => sum + amount, 0)) throw new Error('RENT_REFUND_CAPACITY_EXCEEDED');
  let amounts: number[];
  if (targets) {
    if (new Set(targets.map(t => t.allocationKey)).size !== targets.length) throw new Error('RENT_REFUND_TARGET_INVALID');
    for (const target of targets) {
      money(target.amountFen, 'target refund amount');
      if (!target.amountFen || !capacities.has(target.allocationKey)) throw new Error('RENT_REFUND_TARGET_INVALID');
    }
    if (targets.reduce((sum, t) => sum + t.amountFen, 0) !== input.amountFen) throw new Error('RENT_REFUND_TARGET_INVALID');
    amounts = states.map(s => targets.find(t => t.allocationKey === s.row.key)?.amountFen ?? 0);
  } else amounts = distribute(input.amountFen, available);
  const rows = states.flatMap((state, index) => {
    const amount = amounts[index]; if (!amount) return [];
    if (amount > available[index]) throw new Error('RENT_REFUND_CAPACITY_EXCEEDED');
    // Same net-receipt rounding as the existing simple-revenue ledger, including the last fen.
    const partner = state.row.partnerAmountFen - partnerAtNet(state.row, state.row.amountFen - state.refunded - amount) - state.partnerRefunded;
    if (partner < 0) throw new Error('RENT_REFUND_HISTORY_INVALID');
    const platform = ['VEHICLE', 'PLATFORM_ONLY'].includes(state.row.classification) ? amount - partner : 0;
    return [{...state.row, originalAllocationId: original.allocationId, amountFen: -amount, partnerAmountFen: partner ? -partner : 0,
      platformAmountFen: platform ? -platform : 0}];
  });
  return {refundId: input.refundId, originalAllocationId: original.allocationId, originalSnapshotHash, requestHash,
    paymentId: original.paymentId, sourceLineId: original.sourceLineId, amountFen: -input.amountFen,
    partnerAmountFen: rows.reduce((sum, r) => sum + r.partnerAmountFen, 0),
    platformAmountFen: rows.reduce((sum, r) => sum + r.platformAmountFen, 0),
    unallocatedAmountFen: rows.filter(r => r.classification === 'UNALLOCATED').reduce((sum, r) => sum + r.amountFen, 0),
    excludedAmountFen: rows.filter(r => r.classification === 'EXCLUDED').reduce((sum, r) => sum + r.amountFen, 0), rows};
}
