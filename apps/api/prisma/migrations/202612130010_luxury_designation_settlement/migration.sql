-- Immutable B07 facts remain scoped to one charge and one actual receipt, including multiple receipts on the same bill.
CREATE TABLE "LuxuryBlindBoxDesignationSettlement" (
 "id" TEXT PRIMARY KEY, "billId" TEXT NOT NULL, "orderId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
 "paymentId" TEXT NOT NULL, "kind" TEXT NOT NULL, "revision" INTEGER NOT NULL, "actorType" TEXT NOT NULL,
 "actorId" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL, "commandHash" TEXT NOT NULL,
 "source" JSONB NOT NULL, "sourceHash" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LBDSet_checkout_fkey" FOREIGN KEY ("billId","orderId","customerId")
 REFERENCES "LuxuryBlindBoxDesignationCheckout"("billId","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDSet_payment_fkey" FOREIGN KEY ("paymentId","billId","customerId")
 REFERENCES "Payment"("id","billId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDSet_scope" CHECK ("revision">0 AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("source")='object' AND (("actorType"='CUSTOMER' AND "actorId"="customerId" AND "kind" IN ('REQUEST','OPINION'))
  OR ("actorType"='ADMIN' AND "kind" IN ('ASSESS','APPROVE','REVISE'))))
);
CREATE UNIQUE INDEX "LBDSet_revision_key" ON "LuxuryBlindBoxDesignationSettlement"("paymentId","revision");
CREATE UNIQUE INDEX "LBDSet_command_key" ON "LuxuryBlindBoxDesignationSettlement"("actorType","actorId","idempotencyKey");
CREATE INDEX "LBDSet_order_idx" ON "LuxuryBlindBoxDesignationSettlement"("orderId","billId");

-- The second revision releases a paid reservation, preserving the receipt and original quote.
ALTER TABLE "LuxuryBlindBoxDesignationOffer" DROP CONSTRAINT "LBDO_values_check";
ALTER TABLE "LuxuryBlindBoxDesignationOffer" ADD CONSTRAINT "LBDO_values_check" CHECK (
 "createdAt"<"expiresAt" AND "expiresAt"<="startsAt" AND "startsAt"<"endsAt"
 AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
 AND jsonb_typeof("source")='object'
 AND ((("status"='HELD' AND "revision"=0 OR "status"='CONFIRMED' AND "revision"=1)
  AND "releasedAt" IS NULL AND "releasedBy" IS NULL AND "releaseReason" IS NULL)
 OR (("status" IN ('EXPIRED','RELEASED') AND "revision"=1 OR "status"='CANCELLED' AND "revision"=2)
 AND "releasedAt" IS NOT NULL AND "releasedBy" IS NOT NULL AND "releaseReason" IS NOT NULL AND LENGTH(TRIM("releaseReason"))>0))
);
