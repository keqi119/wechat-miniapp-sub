import {canonicalHash} from '../customers/types';
import {calendarDay, servicePeriods} from '../service-calendar/rules';
import {instant, integer, money, source} from '../luxury-scenarios/pricing-types';

const THRESHOLD_FEN = 1_000_000;
const RULE_VERSION = 'LUXURY_POINTS_NET_RECEIPTS_V1' as const;
const eligibleKinds = new Set(['SUBSCRIPTION_RENT', 'MAINCAR_SCENE_UPGRADE', 'BLIND_BOX_DESIGNATION', 'BLIND_BOX_RETENTION_RENT', 'SWAP_SERVICE']);
const feeKinds = new Set([...eligibleKinds, 'DEPOSIT', 'TRANSPORT', 'PENALTY', 'BLIND_BOX_ROTATION_OVERDUE', 'COMPENSATION', 'UNUSED_MINIMUM_RENT']);
type SourceType = 'PAYMENT' | 'DEPOSIT_OFFSET';
export interface PointsFeeLine {
  id: string;
  orderId: string;
  product: 'MAINCAR' | 'BLIND_BOX';
  feeKind: 'SUBSCRIPTION_RENT' | 'MAINCAR_SCENE_UPGRADE' | 'BLIND_BOX_DESIGNATION' | 'SWAP_SERVICE' |
    'DEPOSIT' | 'TRANSPORT' | 'PENALTY' | 'COMPENSATION' | 'UNUSED_MINIMUM_RENT' | 'BLIND_BOX_RETENTION_RENT' | 'BLIND_BOX_ROTATION_OVERDUE';
  /** Frozen net payable for the fee line; do not pass its pre-waiver list price. */
  amountFen: number;
}
export type PointsCommand =
  | {kind: 'SETTLE'; customerId: string; sourceType: SourceType; sourceId: string; line: PointsFeeLine; amountFen: number; actualUseEvidenceId?: string}
  | {kind: 'REFUND'; customerId: string; refundId: string; lineId: string; sourceType: SourceType; sourceId: string; amountFen: number}
  | {kind: 'REDEEM'; customerId: string; allocationId: string; orderId: string; drawId?: string}
  | {kind: 'EXPIRE'; customerId: string; runId: string};
export interface PointsGrant {
  id: string;
  issuedAt: number;
  expiresAt: number;
  issuedPoints: number;
  availablePoints: number;
  spentPoints: number;
  expiredPoints: number;
  debtOffsetPoints: number;
  reversedPoints: number;
}
export interface PointsSettlement {
  key: string;
  sourceType: SourceType;
  sourceId: string;
  lineId: string;
  amountFen: number;
  refundedAmountFen: number;
  eligible: boolean;
  actualUseEvidenceId?: string;
}
export interface PointsEvent {
  id: string;
  commandKey: string;
  kind: 'SETTLEMENT' | 'REFUND' | 'GRANT' | 'DEBT_OFFSET' | 'REVERSE' | 'REDEEM' | 'EXPIRE';
  at: number;
  points: number;
  /** Change to eligible cumulative consumption, not a second cash transaction. */
  amountFen: number;
  grantId?: string;
  sourceLineId?: string;
  settlementKey?: string;
  refundId?: string;
  allocationId?: string;
  drawId?: string;
  orderId?: string;
  reversalFrom?: 'availablePoints' | 'expiredPoints' | 'spentPoints' | 'debtOffsetPoints';
}
export interface PointsLedger {
  ruleVersion: typeof RULE_VERSION;
  customerId: string;
  revision: number;
  updatedAt: number;
  netConsumptionFen: number;
  pendingReversalPoints: number;
  lines: PointsFeeLine[];
  settlements: PointsSettlement[];
  grants: PointsGrant[];
  events: PointsEvent[];
  appliedCommands: {key: string; requestHash: string; eventIds: string[]}[];
}
export interface PointsLedgerView {
  customerId: string;
  revision: number;
  availablePoints: number;
  pendingReversalPoints: number;
  netConsumptionFen: number;
  thresholdPoints: number;
  progressFen: number;
  nextPointRequiresFen: number;
  /** All future expiry buckets. The caller may choose a display window without changing eligibility. */
  expiring: {expiresAt: number; points: number}[];
  expiredUnpostedPoints: number;
}
export interface PointsCommandResult {state: PointsLedger; events: PointsEvent[]; replayed: boolean}

