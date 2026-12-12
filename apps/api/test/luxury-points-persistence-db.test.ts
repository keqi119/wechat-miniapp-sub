import test from 'node:test';
import assert from 'node:assert/strict';
import {randomInt} from 'node:crypto';
import {HttpException} from '@nestjs/common';
import {Db} from '../src/common/db';
import {luxuryAppId} from '../src/business-scope/policy';
import {LuxuryPointsController} from '../src/luxury-points/controller';
import {blindBoxPoints} from '../src/luxury-points/blindbox';
import {postLuxuryPoints, readLuxuryPoints, postExpiredLuxuryPoints} from '../src/luxury-points/persistence';
import type {PointsCommand} from '../src/luxury-points/ledger';

const at = new Date('2026-12-10T10:00:00+08:00');
const expiry = new Date('2027-12-10T10:00:00+08:00');
const guarded = {skip: process.env.NODE_ENV !== 'test'};
const customer = (db: Db) => db.customer.create({data: {mobile: '139' + randomInt(10000000, 99999999)}});
const conflict = (code: string) => (error: unknown) => error instanceof HttpException && error.getStatus() === 409 &&
  (error.getResponse() as {error?: {code?: string}}).error?.code === code;
function cash(customerId: string, id: string, amountFen = 1_000_000, product: 'MAINCAR' | 'BLIND_BOX' = 'MAINCAR'): PointsCommand {
  return {kind: 'SETTLE', customerId, sourceType: 'PAYMENT', sourceId: 'payment-' + id, amountFen,
    line: {id: 'bill-' + id, orderId: 'order-' + id, product, feeKind: 'SUBSCRIPTION_RENT', amountFen}};
}

test('concurrent writes share one customer revision and a replay returns its original journal', guarded, async () => {
  const db = new Db();
  try {
    const owner = await customer(db), stranger = await customer(db);
    const command = cash(owner.id, 'a', 600_000);
    const [a, b] = await Promise.all([
      db.serial(tx => postLuxuryPoints(tx, command, at, 0)),
      db.serial(tx => postLuxuryPoints(tx, command, at, 0)),
    ]);
    assert.equal(Number(a.replayed) + Number(b.replayed), 1);
    assert.deepEqual(a.events, b.events);
    assert.equal(a.revision, 1);
    assert.equal(b.revision, 1);
    assert.equal(await db.luxuryPointsJournal.count({where: {customerId: owner.id}}), 1);

    await assert.rejects(db.serial(tx => postLuxuryPoints(tx, {...command, amountFen: 1}, at)), conflict('POINTS_IDEMPOTENCY_CONFLICT'));
    await assert.rejects(db.serial(tx => postLuxuryPoints(tx, cash(owner.id, 'b', 400_000, 'BLIND_BOX'), at, 0)), conflict('POINTS_REVISION_CONFLICT'));
    await db.serial(tx => postLuxuryPoints(tx, cash(owner.id, 'b', 400_000, 'BLIND_BOX'), at, 1));
    const own = await db.serial(tx => readLuxuryPoints(tx, owner.id, at, {limit: 1}));
    assert.equal(own.availablePoints, 1);
    assert.equal(own.netConsumptionFen, 1_000_000);
    assert.equal(own.nextBeforeRevision, 2);
    assert.deepEqual(own.events.map(e => e.kind), ['SETTLEMENT', 'GRANT']);
    const next = await db.serial(tx => readLuxuryPoints(tx, owner.id, at, {beforeRevision: 2, limit: 1}));
    assert.deepEqual(next.events.map(e => e.kind), ['SETTLEMENT']);
    assert.equal(next.nextBeforeRevision, null);
    assert.equal(await db.serial(tx => readLuxuryPoints(tx, stranger.id, at)).then(r => r.netConsumptionFen), 0);

    await assert.rejects(db.luxuryPointsJournal.update({where: {customerId_revision: {customerId: owner.id, revision: 1}},
      data: {requestHash: '0'.repeat(64)}}), /append.only|immutable/i);
  } finally { await db.$disconnect(); }
});

test('aborted redraw rolls back points and each grant expires with a single immutable event', guarded, async t => {
  const db = new Db();
  try {
    const owner = await customer(db);
    await db.serial(tx => postLuxuryPoints(tx, cash(owner.id, 'a'), at));
    await assert.rejects(db.serial(async tx => {
      await postLuxuryPoints(tx, {kind: 'REDEEM', customerId: owner.id, allocationId: 'allocation-a', orderId: 'order-a', drawId: 'draw-a'}, at);
      throw new Error('synthetic inventory failure');
    }), /synthetic inventory failure/);
    const before = await db.serial(tx => readLuxuryPoints(tx, owner.id, new Date(+expiry - 1)));
    assert.equal(before.availablePoints, 1);
    assert.equal(before.events.some(e => e.kind === 'REDEEM'), false);
    const now = t.mock.method(Date, 'now', () => +expiry);
    assert.equal(await db.serial(tx => blindBoxPoints.lockAvailable(tx, owner.id, new Date(+expiry - 1))), 0);
    now.mock.restore();
    assert.equal((await db.serial(tx => readLuxuryPoints(tx, owner.id, expiry))).availablePoints, 0);
    await db.serial(tx => postExpiredLuxuryPoints(tx, owner.id, expiry));
    await db.serial(tx => postExpiredLuxuryPoints(tx, owner.id, expiry));
    const after = await db.serial(tx => readLuxuryPoints(tx, owner.id, expiry));
    assert.equal(after.expiredUnpostedPoints, 0);
    assert.equal(after.events.filter(e => e.kind === 'EXPIRE').length, 1);
    assert.equal(after.events.find(e => e.kind === 'EXPIRE')?.at, +expiry);
  } finally { await db.$disconnect(); }
});

test('the customer read uses the verified luxury session and rejects a foreign AppID', guarded, async () => {
  const db = new Db();
  try {
    const owner = await customer(db), stranger = await customer(db);
    await db.serial(tx => postLuxuryPoints(tx, cash(owner.id, 'session-read'), at));
    const base = {customerId: owner.id, expiresAt: new Date(Date.now() + 60_000)};
    const native = await db.customerSession.create({data: {...base, id: owner.id + 'luxury', appId: luxuryAppId}});
    const other = await db.customerSession.create({data: {...base, id: owner.id + 'wrong-app', appId: 'wxother'}});
    const controller = new LuxuryPointsController(db);
    const result = await controller.read({limit: '1'}, {session: native, customer: owner, miniappAppId: luxuryAppId});
    assert.equal(result.netConsumptionFen, 1_000_000);
    await assert.rejects(controller.read({}, {session: native, customer: stranger, miniappAppId: luxuryAppId}));
    await assert.rejects(controller.read({}, {session: other, customer: owner, miniappAppId: 'wxother'}));
  } finally { await db.$disconnect(); }
});
