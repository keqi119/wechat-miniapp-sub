import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {BillingService} from '../src/billing/billing';
import {readLuxuryPoints} from '../src/luxury-points/persistence';
import {recordLuxuryPointsBill} from '../src/luxury-points/financial-sources';

test('verified V3 payments accrue exact fee lines and a verified refund reverses them after accrual is disabled', {
  skip:missingDocuments('maincar')||process.env.NODE_ENV!=='test',
}, async t => {
  const {runScenarioJourney} = await import('./luxury-scenario-fulfillment-fixture');
  const original = process.env.LUXURY_POINTS_ACCRUAL_ENABLED;
  process.env.LUXURY_POINTS_ACCRUAL_ENABLED = 'true';
  t.after(() => {
    if (original === undefined) delete process.env.LUXURY_POINTS_ACCRUAL_ENABLED;
    else process.env.LUXURY_POINTS_ACCRUAL_ENABLED = original;
  });
  await runScenarioJourney(t, 'END_SEGMENT', async ({db, h, customer, booking, order}) => {
    const bill = await db.bill.findFirstOrThrow({where: {scenarioId: booking.id, type: 'LUXURY_SCENE'}, include: {payments: true}});
    const deposit = await db.bill.findFirstOrThrow({where: {orderId: order.id, type: 'DEPOSIT'}});
    const at = new Date();
    const read = () => db.serial(tx => readLuxuryPoints(tx, customer.id, at));
    const first = await read();
    const accrual = first.events.filter(event => event.kind === 'SETTLEMENT' && event.feeKind !== 'SUBSCRIPTION_RENT');
    assert.equal(accrual.reduce((sum, event) => sum + event.amountFen, 0), 320_009);
    assert.deepEqual(new Set(accrual.map(event => event.feeKind)), new Set(['MAINCAR_SCENE_UPGRADE', 'SWAP_SERVICE']));
    await db.serial(async tx => {
      await recordLuxuryPointsBill(tx, bill.id, at);
      await recordLuxuryPointsBill(tx, deposit.id, at);
    });
    assert.deepEqual(await read(), first);

    process.env.LUXURY_POINTS_ACCRUAL_ENABLED = 'false';
    const payment = bill.payments.find(p => p.status === 'SUCCEEDED')!;
    const refund = await db.refund.create({data: {paymentId: payment.id, customerId: customer.id,
      amount: payment.amount, reason: 'synthetic points test', status: 'PROCESSING', requestedBy: 'synthetic'}});
    const billing = new BillingService(db, h.payment);
    const callback = {status: 'SUCCEEDED' as const, amount: refund.amount, totalAmount: payment.amount,
      paymentId: payment.id, providerRefundId: randomUUID(), succeededAt: at.toISOString(),
      nativeStatus: 'SUCCESS' as const, receiptDestination: 'CUSTOMER' as const, evidenceSource: 'CALLBACK' as const};
    await billing.settleRefund(refund.id, callback);
    const after = await read();
    assert.equal(after.netConsumptionFen, first.netConsumptionFen - 320_009);
    assert.equal(after.events.filter(event => event.kind === 'REFUND').length, 2);
    await billing.settleRefund(refund.id, callback);
    assert.deepEqual(await read(), after);
  }, 'CUSTOMER_SCENE', false, 3, true, false, {dailyRent: true});
});