function safeFen(value: bigint) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('POINTS_AMOUNT_RANGE');
  return Number(value);
}
function sourceType(value: SourceType) {
  if (value !== 'PAYMENT' && value !== 'DEPOSIT_OFFSET') throw new Error('POINTS_SOURCE_TYPE_INVALID');
}
function settlementKey(type: SourceType, id: string, lineId: string) {return JSON.stringify([type, id, lineId]);}
function lineSnapshot(line: PointsFeeLine): PointsFeeLine {
  source(line.id, 'line id'); source(line.orderId, 'order id'); money(line.amountFen, 'line amount');
  if (!['MAINCAR', 'BLIND_BOX'].includes(line.product) || !feeKinds.has(line.feeKind)) throw new Error('POINTS_FEE_SOURCE_INVALID');
  if ((line.feeKind === 'BLIND_BOX_RETENTION_RENT' || line.feeKind === 'BLIND_BOX_ROTATION_OVERDUE') && line.product !== 'BLIND_BOX') {
    throw new Error('POINTS_FEE_SOURCE_INVALID');
  }
  return {id: line.id, orderId: line.orderId, product: line.product, feeKind: line.feeKind, amountFen: line.amountFen};
}
export function pointsCommandKey(command: PointsCommand) {
  source(command.customerId, 'customer id');
  if (command.kind === 'SETTLE' || command.kind === 'REFUND') {
    sourceType(command.sourceType); source(command.sourceId, 'financial source'); money(command.amountFen, 'source amount');
    if (!command.amountFen) throw new RangeError('POINTS_AMOUNT_INVALID');
    if (command.kind === 'SETTLE') {
      lineSnapshot(command.line);
      return JSON.stringify(['SETTLE', command.sourceType, command.sourceId, command.line.id]);
    }
    source(command.refundId, 'refund id'); source(command.lineId, 'line id');
    return JSON.stringify(['REFUND', command.refundId, command.lineId]);
  }
  if (command.kind === 'REDEEM') {
    source(command.allocationId, 'allocation id'); source(command.orderId, 'order id');
    if (command.drawId !== undefined) source(command.drawId, 'draw id');
    return JSON.stringify(['REDEEM', command.allocationId]);
  }
  if (command.kind === 'EXPIRE') {source(command.runId, 'expiry run id'); return JSON.stringify(['EXPIRE', command.runId]);}
  throw new Error('POINTS_COMMAND_INVALID');
}
function expiryAt(issuedAt: number) {
  const local = new Date(issuedAt + 8 * 3600000), day = local.toISOString().slice(0, 10);
  const midnight = calendarDay(day).getTime();
  const ending = servicePeriods({ruleVersion: 'V31', firstStartDay: day, anchorDay: local.getUTCDate()}, 12, 1)[0].endDayExclusive;
  return calendarDay(ending).getTime() - 8 * 3600000 + (issuedAt + 8 * 3600000 - midnight);
}
function orderedGrants(state: PointsLedger) {
  return [...state.grants].sort((a, b) => a.expiresAt - b.expiresAt || a.issuedAt - b.issuedAt || a.id.localeCompare(b.id));
}
function validate(state: PointsLedger) {
  if (state.ruleVersion !== RULE_VERSION) throw new Error('POINTS_RULE_UNSUPPORTED');
  source(state.customerId, 'customer id'); integer(state.revision, 'revision'); instant(state.updatedAt, 'updatedAt');
  integer(state.netConsumptionFen, 'net consumption'); integer(state.pendingReversalPoints, 'pending reversal');
  if (new Set(state.lines.map(l => l.id)).size !== state.lines.length ||
    new Set(state.settlements.map(s => s.key)).size !== state.settlements.length ||
    new Set(state.grants.map(g => g.id)).size !== state.grants.length ||
    new Set(state.appliedCommands.map(c => c.key)).size !== state.appliedCommands.length) throw new Error('POINTS_LEDGER_DUPLICATE');
  const lines = new Map(state.lines.map(l => [l.id, lineSnapshot(l)]));
  let net = 0n;
  const perLine = new Map<string, bigint>();
  for (const receipt of state.settlements) {
    money(receipt.amountFen, 'receipt amount'); money(receipt.refundedAmountFen, 'refunded amount');
    const line = lines.get(receipt.lineId);
    if (!line || receipt.key !== settlementKey(receipt.sourceType, receipt.sourceId, receipt.lineId) ||
      receipt.refundedAmountFen > receipt.amountFen || receipt.eligible !== eligibleKinds.has(line.feeKind)) throw new Error('POINTS_LEDGER_SOURCE_INVALID');
    const remaining = BigInt(receipt.amountFen) - BigInt(receipt.refundedAmountFen);
    perLine.set(line.id, (perLine.get(line.id) ?? 0n) + remaining);
    if (receipt.eligible) net += remaining;
  }
  if (safeFen(net) !== state.netConsumptionFen || [...perLine].some(([id, amount]) => amount > BigInt(lines.get(id)!.amountFen))) throw new Error('POINTS_LEDGER_AMOUNT_INVALID');
  let active = 0, available = 0;
  for (const grant of state.grants) {
    source(grant.id, 'grant id'); instant(grant.issuedAt, 'issuedAt'); instant(grant.expiresAt, 'expiresAt');
    if (grant.expiresAt !== expiryAt(grant.issuedAt)) throw new Error('POINTS_GRANT_EXPIRY_INVALID');
    for (const field of ['issuedPoints', 'availablePoints', 'spentPoints', 'expiredPoints', 'debtOffsetPoints', 'reversedPoints'] as const) integer(grant[field], field);
    if (grant.issuedPoints !== grant.availablePoints + grant.spentPoints + grant.expiredPoints + grant.debtOffsetPoints + grant.reversedPoints) throw new Error('POINTS_GRANT_BALANCE_INVALID');
    active += grant.issuedPoints - grant.reversedPoints; available += grant.availablePoints;
  }
  if (active !== Math.floor(state.netConsumptionFen / THRESHOLD_FEN) || state.pendingReversalPoints && available) throw new Error('POINTS_LEDGER_BALANCE_INVALID');
}

