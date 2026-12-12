import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import type {BlindBoxPoints} from '../luxury-blindbox/store';
import {pointsLedgerView} from './ledger';
import {lockLuxuryPoints, postLuxuryPoints} from './persistence';

export const blindBoxPoints: BlindBoxPoints = {
  async lockAvailable(tx, customerId, at) {
    const state = await lockLuxuryPoints(tx, customerId);
    return state ? pointsLedgerView(state, Math.max(+at, Date.now(), state.updatedAt)).availablePoints : 0;
  },

  async spend(tx, customerId, {allocationId, orderId, drawId}, at) {
    const exactDraw = await tx.luxuryBlindBoxDraw.findFirst({
      where: {id: drawId, allocationId, round: 'REDRAW', pointsSpent: 1,
        allocation: {customerId, orderId, appId: luxuryAppId, status: 'DRAWN', redrawCount: 1}},
      select: {revision: true, allocation: {select: {revision: true}}},
    });
    ensure(exactDraw && exactDraw.revision === exactDraw.allocation.revision, 409, 'POINTS_DRAW_SOURCE');
    const state = await lockLuxuryPoints(tx, customerId);
    const postedAt = new Date(Math.max(+at, Date.now(), state?.updatedAt ?? 0));
    ensure(state && pointsLedgerView(state, +postedAt).availablePoints > 0, 409,
      'LUXURY_POINTS_INSUFFICIENT', '可用积分不足，重抽需要 1 积分');
    await postLuxuryPoints(tx, {kind: 'REDEEM', customerId, allocationId, orderId, drawId}, postedAt, state.revision);
  },
};
