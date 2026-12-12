-- AlterTable
ALTER TABLE "VehicleHold" ADD COLUMN     "blindBoxReservationId" TEXT;

-- CreateTable
CREATE TABLE "LuxuryBlindBoxPackageVersion" (
    "id" TEXT NOT NULL,
    "packageKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "configuration" JSONB NOT NULL,
    "snapshot" JSONB,
    "snapshotHash" TEXT,
    "createdBy" TEXT NOT NULL,
    "publishedBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxuryBlindBoxPackageVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxuryBlindBoxReservation" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "poolVersionId" TEXT NOT NULL,
    "packageSnapshot" JSONB NOT NULL,
    "packageHash" TEXT NOT NULL,
    "ruleVersionId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "segmentMonths" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "vehicleId" TEXT NOT NULL,
    "holdId" TEXT NOT NULL,
    "supplySnapshot" JSONB NOT NULL,
    "orderId" TEXT,
    "allocationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LuxuryBlindBoxReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LuxuryPointsAccount" (
    "customerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "state" JSONB NOT NULL,
    "nextExpiryAt" TIMESTAMP(3),

    CONSTRAINT "LuxuryPointsAccount_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "LuxuryPointsJournal" (
    "customerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "commandKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "command" JSONB NOT NULL,
    "events" JSONB NOT NULL,

    CONSTRAINT "LuxuryPointsJournal_pkey" PRIMARY KEY ("customerId","revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxPackageVersion_package_version_key" ON "LuxuryBlindBoxPackageVersion"("packageKey", "version");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxReservation_holdId_key" ON "LuxuryBlindBoxReservation"("holdId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxReservation_orderId_key" ON "LuxuryBlindBoxReservation"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxReservation_allocationId_key" ON "LuxuryBlindBoxReservation"("allocationId");

-- CreateIndex
CREATE INDEX "LuxuryBlindBoxReservation_expiry_idx" ON "LuxuryBlindBoxReservation"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxReservation_request_key" ON "LuxuryBlindBoxReservation"("customerId", "appId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryBlindBoxReservation_vehicle_scope_key" ON "LuxuryBlindBoxReservation"("id", "vehicleId");

-- CreateIndex
CREATE INDEX "LuxuryPointsAccount_nextExpiryAt_customerId_idx" ON "LuxuryPointsAccount"("nextExpiryAt", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxuryPointsJournal_customerId_commandKey_key" ON "LuxuryPointsJournal"("customerId", "commandKey");

-- CreateIndex
CREATE INDEX "VehicleHold_blind_box_reservation_status_idx" ON "VehicleHold"("blindBoxReservationId", "status");

-- AddForeignKey
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_blind_box_reservation_scope_fkey" FOREIGN KEY ("blindBoxReservationId", "vehicleId") REFERENCES "LuxuryBlindBoxReservation"("id", "vehicleId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxReservation" ADD CONSTRAINT "LuxuryBlindBoxReservation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxReservation" ADD CONSTRAINT "LuxuryBlindBoxReservation_poolVersionId_fkey" FOREIGN KEY ("poolVersionId") REFERENCES "LuxuryBlindBoxPackageVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxReservation" ADD CONSTRAINT "LuxuryBlindBoxReservation_order_scope_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryBlindBoxReservation" ADD CONSTRAINT "LuxuryBlindBoxReservation_allocation_scope_fkey" FOREIGN KEY ("allocationId", "orderId") REFERENCES "LuxuryBlindBoxAllocation"("id", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryPointsAccount" ADD CONSTRAINT "LuxuryPointsAccount_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxuryPointsJournal" ADD CONSTRAINT "LuxuryPointsJournal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "LuxuryPointsAccount"("customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "LuxuryBlindBoxPackageVersion" ADD CONSTRAINT "LuxuryBlindBoxPackageVersion_state_check" CHECK (
  "packageKey" IN ('PERFORMANCE','BUSINESS') AND "version">0 AND "revision">=0
  AND jsonb_typeof("configuration")='object'
  AND (
    ("status"='DRAFT' AND "publishedAt" IS NULL AND "publishedBy" IS NULL AND "retiredAt" IS NULL
      AND "snapshot" IS NULL AND "snapshotHash" IS NULL)
    OR ("status" IN ('PUBLISHED','RETIRED') AND "publishedAt" IS NOT NULL AND "publishedBy" IS NOT NULL
      AND jsonb_typeof("snapshot")='object' AND "snapshotHash" IS NOT NULL AND "snapshotHash" ~ '^[0-9a-f]{64}$'
      AND (("status"='RETIRED' AND "retiredAt" IS NOT NULL AND "retiredAt">="publishedAt")
        OR ("status"='PUBLISHED' AND "retiredAt" IS NULL)))
  )
);
CREATE UNIQUE INDEX "LuxuryBlindBoxPackageVersion_draft_key" ON "LuxuryBlindBoxPackageVersion"("packageKey") WHERE "status"='DRAFT';
CREATE UNIQUE INDEX "LuxuryBlindBoxPackageVersion_live_key" ON "LuxuryBlindBoxPackageVersion"("packageKey") WHERE "status"='PUBLISHED';

ALTER TABLE "LuxuryBlindBoxReservation" ADD CONSTRAINT "LuxuryBlindBoxReservation_state_check" CHECK (
  "status" IN ('HELD','PROMOTED','EXPIRED','CANCELLED') AND "revision">=0
  AND "segmentMonths" BETWEEN 1 AND 12
  AND "expiresAt"<="startsAt" AND "startsAt"<"endsAt"
  AND "packageHash" ~ '^[0-9a-f]{64}$' AND "requestHash" ~ '^[0-9a-f]{64}$'
  AND (("status"='PROMOTED' AND "allocationId" IS NOT NULL AND "orderId" IS NOT NULL)
    OR ("status"<>'PROMOTED' AND "allocationId" IS NULL))
);

-- Keep the exact existing source validation and admit only the isolated pre-contract hold.
ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
  ("blindBoxReservationId" IS NULL AND (
    ("blindBoxAllocationId" IS NULL AND (
      ("kind"='ORDER_CHANGE' AND "orderId" IS NOT NULL AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL
        AND "expiresAt" IS NOT NULL AND "applicationId" IS NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL)
      OR ("kind"='LUXURY_FIRST_VEHICLE' AND "changeId" IS NULL AND "quoteId" IS NULL AND "expiresAt" IS NULL
        AND "applicationId" IS NOT NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL
        AND (("status"='CONSUMED' AND "orderId" IS NOT NULL) OR ("status"<>'CONSUMED' AND "orderId" IS NULL)))
      OR ("kind"='LUXURY_SCENE' AND "orderId" IS NOT NULL AND "scenarioId" IS NOT NULL AND "changeId" IS NOT NULL
        AND "quoteId" IS NOT NULL AND "applicationId" IS NULL AND "capacityRole" IN ('OUTBOUND','RETURN'))
    ))
    OR ("kind"='LUXURY_BLIND_BOX' AND "blindBoxAllocationId" IS NOT NULL AND "orderId" IS NOT NULL
      AND "changeId" IS NULL AND "quoteId" IS NULL AND "applicationId" IS NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL)
  ))
  OR ("kind"='LUXURY_BLIND_BOX_RESERVATION' AND "blindBoxReservationId" IS NOT NULL AND "expiresAt" IS NOT NULL
    AND "blindBoxAllocationId" IS NULL AND "orderId" IS NULL AND "changeId" IS NULL AND "quoteId" IS NULL
    AND "applicationId" IS NULL AND "scenarioId" IS NULL AND "capacityRole" IS NULL)
);
CREATE UNIQUE INDEX "VehicleHold_blind_box_reservation_key" ON "VehicleHold"("blindBoxReservationId") WHERE "blindBoxReservationId" IS NOT NULL;

ALTER TABLE "LuxuryPointsAccount" ADD CONSTRAINT "LuxuryPointsAccount_state_check"
  CHECK ("revision">=0 AND jsonb_typeof("state")='object');
ALTER TABLE "LuxuryPointsJournal" ADD CONSTRAINT "LuxuryPointsJournal_source_check"
  CHECK ("revision">0 AND "requestHash" ~ '^[0-9a-f]{64}$' AND jsonb_typeof("command")='object' AND jsonb_typeof("events")='array');

CREATE FUNCTION reject_luxury_points_journal_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'LuxuryPointsJournal is append-only';
END;
$$;
CREATE TRIGGER "LuxuryPointsJournal_append_only" BEFORE UPDATE OR DELETE ON "LuxuryPointsJournal"
  FOR EACH ROW EXECUTE FUNCTION reject_luxury_points_journal_change();
