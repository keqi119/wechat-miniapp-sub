BEGIN;
-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "mainCarRequestedMonths" INTEGER;

-- AlterTable
ALTER TABLE "Bill" ADD COLUMN     "luxurySegmentId" TEXT;

-- AlterTable
ALTER TABLE "Handover" ADD COLUMN     "luxurySegmentId" TEXT,
ADD COLUMN     "segmentReturnReason" TEXT;

-- AlterTable
ALTER TABLE "UsagePeriod" ADD COLUMN     "luxurySegmentId" TEXT,
ADD COLUMN     "segmentSequence" INTEGER;

-- AlterTable
ALTER TABLE "MainCarRequest" ADD COLUMN     "requestedMonths" INTEGER;

-- CreateTable
CREATE TABLE "LuxurySubscription" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PAUSED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "contractEffectiveAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "monthlyFeeAmount" INTEGER NOT NULL,
    "minimumPaidMonths" INTEGER NOT NULL,
    "availableMonths" INTEGER NOT NULL,
    "depositRequiredAmount" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxurySubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxuryServiceSegment" (
    "responsibilitySettlementRequired" BOOLEAN NOT NULL DEFAULT false,
    "requestedReturnDate" DATE,
    "returnRequestReason" TEXT,
    "returnRequestedAt" TIMESTAMP(3),
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "requestedStartDate" DATE NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "months" INTEGER NOT NULL,
    "chargedMonths" INTEGER NOT NULL DEFAULT 0,
    "vehicleId" TEXT,
    "snapshot" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "actualDeliveryAt" TIMESTAMP(3),
    "actualReturnAt" TIMESTAMP(3),
    "deliveryHandoverId" TEXT,
    "returnHandoverId" TEXT,
    "createdBy" TEXT,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxuryServiceSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxurySubscriptionSettlement" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "terminalKey" TEXT,
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "customerConfirmedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "chargeBillId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySubscriptionSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DepositApplication" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "targetBillId" TEXT NOT NULL,
    "sourceDepositBillId" TEXT NOT NULL,
    "sourcePaymentId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DepositApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DepositApplicationRelease" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DepositApplicationRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxurySegmentBillReduction" (
    "id" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySegmentBillReduction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscription_orderId_key" ON "LuxurySubscription"("orderId");

