import {designationBillType} from '../luxury-blindbox/designation-checkout-policy';
import {retentionBillType} from '../luxury-blindbox/retention';
import {guardRetentionBill} from '../luxury-blindbox/retention-billing';
import {advanceBill} from '../luxury-blindbox/flex-advance';
import {paidAdvances} from '../luxury-blindbox/flex-advance-funding';
import {verifiedDrawUse} from '../luxury-blindbox/segment-source';
import {isDrawRule} from '../luxury-blindbox/draw-release';
import {blindBoxKind} from '../luxury-blindbox/reservations';
import {HttpException} from '@nestjs/common';
import type {Payment, Prisma} from '@prisma/client';
import {billBalanceInclude, balanceFromBill} from '../billing/bill-balance';
import {depositApplicationAmount, depositApplicationInclude, depositPaymentCapacity} from '../billing/deposit-applications';
import {normalRefundAmount, refundReceiptIdentity} from '../billing/refund-proof';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';
import {guardScenarioCharge} from '../luxury-scenarios/finance';
import {assertSegmentSource, subscriptionSource} from '../luxury-subscription/read';
import {dayValue, segmentCalendar, startAt} from '../luxury-subscription/rules';
import {lockOrder} from '../offline-documents/readiness';
import {refundedPointCommands, settledBillPointCommands, type PointsBillProof, type PointsRefundProof} from './financial-projection';
import {pointsCommandKey, type PointsCommand, type PointsFeeLine, type PointsLedger} from './ledger';
import {lockLuxuryPoints, postLuxuryPoints} from './persistence';
import {verifiedBlindBoxInitialRent} from './blindbox-rent';

type Tx = Prisma.TransactionClient;
const include = {...billBalanceInclude, order: true, luxurySegment: true, scenarioQuote: true} as const;
type SourceBill = Prisma.BillGetPayload<{include: typeof include}>;
const lineId = (billId: string, kind: PointsFeeLine['feeKind']) => `${billId}:${kind}`;

function trustedPayment(payment: Payment) {
  return payment.status === 'SUCCEEDED' && !!payment.providerTransactionId && !!payment.succeededAt &&
    (!payment.appId || payment.appId === luxuryAppId) && !payment.reconciliationRequired;
}
function asLine(bill: SourceBill, feeKind: PointsFeeLine['feeKind'], amountFen: number): PointsFeeLine {
  return {id: lineId(bill.id, feeKind), orderId: bill.orderId, product: bill.order.businessKind===blindBoxKind?'BLIND_BOX':'MAINCAR', feeKind, amountFen};
}

async function actualRentUse(tx: Tx, bill: SourceBill, at: Date) {
  const segment = bill.luxurySegment;
  if (!segment?.deliveryHandoverId || !segment.actualDeliveryAt || !['ACTIVE', 'RETURNED'].includes(segment.status)) return null;
  const h = await tx.handover.findFirst({where: {id: segment.deliveryHandoverId, orderId: bill.orderId,
    customerId: bill.customerId, luxurySegmentId: segment.id, type: 'DELIVERY', status: 'COMPLETED', changeId: null}});
  if (!h?.actualAt || +h.actualAt !== +segment.actualDeliveryAt || !h.assignmentId || h.vehicleId !== segment.vehicleId) return null;
  const [assignment, period] = await Promise.all([
    tx.vehicleAssignment.findFirst({where: {id: h.assignmentId, deliveryHandoverId: h.id, orderId: bill.orderId,
      customerId: bill.customerId, vehicleId: h.vehicleId!}}),
    tx.usagePeriod.findFirst({where: {orderId: bill.orderId, luxurySegmentId: segment.id, sequence: bill.sequence,
      status: {not: 'CANCELLED'}, account: {orderId: bill.orderId, customerId: bill.customerId}}}),
  ]);
  if (!assignment || +assignment.startAt !== +h.actualAt || !period?.segmentSequence ||
    segment.status === 'RETURNED' && (!segment.actualReturnAt || period.segmentSequence > segment.chargedMonths)) return null;
  const month = segmentCalendar(dayValue(segment.startDate), segment.months)[period.segmentSequence - 1];
  if (!month || dayValue(period.startDate) !== month.startDay || dayValue(period.endDate) !== month.endDayExclusive) return null;
  const start = +startAt(month.startDay);
  const end = +startAt(month.endDayExclusive);
  return Math.max(start, +h.actualAt) < Math.min(end, +at, segment.actualReturnAt?.getTime() ?? +at) ? h.id : null;
}

