-- B08 uses the existing physical receipt and customer-confirmed electronic handover.
-- No fabricated B02 draw or second subscription segment for a designated vehicle.
CREATE UNIQUE INDEX "LBDPay_order_scope_key" ON "LuxuryBlindBoxDesignationCheckout" ("id","orderId","customerId");
CREATE TABLE "LuxuryBlindBoxDesignationTransfer" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "checkoutId" TEXT NOT NULL,
 "handoverId" TEXT NOT NULL,
 "leg" TEXT NOT NULL,
 "revision" INTEGER NOT NULL,
 "source" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL,
 "createdBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL,
 "commandHash" TEXT NOT NULL,
 "idempotencyKey" TEXT NOT NULL,
 CONSTRAINT "LBDT_checkout_fkey" FOREIGN KEY ("checkoutId","orderId","customerId")
  REFERENCES "LuxuryBlindBoxDesignationCheckout"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDT_handover_fkey" FOREIGN KEY ("handoverId","orderId","customerId")
  REFERENCES "Handover"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDT_values" CHECK (
  ("leg"='DESIGNATED_DELIVERY' AND "revision">=1 OR "leg" IN ('ORIGINAL_RETURN','DESIGNATED_RETURN') AND "revision"=1)
  AND jsonb_typeof("source")='object' AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
  AND char_length(trim("createdBy"))>0 AND char_length(trim("idempotencyKey")) BETWEEN 8 AND 128)
);
CREATE UNIQUE INDEX "LBDT_handover_key" ON "LuxuryBlindBoxDesignationTransfer" ("handoverId");
CREATE UNIQUE INDEX "LBDT_handover_scope_key" ON "LuxuryBlindBoxDesignationTransfer" ("handoverId","orderId","customerId");
CREATE UNIQUE INDEX "LBDT_revision_key" ON "LuxuryBlindBoxDesignationTransfer" ("checkoutId","leg","revision");
CREATE UNIQUE INDEX "LBDT_command_key" ON "LuxuryBlindBoxDesignationTransfer" ("orderId","idempotencyKey");

ALTER TABLE "LuxuryBlindBoxDesignationOffer" DROP CONSTRAINT "LBDO_values_check";
ALTER TABLE "LuxuryBlindBoxDesignationOffer" ADD CONSTRAINT "LBDO_values_check" CHECK (
 "createdAt"<"expiresAt" AND "expiresAt"<="startsAt" AND "startsAt"<"endsAt"
 AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
 AND jsonb_typeof("source")='object'
 AND ((("status"='HELD' AND "revision"=0 OR "status"='CONFIRMED' AND "revision"=1)
  AND "releasedAt" IS NULL AND "releasedBy" IS NULL AND "releaseReason" IS NULL)
 OR (("status" IN ('EXPIRED','RELEASED') AND "revision"=1 OR "status" IN ('CANCELLED','COMPLETED') AND "revision"=2)
 AND "releasedAt" IS NOT NULL AND "releasedBy" IS NOT NULL AND "releaseReason" IS NOT NULL AND LENGTH(TRIM("releaseReason"))>0))
);