-- CreateIndex
CREATE INDEX "LuxurySubscription_status_validUntil_idx" ON "LuxurySubscription"("status", "validUntil");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscription_orderId_customerId_key" ON "LuxurySubscription"("orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscription_id_orderId_customerId_key" ON "LuxurySubscription"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryServiceSegment_deliveryHandoverId_key" ON "LuxuryServiceSegment"("deliveryHandoverId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryServiceSegment_returnHandoverId_key" ON "LuxuryServiceSegment"("returnHandoverId");

-- CreateIndex
CREATE INDEX "LuxuryServiceSegment_subscriptionId_status_idx" ON "LuxuryServiceSegment"("subscriptionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryServiceSegment_orderId_sequence_key" ON "LuxuryServiceSegment"("orderId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryServiceSegment_id_orderId_key" ON "LuxuryServiceSegment"("id", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryServiceSegment_id_orderId_customerId_key" ON "LuxuryServiceSegment"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscriptionSettlement_terminalKey_key" ON "LuxurySubscriptionSettlement"("terminalKey");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscriptionSettlement_chargeBillId_key" ON "LuxurySubscriptionSettlement"("chargeBillId");

-- CreateIndex
CREATE INDEX "LuxurySubscriptionSettlement_orderId_status_idx" ON "LuxurySubscriptionSettlement"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscriptionSettlement_chargeBillId_orderId_customerI_key" ON "LuxurySubscriptionSettlement"("chargeBillId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscriptionSettlement_id_orderId_customerId_key" ON "LuxurySubscriptionSettlement"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySubscriptionSettlement_subscriptionId_sourceHash_key" ON "LuxurySubscriptionSettlement"("subscriptionId", "sourceHash");

-- CreateIndex
CREATE INDEX "DepositApplication_sourcePaymentId_idx" ON "DepositApplication"("sourcePaymentId");

-- CreateIndex
CREATE INDEX "DepositApplication_targetBillId_idx" ON "DepositApplication"("targetBillId");

-- CreateIndex
CREATE UNIQUE INDEX "DepositApplication_settlementId_targetBillId_sourcePaymentI_key" ON "DepositApplication"("settlementId", "targetBillId", "sourcePaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "DepositApplication_id_orderId_customerId_key" ON "DepositApplication"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "DepositApplicationRelease_sourceKey_key" ON "DepositApplicationRelease"("sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentBillReduction_sourceHash_key" ON "LuxurySegmentBillReduction"("sourceHash");

-- CreateIndex
CREATE INDEX "LuxurySegmentBillReduction_orderId_idx" ON "LuxurySegmentBillReduction"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentBillReduction_billId_segmentId_key" ON "LuxurySegmentBillReduction"("billId", "segmentId");

-- AddForeignKey
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_luxurySegmentId_orderId_customerId_fkey" FOREIGN KEY ("luxurySegmentId", "orderId", "customerId") REFERENCES "LuxuryServiceSegment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_luxurySegmentId_orderId_customerId_fkey" FOREIGN KEY ("luxurySegmentId", "orderId", "customerId") REFERENCES "LuxuryServiceSegment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UsagePeriod" ADD CONSTRAINT "UsagePeriod_luxurySegmentId_orderId_fkey" FOREIGN KEY ("luxurySegmentId", "orderId") REFERENCES "LuxuryServiceSegment"("id", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySubscription" ADD CONSTRAINT "LuxurySubscription_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_subscriptionId_orderId_customerId_fkey" FOREIGN KEY ("subscriptionId", "orderId", "customerId") REFERENCES "LuxurySubscription"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_subscriptionId_orderId_custom_fkey" FOREIGN KEY ("subscriptionId", "orderId", "customerId") REFERENCES "LuxurySubscription"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_chargeBillId_orderId_customer_fkey" FOREIGN KEY ("chargeBillId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_settlementId_orderId_customerId_fkey" FOREIGN KEY ("settlementId", "orderId", "customerId") REFERENCES "LuxurySubscriptionSettlement"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_targetBillId_orderId_customerId_fkey" FOREIGN KEY ("targetBillId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_sourceDepositBillId_orderId_customerId_fkey" FOREIGN KEY ("sourceDepositBillId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_sourcePaymentId_sourceDepositBillId_cus_fkey" FOREIGN KEY ("sourcePaymentId", "sourceDepositBillId", "customerId") REFERENCES "Payment"("id", "billId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DepositApplicationRelease" ADD CONSTRAINT "DepositApplicationRelease_applicationId_orderId_customerId_fkey" FOREIGN KEY ("applicationId", "orderId", "customerId") REFERENCES "DepositApplication"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySegmentBillReduction" ADD CONSTRAINT "LuxurySegmentBillReduction_segmentId_orderId_customerId_fkey" FOREIGN KEY ("segmentId", "orderId", "customerId") REFERENCES "LuxuryServiceSegment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySegmentBillReduction" ADD CONSTRAINT "LuxurySegmentBillReduction_billId_orderId_customerId_fkey" FOREIGN KEY ("billId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- New rule is opt-in. Historical products, snapshots and orders keep their frozen meaning.
ALTER TABLE "ProductVersion" DROP CONSTRAINT "ProductVersion_configuration_check";
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_configuration_check" CHECK (
 ("configurationVersion"=1) OR
 ("configurationVersion"=2 AND "baseFeeAmount" IS NOT NULL AND "baseFeeAmount">=0 AND "mileageMonthlyFeeAmount" IS NOT NULL AND "mileageMonthlyFeeAmount">=0 AND "monthlyFeeAmount">0 AND "baseFeeAmount"::bigint+"mileageMonthlyFeeAmount"::bigint="monthlyFeeAmount"::bigint AND "mileagePerMonthKm">=0 AND "excessMileagePriceAmount">=0 AND "swapPolicy" IS NOT NULL AND jsonb_typeof("swapPolicy")='object') OR
 ("configurationVersion"=3 AND "businessKind"='LUXURY_MAINCAR' AND "minimumTermMonths"=3 AND "months" BETWEEN 3 AND 12 AND "monthlyFeeAmount">0 AND "monthlyFeeAmount"::bigint*3<=2147483647 AND "mileagePerMonthKm">=0 AND "excessMileagePriceAmount">0)
);
ALTER TABLE "Application" DROP CONSTRAINT "Application_maincar_source_check";
ALTER TABLE "Application" ADD CONSTRAINT "Application_maincar_source_check" CHECK ("mainCarSnapshot" IS NULL OR COALESCE("businessKind"='LUXURY_MAINCAR' AND "luxuryPackageSnapshot" IS NULL AND ("mainCarSnapshot"->>'schema'='LUXURY_MAINCAR_V1' OR ("mainCarSnapshot"->>'schema'='LUXURY_MAINCAR_SEGMENTED_V1' AND "mainCarRequestedMonths" BETWEEN 1 AND 12)),false));
ALTER TABLE "FinalPlan" DROP CONSTRAINT "FinalPlan_maincar_source_check";
ALTER TABLE "FinalPlan" ADD CONSTRAINT "FinalPlan_maincar_source_check" CHECK ("mainCarSnapshot" IS NULL OR COALESCE("luxuryPackageSnapshot" IS NULL AND "mainCarSnapshot"->>'schema' IN ('LUXURY_MAINCAR_V1','LUXURY_MAINCAR_SEGMENTED_V1'),false));
ALTER TABLE "MainCarRequest" ADD CONSTRAINT "MainCarRequest_requested_months_check" CHECK ("requestedMonths" IS NULL OR "requestedMonths" BETWEEN 1 AND 12);
ALTER TABLE "LuxurySubscription" ADD CONSTRAINT "LuxurySubscription_shape_check" CHECK ("monthlyFeeAmount">0 AND "monthlyFeeAmount"::bigint*2="depositRequiredAmount" AND "minimumPaidMonths"=3 AND "availableMonths" BETWEEN 3 AND 12 AND "revision">=0 AND "validUntil">"contractEffectiveAt" AND "status" IN ('ACTIVE','PAUSED','FULFILLED','EXPIRED','TERMINATED') AND jsonb_typeof("snapshot")='object' AND "snapshotHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_shape_check" CHECK ("months" BETWEEN 1 AND 12 AND "chargedMonths" BETWEEN 0 AND "months" AND "sequence">0 AND "revision">=0 AND "endDate">"startDate" AND "status" IN ('REQUESTED','CONFIRMED','CANCEL_REQUESTED','ACTIVE','RETURNED','CANCELLED') AND jsonb_typeof("snapshot")='object' AND "snapshotHash" ~ '^[a-f0-9]{64}$');
CREATE UNIQUE INDEX "LuxuryServiceSegment_one_active" ON "LuxuryServiceSegment"("orderId") WHERE "status"='ACTIVE';
CREATE UNIQUE INDEX "LuxuryServiceSegment_one_pending" ON "LuxuryServiceSegment"("orderId") WHERE "status" IN ('REQUESTED','CONFIRMED','CANCEL_REQUESTED');
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_vehicle_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE UNIQUE INDEX "Handover_segment_evidence_scope_key" ON "Handover"("id","orderId","customerId");
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_delivery_evidence_fkey" FOREIGN KEY ("deliveryHandoverId","orderId","customerId") REFERENCES "Handover"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "LuxuryServiceSegment" ADD CONSTRAINT "LuxuryServiceSegment_return_evidence_fkey" FOREIGN KEY ("returnHandoverId","orderId","customerId") REFERENCES "Handover"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_segment_return_reason_check" CHECK ("segmentReturnReason" IS NULL OR "segmentReturnReason" IN ('CUSTOMER_VOLUNTARY','PROVIDER_FAULT','LEGAL_TERMINATION','NORMAL_SEGMENT_END'));
ALTER TABLE "LuxurySegmentBillReduction" ADD CONSTRAINT "LuxurySegmentBillReduction_amount_positive" CHECK ("amount">0);

-- Append AFTER generated CREATE TABLE / foreign keys. Do not edit historical migrations.
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_kind_check" CHECK ("kind" IN ('MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED'));
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_status_check" CHECK ("status" IN ('PROPOSED','REVIEWED','EXECUTED','REJECTED'));
ALTER TABLE "LuxurySubscriptionSettlement" ADD CONSTRAINT "LuxurySubscriptionSettlement_terminal_check" CHECK (("kind"='MINIMUM_FULFILLED' AND "terminalKey" IS NULL) OR ("kind"<>'MINIMUM_FULFILLED' AND ("terminalKey" IS NULL OR "terminalKey"="subscriptionId")));
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_amount_positive" CHECK ("amount">0);
ALTER TABLE "DepositApplication" ADD CONSTRAINT "DepositApplication_no_self_target" CHECK ("targetBillId"<>"sourceDepositBillId");
ALTER TABLE "DepositApplicationRelease" ADD CONSTRAINT "DepositApplicationRelease_amount_positive" CHECK ("amount">0);


COMMIT;