async function verifiedBill(tx: Tx, bill: SourceBill, at: Date): Promise<PointsBillProof | null> {
  const {order, orderId, customerId, luxurySegment: segment} = bill;
  if (order.id !== orderId || order.customerId!==customerId || order.originAppId!==luxuryAppId || order.contractMode!=='ELECTRONIC') return null;
  const blindBox = order.businessKind === blindBoxKind;
  const plan = order.finalPlanSnapshot as {blindBoxPackageSnapshot?: {ruleVersionId?: string}; blindBoxReservation?: {id?: string}} | null;
  if (blindBox) {
    if (!isDrawRule(plan?.blindBoxPackageSnapshot?.ruleVersionId) ||
      !['SUBSCRIPTION', retentionBillType].includes(bill.type)) return null;
  } else if (order.businessKind !== 'LUXURY_MAINCAR' || !mainCarScenePricingRule(order) || bill.type === retentionBillType) return null;
  if (bill.status !== 'PAID' || !['SUBSCRIPTION', 'LUXURY_SCENE',retentionBillType].includes(bill.type) ||
    bill.payments.some(payment => ['CREATING', 'PENDING'].includes(payment.status))) return null;
  const balance = balanceFromBill(bill);
  if (balance.netCashAppliedAmount !== bill.paidAmount || balance.payableAmount || balance.cashRefundDueAmount || balance.creditAmount || !balance.effectiveReceivableAmount) return null;

  let lines: PointsFeeLine[];
  const actualRetention=bill.type===retentionBillType?await guardRetentionBill(tx,bill,order,at):null;
  if(actualRetention){
    lines=[asLine(bill,retentionBillType,balance.effectiveReceivableAmount)];
  }else if (blindBox) {
    const reservationId = plan?.blindBoxReservation?.id;
    const later=advanceBill(bill,order);
    const eligible=async()=>{
      if(!reservationId)return false;
      if(!later)return verifiedBlindBoxInitialRent(tx,bill,reservationId);
      const proof=await verifiedDrawUse(tx,orderId,at);
      const identity=await tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId,appId:luxuryAppId}}});
      if(!identity||proof.r.id!==reservationId)return false;
      const paid=await paidAdvances(tx,proof,identity.openId);
      return paid.some(e=>e.kind==='PAY'&&e.billId===bill.id&&e.sequence===bill.sequence&&e.at<=+at);
    };
    if (bill.depositApplications.length || balance.serviceReductionAmount || !await eligible()) {
      await review(tx, 'bills', bill.id, later?'DRAW_ADVANCE_FUNDS_UNVERIFIED':'BLIND_BOX_INITIAL_FUNDS_UNVERIFIED');
      return null;
    }
    lines = [asLine(bill, 'SUBSCRIPTION_RENT', balance.effectiveReceivableAmount)];
  }else if (bill.type === 'SUBSCRIPTION') {
    const {subscription} = await subscriptionSource(tx, orderId);
    assertSegmentSource(segment, subscription);
    if (bill.amount !== subscription.monthlyFeeAmount || !['CONFIRMED', 'ACTIVE', 'RETURNED'].includes(segment!.status)) return null;
    lines = [asLine(bill, 'SUBSCRIPTION_RENT', balance.effectiveReceivableAmount)];
  } else {
    if (balance.serviceReductionAmount || bill.depositApplications.length || !bill.scenarioQuote || !await guardScenarioCharge(tx, bill)) return null;
    const quote = bill.scenarioQuote.snapshot as unknown as {price: {upgradeFen: number; serviceFeeFen: number; transportFen: number}};
    lines = [asLine(bill, 'MAINCAR_SCENE_UPGRADE', quote.price.upgradeFen),
      asLine(bill, 'SWAP_SERVICE', quote.price.serviceFeeFen), asLine(bill, 'TRANSPORT', quote.price.transportFen)]
      .filter(line => line.amountFen > 0);
  }

  const funding: PointsBillProof['funding'][number][] = [];
  for (const p of bill.payments.filter(p => p.status === 'SUCCEEDED')) {
    if (!trustedPayment(p) || p.allocations.some(a => !a.releasedAt) ||
      p.refunds.some(r => ['PROCESSING', 'PENDING_APPROVAL'].includes(r.status))) return null;
    const cash = p.amount - p.refunds.filter(r => r.status === 'SUCCEEDED').reduce((sum, r) => sum + r.amount, 0);
    if (cash > 0) funding.push({kind: 'PAYMENT', id: p.id, amountFen: cash});
  }
  if (bill.depositApplications.length) {
    const actualUseEvidenceId = actualRetention?.receiptId ?? await actualRentUse(tx, bill, at);
    if (!actualUseEvidenceId) return null;
    for (const a of bill.depositApplications) {
      const value = depositApplicationAmount(a);
      if (!value) continue;
      const p = await tx.payment.findFirst({where: {id: a.sourcePaymentId, billId: a.sourceDepositBillId, customerId},
        include: {refunds: true, bill: true, depositApplications: {include: depositApplicationInclude}}});
      if (!p || !trustedPayment(p) || p.bill.orderId !== orderId || p.bill.customerId !== customerId ||
        !['DEPOSIT', 'DEPOSIT_ADJUSTMENT'].includes(p.bill.type) || a.targetBillId !== bill.id) return null;
      depositPaymentCapacity(p, p.depositApplications);
      funding.push({kind: 'DEPOSIT_OFFSET', id: a.id, amountFen: value, actualUseEvidenceId});
    }
  }
  return {customerId, orderId, billStatus: bill.status, amountFen: balance.effectiveReceivableAmount, lines, funding};
}

