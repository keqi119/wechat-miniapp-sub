-- DropForeignKey
ALTER TABLE "Application" DROP CONSTRAINT "Application_subscriptionPlanId_fkey";

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "blindBoxPackageSnapshot" JSONB,
ALTER COLUMN "subscriptionPlanId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "LuxuryBlindBoxRequest" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "poolVersionId" TEXT NOT NULL,
    "packageSnapshot" JSONB NOT NULL,
    "packageHash" TEXT NOT NULL,
    "requestedStartDate" TEXT NOT NULL,
    "segmentMonths" INTEGER NOT NULL,
    "consents" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "note" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "applicationId" TEXT,
    "reservationId" TEXT,
    "quote" JSONB,
    "quoteHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxuryBlindBoxRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxRequest_applicationId_key" ON "LuxuryBlindBoxRequest"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxRequest_reservationId_key" ON "LuxuryBlindBoxRequest"("reservationId");

-- CreateIndex
CREATE INDEX "LuxuryBlindBoxRequest_appId_customerId_status_idx" ON "LuxuryBlindBoxRequest"("appId", "customerId", "status");

-- CreateIndex
CREATE INDEX "LuxuryBlindBoxRequest_appId_status_createdAt_idx" ON "LuxuryBlindBoxRequest"("appId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_subscriptionPlanId_fkey" FOREIGN KEY ("subscriptionPlanId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxRequest" ADD CONSTRAINT "LuxuryBlindBoxRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxRequest" ADD CONSTRAINT "LuxuryBlindBoxRequest_poolVersionId_fkey" FOREIGN KEY ("poolVersionId") REFERENCES "LuxuryBlindBoxPackageVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxRequest" ADD CONSTRAINT "LuxuryBlindBoxRequest_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxRequest" ADD CONSTRAINT "LuxuryBlindBoxRequest_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "LuxuryBlindBoxReservation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Application" DROP CONSTRAINT "Application_business_kind_check";
ALTER TABLE "Application" ADD CONSTRAINT "Application_business_kind_check" CHECK (
  ("businessKind" IS DISTINCT FROM 'LUXURY_BLIND_BOX'
    AND ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'))
    AND "subscriptionPlanId" IS NOT NULL AND "blindBoxPackageSnapshot" IS NULL)
  OR ("businessKind"='LUXURY_BLIND_BOX' AND "originAppId" IS NOT NULL
    AND "subscriptionPlanId" IS NULL AND "blindBoxPackageSnapshot" IS NOT NULL
    AND "mainCarSnapshot" IS NULL AND "luxuryPackageSnapshot" IS NULL)
);

ALTER TABLE "LuxuryBlindBoxRequest" ADD CONSTRAINT "LuxuryBlindBoxRequest_state_check" CHECK (
  "status" IN ('SUBMITTED','IN_REVIEW','NEEDS_INFO','QUOTED','CONFIRMED','REJECTED','CANCELLED')
  AND "revision">=0 AND "segmentMonths" BETWEEN 1 AND 12
  AND "requestedStartDate" ~ '^\d{4}-\d{2}-\d{2}$'
  AND jsonb_typeof("consents")='array' AND jsonb_typeof("packageSnapshot")='object'
  AND "packageHash" ~ '^[0-9a-f]{64}$'
  AND ("applicationId" IS NULL)=("reservationId" IS NULL)
  AND ("quote" IS NULL)=("quoteHash" IS NULL)
  AND ("quoteHash" IS NULL OR "quoteHash" ~ '^[0-9a-f]{64}$')
  AND ("status" NOT IN ('QUOTED','CONFIRMED') OR ("applicationId" IS NOT NULL AND "quoteHash" IS NOT NULL))
);
