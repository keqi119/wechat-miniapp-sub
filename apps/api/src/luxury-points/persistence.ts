import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {
  applyPointsCommand, createPointsLedger, pointsCommandKey, pointsLedgerView,
  type PointsCommand, type PointsEvent, type PointsLedger,
} from './ledger';

type Tx = Prisma.TransactionClient;
type AccountState = Omit<PointsLedger, 'events' | 'appliedCommands'>;
type RevisionPage = {beforeRevision?: number; limit?: number};
const MAX_REVISION = 2_147_483_647;

function snapshot({events, appliedCommands, ...state}: PointsLedger): Prisma.InputJsonObject {
  return state as unknown as Prisma.InputJsonObject;
}

function loadState(row: {customerId: string; revision: number; state: Prisma.JsonValue}): PointsLedger {
  const state = row.state as unknown as AccountState;
  ensure(state?.customerId === row.customerId && state.revision === row.revision, 409, 'POINTS_ACCOUNT_SOURCE');
  return {...state, events: [], appliedCommands: []};
}

/** Call after locking the owning order, before locking any vehicle for a redraw. */
export async function lockLuxuryPoints(tx: Tx, customerId: string) {
  await tx.$queryRaw`SELECT "customerId" FROM "LuxuryPointsAccount" WHERE "customerId" = ${customerId} FOR UPDATE`;
  const row = await tx.luxuryPointsAccount.findUnique({where: {customerId}});
  return row ? loadState(row) : null;
}

/** Domain-only writer. The transaction owns the verified source and all resulting effects. */
export async function postLuxuryPoints(tx: Tx, command: PointsCommand, at: Date, expectedRevision?: number) {
  const commandKey = pointsCommandKey(command);
  ensure(commandKey.length <= 512, 400, 'POINTS_SOURCE_INVALID');
  const {customerId} = command;
  let state = await lockLuxuryPoints(tx, customerId);
  if (!state) {
    ensure(command.kind === 'SETTLE', 409, 'POINTS_ACCOUNT_SOURCE');
    await tx.luxuryPointsAccount.createMany({data: {customerId, state: snapshot(createPointsLedger(customerId))}, skipDuplicates: true});
    state = await lockLuxuryPoints(tx, customerId);
    ensure(state, 409, 'POINTS_ACCOUNT_SOURCE');
  }
  const requestHash = canonicalHash(command);
  const previous = await tx.luxuryPointsJournal.findUnique({where: {customerId_commandKey: {customerId, commandKey}}});
  if (previous) {
    ensure(previous.requestHash === requestHash, 409, 'POINTS_IDEMPOTENCY_CONFLICT', 'POINTS_IDEMPOTENCY_CONFLICT');
    return {revision: previous.revision, replayed: true, events: previous.events as unknown as PointsEvent[]};
  }
  ensure(expectedRevision === undefined || expectedRevision === state.revision, 409, 'POINTS_REVISION_CONFLICT', 'POINTS_REVISION_CONFLICT');
  ensure(state.revision < MAX_REVISION, 409, 'POINTS_REVISION_RANGE');

  const next = applyPointsCommand(state, command, {expectedRevision: state.revision, at: +at});
  const earliest = pointsLedgerView(next.state, +at).expiring[0]?.expiresAt;
  const revised = await tx.luxuryPointsAccount.updateMany({
    where: {customerId, revision: state.revision},
    data: {revision: next.state.revision, state: snapshot(next.state), nextExpiryAt: earliest === undefined ? null : new Date(earliest)},
  });
  ensure(revised.count === 1, 409, 'POINTS_REVISION_CONFLICT');
  await tx.luxuryPointsJournal.create({data: {
    customerId, revision: next.state.revision, commandKey, requestHash, postedAt: at,
    command: command as unknown as Prisma.InputJsonObject, events: next.events as unknown as Prisma.InputJsonArray,
  }});
  return {revision: next.state.revision, replayed: false, events: next.events};
}

export async function postExpiredLuxuryPoints(tx: Tx, customerId: string, at: Date) {
  const state = await lockLuxuryPoints(tx, customerId);
  if (!state || !pointsLedgerView(state, Math.max(+at, state.updatedAt)).expiredUnpostedPoints) return false;
  const postedAt = new Date(Math.max(+at, state.updatedAt));
  await postLuxuryPoints(tx, {kind: 'EXPIRE', customerId, runId: postedAt.toISOString()}, postedAt, state.revision);
  return true;
}

export async function readLuxuryPoints(tx: Tx, customerId: string, at: Date, page: RevisionPage = {}) {
  const limit = page.limit ?? 20;
  ensure(Number.isSafeInteger(limit) && limit >= 1 && limit <= 50, 400, 'POINTS_PAGE_INVALID');
  ensure(page.beforeRevision === undefined || Number.isSafeInteger(page.beforeRevision) &&
    page.beforeRevision > 0 && page.beforeRevision <= MAX_REVISION, 400, 'POINTS_PAGE_INVALID');

  const row = await tx.luxuryPointsAccount.findUnique({where: {customerId}});
  const state = row ? loadState(row) : createPointsLedger(customerId);
  const {customerId: _customerId, ...summary} = pointsLedgerView(state, Math.max(+at, state.updatedAt));
  const journal = row ? await tx.luxuryPointsJournal.findMany({
    where: {customerId, revision: {lte: state.revision, ...(page.beforeRevision !== undefined ? {lt: page.beforeRevision} : {})}},
    select: {revision: true, events: true}, orderBy: {revision: 'desc'}, take: limit + 1,
  }) : [];
  const grants = new Map(state.grants.map(g => [g.id, g.expiresAt]));
  const lines = new Map(state.lines.map(l => [l.id, l]));
  const events = journal.slice(0, limit).flatMap(({revision, events}) =>
    (events as unknown as PointsEvent[]).map(event => {
      const line = event.sourceLineId ? lines.get(event.sourceLineId) : undefined;
      return {
        id: event.id, revision, kind: event.kind, at: event.at, points: event.points, amountFen: event.amountFen,
        orderId: event.orderId ?? line?.orderId, feeKind: line?.feeKind,
        expiresAt: event.grantId ? grants.get(event.grantId) : undefined,
        pendingReversal: event.kind === 'REVERSE' &&
          (event.reversalFrom === 'spentPoints' || event.reversalFrom === 'debtOffsetPoints'),
      };
    }));
  return {...summary, events, nextBeforeRevision: journal.length > limit ? journal[limit - 1].revision : null};
}