export function createPointsLedger(customerId: string): PointsLedger {
  source(customerId, 'customer id');
  return {ruleVersion: RULE_VERSION, customerId, revision: 0, updatedAt: 0, netConsumptionFen: 0, pendingReversalPoints: 0,
    lines: [], settlements: [], grants: [], events: [], appliedCommands: []};
}

/**
 * Pure account transition. SETTLE/REFUND inputs must come from verified successful financial rows,
 * not provider payloads or customer prices. The caller verifies fee ownership, qualified product,
 * completed deposit allocation and actual-use evidence, then locks this customer account.
 * Persist the returned state/events and successful inventory redraw in the SAME transaction with
 * an expected-revision compare-and-set; rollback both if allocation fails. No payment is performed here.
 * `at` is server posting/issuance time. Financial occurrence time remains on the referenced source row.
 */
export function applyPointsCommand(state: PointsLedger, command: PointsCommand, context: {expectedRevision: number; at: number}): PointsCommandResult {
  validate(state);
  const key = pointsCommandKey(command), requestHash = canonicalHash(command);
  if (command.customerId !== state.customerId) throw new Error('POINTS_CUSTOMER_MISMATCH');
  const previous = state.appliedCommands.find(c => c.key === key);
  if (previous) {
    if (previous.requestHash !== requestHash) throw new Error('POINTS_IDEMPOTENCY_CONFLICT');
    return {state, events: [], replayed: true};
  }
  integer(context.expectedRevision, 'expectedRevision'); instant(context.at, 'posting time');
  if (context.expectedRevision !== state.revision) throw new Error('POINTS_REVISION_CONFLICT');
  if (context.at < state.updatedAt) throw new Error('POINTS_TIME_REVERSED');
  const next = structuredClone(state), events: PointsEvent[] = [];
  const emit = (event: Omit<PointsEvent, 'id' | 'commandKey'>) => {
    events.push({...event, id: JSON.stringify([state.customerId, state.revision + 1, events.length]), commandKey: key});
  };
  for (const grant of orderedGrants(next)) if (grant.expiresAt <= context.at && grant.availablePoints) {
    const points = grant.availablePoints; grant.availablePoints = 0; grant.expiredPoints += points;
    emit({kind: 'EXPIRE', at: grant.expiresAt, grantId: grant.id, points, amountFen: 0});
  }
  const beforeThreshold = Math.floor(next.netConsumptionFen / THRESHOLD_FEN);
  if (command.kind === 'SETTLE') {
    const line = lineSnapshot(command.line), priorLine = next.lines.find(l => l.id === line.id);
    if (priorLine && canonicalHash(priorLine) !== canonicalHash(line)) throw new Error('POINTS_LINE_CHANGED');
    const eligible = eligibleKinds.has(line.feeKind);
    if (command.sourceType === 'DEPOSIT_OFFSET' && eligible) source(command.actualUseEvidenceId!, 'actual use evidence');
    const used = next.settlements.filter(s => s.lineId === line.id).reduce((sum, s) => sum + BigInt(s.amountFen) - BigInt(s.refundedAmountFen), 0n);
    if (used + BigInt(command.amountFen) > BigInt(line.amountFen)) throw new Error('POINTS_LINE_CAPACITY_EXCEEDED');
    if (!priorLine) next.lines.push(line);
    next.settlements.push({key: settlementKey(command.sourceType, command.sourceId, line.id), sourceType: command.sourceType,
      sourceId: command.sourceId, lineId: line.id, amountFen: command.amountFen, refundedAmountFen: 0, eligible,
      ...(command.actualUseEvidenceId ? {actualUseEvidenceId: command.actualUseEvidenceId} : {})});
    const delta = eligible ? command.amountFen : 0;
    next.netConsumptionFen = safeFen(BigInt(next.netConsumptionFen) + BigInt(delta));
    emit({kind: 'SETTLEMENT', at: context.at, points: 0, amountFen: delta, sourceLineId: line.id,
      settlementKey: settlementKey(command.sourceType, command.sourceId, line.id), orderId: line.orderId});
    const points = Math.floor(next.netConsumptionFen / THRESHOLD_FEN) - beforeThreshold;
    if (points) {
      const offset = Math.min(points, next.pendingReversalPoints);
      const grant: PointsGrant = {id: JSON.stringify([state.customerId, 'grant', key]), issuedAt: context.at, expiresAt: expiryAt(context.at),
        issuedPoints: points, availablePoints: points - offset, spentPoints: 0, expiredPoints: 0, debtOffsetPoints: offset, reversedPoints: 0};
      next.grants.push(grant); next.pendingReversalPoints -= offset;
      emit({kind: 'GRANT', at: context.at, points, amountFen: 0, grantId: grant.id, sourceLineId: line.id});
      if (offset) emit({kind: 'DEBT_OFFSET', at: context.at, points: offset, amountFen: 0, grantId: grant.id, sourceLineId: line.id});
    }
  } else if (command.kind === 'REFUND') {
    const receipt = next.settlements.find(s => s.key === settlementKey(command.sourceType, command.sourceId, command.lineId));
    if (!receipt) throw new Error('POINTS_REFUND_SOURCE_NOT_FOUND');
    if (receipt.refundedAmountFen + command.amountFen > receipt.amountFen) throw new Error('POINTS_REFUND_CAPACITY_EXCEEDED');
    receipt.refundedAmountFen += command.amountFen;
    const delta = receipt.eligible ? command.amountFen : 0;
    next.netConsumptionFen = safeFen(BigInt(next.netConsumptionFen) - BigInt(delta));
    emit({kind: 'REFUND', at: context.at, points: 0, amountFen: delta ? -delta : 0, sourceLineId: receipt.lineId,
      settlementKey: receipt.key, refundId: command.refundId});
    let remaining = beforeThreshold - Math.floor(next.netConsumptionFen / THRESHOLD_FEN);
    // Expired but never-spent grants do not create a debt for a benefit the customer never used.
    for (const bucket of ['availablePoints', 'expiredPoints', 'spentPoints', 'debtOffsetPoints'] as const) {
      for (const grant of orderedGrants(next)) {
        const points = Math.min(remaining, grant[bucket]); if (!points) continue;
        grant[bucket] -= points; grant.reversedPoints += points; remaining -= points;
        if (bucket === 'spentPoints' || bucket === 'debtOffsetPoints') next.pendingReversalPoints += points;
        emit({kind: 'REVERSE', at: context.at, points, amountFen: 0, grantId: grant.id, sourceLineId: receipt.lineId, reversalFrom: bucket});
      }
    }
    if (remaining) throw new Error('POINTS_REVERSAL_BALANCE_INVALID');
  } else if (command.kind === 'REDEEM') {
    const grant = orderedGrants(next).find(g => g.availablePoints && g.expiresAt > context.at);
    if (next.pendingReversalPoints || !grant) throw new Error('POINTS_INSUFFICIENT');
    grant.availablePoints--; grant.spentPoints++;
    emit({kind: 'REDEEM', at: context.at, points: 1, amountFen: 0, grantId: grant.id,
      allocationId: command.allocationId, orderId: command.orderId, ...(command.drawId ? {drawId: command.drawId} : {})});
  }
  next.revision++; next.updatedAt = context.at; next.events.push(...events);
  next.appliedCommands.push({key, requestHash, eventIds: events.map(e => e.id)});
  validate(next);
  return {state: next, events, replayed: false};
}

