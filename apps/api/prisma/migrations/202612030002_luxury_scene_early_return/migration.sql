BEGIN;
-- CreateTable
CREATE TABLE "LuxurySceneEarlyReturnSettlement" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "customerConfirmedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySceneEarlyReturnSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySceneEarlyReturnSettlement_bookingId_key" ON "LuxurySceneEarlyReturnSettlement"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySceneEarlyReturnSettlement_billId_key" ON "LuxurySceneEarlyReturnSettlement"("billId");

-- CreateIndex
CREATE INDEX "LuxurySceneEarlyReturnSettlement_orderId_status_idx" ON "LuxurySceneEarlyReturnSettlement"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySceneEarlyReturnSettlement_bookingId_orderId_customer_key" ON "LuxurySceneEarlyReturnSettlement"("bookingId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySceneEarlyReturnSettlement_billId_orderId_customerId_key" ON "LuxurySceneEarlyReturnSettlement"("billId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySceneEarlyReturnSettlement_id_orderId_customerId_key" ON "LuxurySceneEarlyReturnSettlement"("id", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "LuxurySceneEarlyReturnSettlement" ADD CONSTRAINT "LuxurySceneEarlyReturnSettlement_bookingId_orderId_custome_fkey" FOREIGN KEY ("bookingId", "orderId", "customerId") REFERENCES "LuxuryScenarioBooking"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySceneEarlyReturnSettlement" ADD CONSTRAINT "LuxurySceneEarlyReturnSettlement_billId_orderId_customerId_fkey" FOREIGN KEY ("billId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "LuxurySceneEarlyReturnSettlement" ADD CONSTRAINT "LuxurySceneEarlyReturnSettlement_state_check" CHECK ("revision" >= 0 AND "status" IN ('PROPOSED','REVIEWED','EXECUTED') AND ("status" = 'PROPOSED' OR ("reviewedBy" IS NOT NULL AND "reviewedBy" <> "createdBy" AND "reviewedAt" IS NOT NULL)) AND ("status" <> 'EXECUTED' OR ("customerConfirmedAt" IS NOT NULL AND "executedAt" IS NOT NULL)));

COMMIT;