async function review(tx: Tx, type: 'bills' | 'refunds', id: string, code: string) {
  const action = 'LUXURY_POINTS_SOURCE_REVIEW';
  if (!await tx.auditLog.findFirst({where: {resourceType: type, resourceId: id, action}, select: {id: true}}))
    await audit(tx, 'luxury-points', action, type, id, {code}, 'SYSTEM');
}

/** Only a newly verified receipt reaches this hook. A projection failure must not reverse real money. */
export async function recordBlindBoxReceiptPoints(tx: Tx, bill: {id: string; type: string}, at: Date) {
  if (process.env.LUXURY_POINTS_ACCRUAL_ENABLED !== 'true' || !['SUBSCRIPTION', retentionBillType].includes(bill.type)) return;
  await tx.$executeRaw`SAVEPOINT blind_box_points`;
  try {
    await recordLuxuryPointsBill(tx, bill.id, at);
  } catch (error) {
    // Preserve Db.serial's retry policy for concurrent point accounts and redraws.
    const dbError = error as {code?: string; meta?: {code?: string}};
    if (dbError?.code === 'P2034' || dbError?.code === 'P2010' && ['40001','40P01'].includes(dbError.meta?.code ?? '')) throw error;
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT blind_box_points`;
    await review(tx, 'bills', bill.id, 'BLIND_BOX_POINTS_POSTING_FAILED');
  }
  await tx.$executeRaw`RELEASE SAVEPOINT blind_box_points`;
}

/** Run with the order lock, in the transaction that verified and applied the cash or deposit. */
export async function recordLuxuryPointsBill(tx: Tx, billId: string, at: Date) {
  const ref = await tx.bill.findUnique({where: {id: billId}, select: {type: true, orderId: true}});
  if (!ref || !['SUBSCRIPTION', 'LUXURY_SCENE',retentionBillType].includes(ref.type)) return;
  await lockOrder(tx, ref.orderId);
  const bill = await tx.bill.findUniqueOrThrow({where: {id: billId}, include});
  let proof: PointsBillProof | null;
  try { proof = await verifiedBill(tx, bill, at); }
  catch (error) {
    if (!(error instanceof HttpException) || ![404, 409].includes(error.getStatus())) throw error;
    await review(tx, 'bills', billId, 'BILL_SOURCE_UNVERIFIED');
    return;
  }
  if (!proof) return;
  const commands = settledBillPointCommands(proof);
  if (!commands.length) {
    await review(tx, 'bills', billId, 'FEE_ALLOCATION_UNRESOLVED');
    return;
  }
  const state = await lockLuxuryPoints(tx, bill.customerId);
  const prior = new Map(state?.settlements.map(row => [row.key, row]));
  const known = new Map(state?.lines.map(row => [row.id, row]));
  const newCommands = [];
  for (const command of commands) {
    if (command.kind !== 'SETTLE') continue;
    const recorded = prior.get(JSON.stringify([command.sourceType, command.sourceId, command.line.id]));
    if (recorded) {
      if (recorded.amountFen - recorded.refundedAmountFen !== command.amountFen) {
        await review(tx, 'bills', billId, 'POSTED_ALLOCATION_CHANGED');
        return;
      }
      continue;
    }
    if (command.sourceType === 'PAYMENT' && bill.payments.find(p => p.id === command.sourceId)?.refunds.some(r => r.status === 'SUCCEEDED')) {
      await review(tx, 'bills', billId, 'PREEXISTING_REFUND_ALLOCATION');
      return;
    }
    const original = known.get(command.line.id);
    if (original && command.line.amountFen > original.amountFen) {
      await review(tx, 'bills', billId, 'POSTED_FEE_CHANGED');
      return;
    }
    newCommands.push(original ? {...command, line: original} : command);
  }
  const postedAt = state && state.updatedAt > +at ? new Date(state.updatedAt) : at;
  for (const command of newCommands) await postLuxuryPoints(tx, command, postedAt);
}

async function approvedSceneRefundSplit(tx: Tx, state: PointsLedger, refund: Prisma.RefundGetPayload<{include: {obligation: true}}>, billId: string) {
  const obligation = refund.obligation;
  if (!obligation || obligation.sourceKind !== 'SEGMENT_REDUCTION' || obligation.paymentId !== refund.paymentId ||
    obligation.customerId !== refund.customerId || obligation.amount !== refund.amount || obligation.sourceHash !== canonicalHash(obligation.source)) return undefined;
  const reduction = await tx.luxurySegmentBillReduction.findFirst({where: {id: obligation.sourceId, billId, customerId: refund.customerId}});
  const input = obligation.source as {billId?: string; paymentId?: string; reductionId?: string; reductionHash?: string};
  if (!reduction || input.billId !== billId || input.paymentId !== refund.paymentId || input.reductionId !== reduction.id ||
    input.reductionHash !== reduction.sourceHash || reduction.sourceHash !== canonicalHash(reduction.source) ||
    reduction.amount !== refund.amount) return undefined;
  const change = reduction.source as {reason?: string; refs?: {settlementId?: string; settlementHash?: string}};
  if (change.reason !== 'SCENE_EARLY_RETURN' || !change.refs?.settlementId) return undefined;
  const early = await tx.luxurySceneEarlyReturnSettlement.findFirst({where: {id: change.refs.settlementId, billId,
    orderId: reduction.orderId, customerId: refund.customerId, status: 'EXECUTED', executedAt: {not: null}}});
  if (!early || early.sourceHash !== change.refs.settlementHash || early.sourceHash !== canonicalHash(early.source)) return undefined;
  const result = early.source as {billId?: string; amounts?: {upgradeFen: number; serviceFeeFen: number; transportFen: number}};
  if (result.billId !== billId || !result.amounts) return undefined;
  const kinds = [['MAINCAR_SCENE_UPGRADE', 'upgradeFen'], ['SWAP_SERVICE', 'serviceFeeFen'], ['TRANSPORT', 'transportFen']] as const;
  const split = kinds.map(([kind, field]) => {
    const id = lineId(billId, kind);
    const original = state.settlements.find(p => p.lineId === id && p.sourceId === refund.paymentId && p.sourceType === 'PAYMENT');
    return {lineId: id, amountFen: (original?.amountFen ?? 0) - result.amounts![field]};
  });
  return split.every(part => Number.isSafeInteger(part.amountFen) && part.amountFen >= 0)
    ? split.filter(part => part.amountFen > 0) : undefined;
}

/** Called only after an actual provider receipt or independently verified bank receipt was persisted. */
export async function recordLuxuryPointsRefund(tx: Tx, refundId: string, at: Date) {
  const refund = await tx.refund.findUnique({where: {id: refundId}, include: {payment: {include: {bill: {include: {order: {select: {originAppId: true, customerId: true, businessKind: true}}}}}}, obligation: true}});
  if (refund?.payment.bill.type===designationBillType) {
    const {recordDesignationRefundPoints}=await import('./designation-posting');
    return recordDesignationRefundPoints(tx,refundId,at);
  }
  if (!refund || !refundReceiptIdentity(refund) || normalRefundAmount(refund) !== refund.amount ||
    refund.customerId !== refund.payment.customerId || refund.customerId !== refund.payment.bill.customerId ||
    refund.customerId !== refund.payment.bill.order.customerId || refund.payment.bill.order.originAppId !== luxuryAppId ||
    refund.payment.status !== 'SUCCEEDED' || !refund.payment.providerTransactionId ||
    !['SUBSCRIPTION', 'LUXURY_SCENE',retentionBillType].includes(refund.payment.bill.type)) return;
  const {customerId, paymentId} = refund;
  await lockOrder(tx, refund.payment.bill.orderId);
  const state = await lockLuxuryPoints(tx, customerId);
  if (!state) return;
  const possible = state.settlements.filter(row => row.sourceType === 'PAYMENT' && row.sourceId === paymentId);
  if (!possible.some(row => row.eligible)) return;
  const bill = refund.payment.bill;
  const lines = new Map(state.lines.map(line => [line.id, line]));
  if (possible.some(row => {
    const line = lines.get(row.lineId);
    if (line?.orderId !== bill.orderId || row.lineId !== lineId(bill.id, line.feeKind)) return true;
    if (bill.order.businessKind !== blindBoxKind) return line.product === 'BLIND_BOX';
    return line.product !== 'BLIND_BOX' || line.feeKind !== (bill.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_RENT' : retentionBillType);
  })) {
    await review(tx, 'refunds', refundId, 'POSTED_PAYMENT_SOURCE_CHANGED');
    return;
  }
  const proof: PointsRefundProof = {customerId, paymentId, id: refundId, amountFen: refund.amount};
  const prior = await tx.luxuryPointsJournal.findMany({where: {customerId, commandKey: {in: possible.map(row =>
    pointsCommandKey({kind: 'REFUND', customerId, refundId, sourceType: 'PAYMENT', sourceId: paymentId, lineId: row.lineId, amountFen: 1}))}}});
  if (prior.length) {
    const total = prior.reduce((sum, row) => sum + (row.command as unknown as Extract<PointsCommand, {kind: 'REFUND'}>).amountFen, 0);
    if (total !== refund.amount) await review(tx, 'refunds', refundId, 'POSTED_REFUND_CHANGED');
    return;
  }
  const split = refund.payment.bill.type === 'LUXURY_SCENE' ? await approvedSceneRefundSplit(tx, state, refund, refund.payment.billId) : undefined;
  const commands = refundedPointCommands(state, {...proof, split});
  if (!commands) {
    await review(tx, 'refunds', refundId, 'REFUND_ALLOCATION_UNRESOLVED');
    return;
  }
  const postedAt = new Date(Math.max(+at, state.updatedAt));
  for (const command of commands) await postLuxuryPoints(tx, command, postedAt);
}