/** Read-only view suppresses expired availability even before an expiry job has posted its audit event. */
export function pointsLedgerView(state: PointsLedger, at: number): PointsLedgerView {
  validate(state); instant(at, 'view time');
  if (at < state.updatedAt) throw new Error('POINTS_HISTORICAL_VIEW_UNSUPPORTED');
  const expiries = new Map<number, number>(); let availablePoints = 0, expiredUnpostedPoints = 0;
  for (const grant of state.grants) {
    if (grant.expiresAt <= at) expiredUnpostedPoints += grant.availablePoints;
    else if (grant.availablePoints) {
      availablePoints += grant.availablePoints;
      expiries.set(grant.expiresAt, (expiries.get(grant.expiresAt) ?? 0) + grant.availablePoints);
    }
  }
  const progressFen = state.netConsumptionFen % THRESHOLD_FEN;
  return {customerId: state.customerId, revision: state.revision, availablePoints, pendingReversalPoints: state.pendingReversalPoints,
    netConsumptionFen: state.netConsumptionFen, thresholdPoints: Math.floor(state.netConsumptionFen / THRESHOLD_FEN),
    progressFen, nextPointRequiresFen: THRESHOLD_FEN - progressFen,
    expiring: [...expiries].sort(([a], [b]) => a - b).map(([expiresAt, points]) => ({expiresAt, points})), expiredUnpostedPoints};
}
