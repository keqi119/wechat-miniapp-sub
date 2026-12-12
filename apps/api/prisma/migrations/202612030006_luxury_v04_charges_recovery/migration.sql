BEGIN;

-- AlterTable
ALTER TABLE "LuxurySubscriptionSettlement" ADD COLUMN     "customerDecision" TEXT,
ADD COLUMN     "customerReason" TEXT,
ADD COLUMN     "customerRespondedAt" TIMESTAMP(3),
ADD COLUMN     "resolution" JSONB,
ADD COLUMN     "resolutionCreatedBy" TEXT,
ADD COLUMN     "resolutionHash" TEXT,
ADD COLUMN     "resolutionReviewedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionReviewedBy" TEXT;

-- CreateTable
CREATE TABLE "LuxuryCustomerChargeClaim" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "customerDecision" TEXT,
    "customerReason" TEXT,
    "customerRespondedAt" TIMESTAMP(3),
    "resolution" JSONB,
    "resolutionHash" TEXT,
    "resolutionCreatedBy" TEXT,
    "resolutionReviewedBy" TEXT,
    "resolutionReviewedAt" TIMESTAMP(3),
    "billId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxuryCustomerChargeClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxuryRecoveryCompletion" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "handoverId" TEXT NOT NULL,
    "terminationId" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxuryRecoveryCompletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryCustomerChargeClaim_billId_key" ON "LuxuryCustomerChargeClaim"("billId");

-- CreateIndex
CREATE INDEX "LuxuryCustomerChargeClaim_orderId_status_idx" ON "LuxuryCustomerChargeClaim"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryCustomerChargeClaim_orderId_sourceHash_key" ON "LuxuryCustomerChargeClaim"("orderId", "sourceHash");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryCustomerChargeClaim_orderId_kind_eventKey_key" ON "LuxuryCustomerChargeClaim"("orderId", "kind", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryCustomerChargeClaim_id_orderId_customerId_key" ON "LuxuryCustomerChargeClaim"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryCustomerChargeClaim_billId_orderId_customerId_key" ON "LuxuryCustomerChargeClaim"("billId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryRecoveryCompletion_segmentId_key" ON "LuxuryRecoveryCompletion"("segmentId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryRecoveryCompletion_handoverId_key" ON "LuxuryRecoveryCompletion"("handoverId");

-- CreateIndex
CREATE INDEX "LuxuryRecoveryCompletion_orderId_status_idx" ON "LuxuryRecoveryCompletion"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryRecoveryCompletion_id_orderId_customerId_key" ON "LuxuryRecoveryCompletion"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryRecoveryCompletion_segmentId_orderId_customerId_key" ON "LuxuryRecoveryCompletion"("segmentId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryRecoveryCompletion_handoverId_orderId_customerId_key" ON "LuxuryRecoveryCompletion"("handoverId", "orderId", "customerId");

-- CreateIndex
-- Existing handover evidence scope index retained.

-- CreateIndex
CREATE UNIQUE INDEX "OrderTermination_id_orderId_customerId_key" ON "OrderTermination"("id", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_billId_orderId_customerId_fkey" FOREIGN KEY ("billId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_segmentId_orderId_customerId_fkey" FOREIGN KEY ("segmentId", "orderId", "customerId") REFERENCES "LuxuryServiceSegment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_handoverId_orderId_customerId_fkey" FOREIGN KEY ("handoverId", "orderId", "customerId") REFERENCES "Handover"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_terminationId_orderId_customerId_fkey" FOREIGN KEY ("terminationId", "orderId", "customerId") REFERENCES "OrderTermination"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "LuxurySubscriptionSettlement" DROP CONSTRAINT "LuxurySubscriptionSettlement_kind_check";
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_kind_check" CHECK ("kind" IN ('MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED','CUSTOMER_BREACH'));
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_customer_decision_check" CHECK ("customerDecision" IS NULL OR ("kind"='CUSTOMER_BREACH' AND "customerDecision" IN ('ACCEPTED','OBJECTED') AND "customerRespondedAt" IS NOT NULL));
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_resolution_check" CHECK ("resolution" IS NULL OR ("kind"='CUSTOMER_BREACH' AND "resolutionHash" IS NOT NULL AND "resolutionHash" ~ '^[a-f0-9]{64}$' AND "resolutionCreatedBy" IS NOT NULL));
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_resolution_review_check" CHECK ("resolutionReviewedAt" IS NULL OR ("resolution" IS NOT NULL AND "resolutionReviewedBy" IS NOT NULL AND "resolutionReviewedBy"<>"resolutionCreatedBy"));
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_shape_check" CHECK ("kind" IN ('ACCIDENT','SERIOUS_BREACH') AND "status" IN ('PROPOSED','REVIEWED','READY','EXECUTED','REJECTED') AND "revision">=0 AND length("eventKey")>0 AND "sourceHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_customer_decision_check" CHECK ("customerDecision" IS NULL OR ("customerDecision" IN ('ACCEPTED','OBJECTED') AND "customerRespondedAt" IS NOT NULL));
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_review_check" CHECK ("reviewedAt" IS NULL OR ("reviewedBy" IS NOT NULL AND "reviewedBy"<>"createdBy"));
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_resolution_check" CHECK ("resolution" IS NULL OR ("resolutionHash" IS NOT NULL AND "resolutionHash" ~ '^[a-f0-9]{64}$' AND "resolutionCreatedBy" IS NOT NULL));
ALTER TABLE "LuxuryCustomerChargeClaim" ADD CONSTRAINT "LuxuryCustomerChargeClaim_resolution_review_check" CHECK ("resolutionReviewedAt" IS NULL OR ("resolution" IS NOT NULL AND "resolutionReviewedBy" IS NOT NULL AND "resolutionReviewedBy"<>"resolutionCreatedBy"));
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_shape_check" CHECK ("status" IN ('PROPOSED','REVIEWED','COMPLETED','REJECTED') AND "revision">=0 AND "sourceHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "LuxuryRecoveryCompletion" ADD CONSTRAINT "LuxuryRecoveryCompletion_review_check" CHECK ("reviewedAt" IS NULL OR ("reviewedBy" IS NOT NULL AND "reviewedBy"<>"createdBy"));

COMMIT;
