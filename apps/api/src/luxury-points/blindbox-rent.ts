import type {Bill, Payment, Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {initialBlindBoxBillMatches} from '../luxury-blindbox/initial-payments';
import {requireSignedDraw} from '../luxury-blindbox/r4-contract';
import {isDrawRule} from '../luxury-blindbox/draw-release';
import {flexRule} from '../luxury-blindbox/flex-policy';
import type {BlindBoxReservation} from '../luxury-blindbox/reservations';
import {blindBoxReservationStore} from '../luxury-blindbox/reservations-store';

type Signed = Omit<Awaited<ReturnType<typeof requireSignedDraw>>, 'contractId'>;
type Reservation = Parameters<typeof initialBlindBoxBillMatches>[0] &
  Pick<BlindBoxReservation, 'appId' | 'packageHash' | 'ruleVersionId' | 'expiresAt' | 'status'>;
type Receipt = Pick<Payment, 'status' | 'customerId' | 'billId' | 'appId' | 'payerOpenId' | 'merchantId' |
  'providerTransactionId' | 'amount' | 'succeededAt' | 'reconciliationRequired'>;
type RentBill = Parameters<typeof initialBlindBoxBillMatches>[1] & Pick<Bill, 'id' | 'status' | 'paidAmount'> &
  {payments: Receipt[]};

/** Each initial month is a separate cash bill. Never require or reward the security deposit. */
export function blindBoxInitialRentEligible(signed: Signed, reservation: Reservation, bill: RentBill, payerOpenId: string) {
  const rule = reservation.packageSnapshot.ruleVersionId;
  // Only older R4 receipts may omit the version inside the original package.
  if (!isDrawRule(signed.ruleVersionId) || signed.appId !== luxuryAppId ||
    (rule !== undefined && rule !== signed.ruleVersionId) ||
    (signed.ruleVersionId === flexRule && (rule !== flexRule || ![3,6,12].includes(reservation.segmentMonths))) ||
    reservation.ruleVersionId !== signed.ruleVersionId || reservation.packageHash !== signed.packageHash ||
    reservation.appId !== signed.appId || reservation.customerId !== signed.customerId || reservation.orderId !== signed.orderId ||
    !['HELD', 'PROMOTED'].includes(reservation.status) || bill.type !== 'SUBSCRIPTION' ||
    !initialBlindBoxBillMatches(reservation, bill) || bill.status !== 'PAID' || bill.paidAmount !== bill.amount) return false;
  const successful = bill.payments.filter(p => p.status === 'SUCCEEDED');
  // Initial checkout collects the entire monthly bill in one payment. Mixed or reassigned funds need review.
  const p = successful[0];
  return successful.length === 1 && p.billId === bill.id && p.customerId === signed.customerId && p.amount === bill.amount &&
    p.appId === signed.appId && !!payerOpenId && p.payerOpenId === payerOpenId && !!p.merchantId?.trim() &&
    !!p.providerTransactionId?.trim() && !p.reconciliationRequired && !!p.succeededAt &&
    signed.effectiveAt <= p.succeededAt && p.succeededAt < reservation.expiresAt;
}

export async function verifiedBlindBoxInitialRent(tx: Prisma.TransactionClient, bill: RentBill, reservationId: string) {
  // This reads B01, the confirmed quote, its frozen reservation and the actual signed archive. No current catalog data.
  const signed = await requireSignedDraw(tx, bill.orderId);
  const reservation = await blindBoxReservationStore(tx).readReservation(reservationId);
  if (!reservation) return false;
  const identity = await tx.wechatIdentity.findUnique({where: {customerId_appId: {
    customerId: signed.customerId, appId: signed.appId,
  }}, select: {openId: true}});
  return !!identity && blindBoxInitialRentEligible(signed, reservation, bill, identity.openId);
}
