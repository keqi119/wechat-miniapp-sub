BEGIN;
CREATE UNIQUE INDEX "LBDSign_scope_key" ON "LuxuryBlindBoxDesignationSigning" ("id","offerId");
CREATE TABLE "LuxuryBlindBoxDesignationCheckout" (
 "id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "appId" TEXT NOT NULL,
 "offerId" TEXT NOT NULL, "signingId" TEXT NOT NULL, "billId" TEXT NOT NULL, "paymentId" TEXT,
 "amountFen" INTEGER NOT NULL, "status" TEXT NOT NULL DEFAULT 'AWAITING_PAYMENT',
 "source" JSONB NOT NULL, "sourceHash" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
 "paidAt" TIMESTAMP(3), "confirmedAt" TIMESTAMP(3), "voidedAt" TIMESTAMP(3),
 CONSTRAINT "LBDPay_offer_fkey" FOREIGN KEY ("offerId","orderId","customerId") REFERENCES "LuxuryBlindBoxDesignationOffer"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDPay_signing_fkey" FOREIGN KEY ("signingId","offerId") REFERENCES "LuxuryBlindBoxDesignationSigning"("id","offerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDPay_bill_fkey" FOREIGN KEY ("billId","orderId","customerId") REFERENCES "Bill"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDPay_payment_fkey" FOREIGN KEY ("paymentId","billId","customerId") REFERENCES "Payment"("id","billId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDPay_value" CHECK ("amountFen">0 AND "createdAt"<"expiresAt" AND "sourceHash" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("source")='object' AND "source" @> jsonb_build_object('kind','R4_DESIGNATION_PREPAY','orderId',"orderId",
  'offerId',"offerId",'signingId',"signingId",'customerId',"customerId",'appId',"appId",'amountFen',"amountFen")),
 CONSTRAINT "LBDPay_state" CHECK (
  ("status"='AWAITING_PAYMENT' AND "paymentId" IS NULL AND "paidAt" IS NULL AND "confirmedAt" IS NULL AND "voidedAt" IS NULL) OR
  ("status"='CONFIRMED' AND "paymentId" IS NOT NULL AND "paidAt" IS NOT NULL AND "confirmedAt" IS NOT NULL AND "voidedAt" IS NULL
   AND "paidAt">=date_trunc('second',"createdAt") AND "confirmedAt">="createdAt" AND "paidAt"<="confirmedAt" AND "confirmedAt"<"expiresAt") OR
  ("status"='VOID' AND "voidedAt" IS NOT NULL AND "paymentId" IS NULL AND "paidAt" IS NULL AND "confirmedAt" IS NULL) OR
  ("status"='REVIEW' AND "paymentId" IS NOT NULL AND "paidAt" IS NOT NULL AND "confirmedAt" IS NULL))
);
CREATE UNIQUE INDEX "LBDPay_offer_key" ON "LuxuryBlindBoxDesignationCheckout" ("offerId");
CREATE UNIQUE INDEX "LBDPay_signing_key" ON "LuxuryBlindBoxDesignationCheckout" ("signingId");
CREATE UNIQUE INDEX "LBDPay_bill_key" ON "LuxuryBlindBoxDesignationCheckout" ("billId");
CREATE UNIQUE INDEX "LBDPay_payment_key" ON "LuxuryBlindBoxDesignationCheckout" ("paymentId");
CREATE UNIQUE INDEX "LBDPay_signing_scope_key" ON "LuxuryBlindBoxDesignationCheckout" ("signingId","offerId");
CREATE UNIQUE INDEX "LBDPay_offer_scope_key" ON "LuxuryBlindBoxDesignationCheckout" ("offerId","orderId","customerId");
CREATE UNIQUE INDEX "LBDPay_bill_scope_key" ON "LuxuryBlindBoxDesignationCheckout" ("billId","orderId","customerId");
CREATE UNIQUE INDEX "LBDPay_payment_scope_key" ON "LuxuryBlindBoxDesignationCheckout" ("paymentId","billId","customerId");
CREATE UNIQUE INDEX "LBDPay_command_key" ON "LuxuryBlindBoxDesignationCheckout" ("customerId","appId","idempotencyKey");
CREATE INDEX "LBDPay_order_idx" ON "LuxuryBlindBoxDesignationCheckout" ("orderId","status");
ALTER TABLE "LuxuryBlindBoxDesignation" DROP CONSTRAINT "LBDR_status";
ALTER TABLE "LuxuryBlindBoxDesignation" ADD CONSTRAINT "LBDR_status" CHECK (
 ("status"='REQUESTED' AND "closedAt" IS NULL AND "revision"=0) OR
 ("status"='CONFIRMED' AND "closedAt" IS NULL AND "revision"=1) OR
 ("status" IN ('DECLINED','CANCELLED','EXPIRED','CLOSED') AND "closedAt" IS NOT NULL AND "revision">0));
DROP INDEX "LBDR_one_pending";
CREATE UNIQUE INDEX "LBDR_one_pending" ON "LuxuryBlindBoxDesignation" ("orderId") WHERE "status" IN ('REQUESTED','CONFIRMED');
DROP INDEX "LBDO_open_order_key";
CREATE UNIQUE INDEX "LBDO_open_order_key" ON "LuxuryBlindBoxDesignationOffer"("orderId") WHERE "status" IN ('HELD','CONFIRMED');
ALTER TABLE "LuxuryBlindBoxDesignationOffer" DROP CONSTRAINT "LBDO_values_check";
ALTER TABLE "LuxuryBlindBoxDesignationOffer" ADD CONSTRAINT "LBDO_values_check" CHECK (
  "createdAt"<"expiresAt" AND "expiresAt"<="startsAt" AND "startsAt"<"endsAt"
  AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("source")='object'
  AND ((("status"='HELD' AND "revision"=0 OR "status"='CONFIRMED' AND "revision"=1) AND "releasedAt" IS NULL AND "releasedBy" IS NULL AND "releaseReason" IS NULL)
   OR ("status" IN ('EXPIRED','RELEASED') AND "revision"=1 AND "releasedAt" IS NOT NULL
    AND "releasedBy" IS NOT NULL AND "releaseReason" IS NOT NULL AND LENGTH(TRIM("releaseReason"))>0))
 );
-- Install on a new database or after the independently shipped main-car reservation.
-- Keep all pre-existing source checks for non-designation holds, including their expiry.
DO $extend$
DECLARE
 previous TEXT;
 no_checkout TEXT := 'TRUE';
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT previous FROM pg_constraint
 WHERE conrelid='"VehicleHold"'::regclass AND conname='VehicleHold_kind_source_check' AND contype='c' AND convalidated;
 IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='"VehicleHold"'::regclass
    AND attname='checkoutId' AND NOT attisdropped) THEN
  IF position('MAINCAR_CHECKOUT' IN previous)=0 THEN
   RAISE EXCEPTION 'Missing installed main-car checkout constraint';
  END IF;
  no_checkout := '"checkoutId" IS NULL';
 END IF;
 ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
 EXECUTE format($sql$
  ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
   ("designationOfferId" IS NULL AND (%s))
   OR ((%s) AND ("kind"='LUXURY_BLIND_BOX_DESIGNATION' AND "designationOfferId" IS NOT NULL AND "orderId" IS NOT NULL
  AND "capacityRole" IS NOT NULL AND "capacityRole" IN ('OUTBOUND','RETURN')
  AND "blindBoxReservationId" IS NULL AND "blindBoxAllocationId" IS NULL AND "applicationId" IS NULL
  AND "scenarioId" IS NULL AND "changeId" IS NULL AND "quoteId" IS NULL))
  )
 $sql$, previous, no_checkout);
END $extend$;
COMMIT;
