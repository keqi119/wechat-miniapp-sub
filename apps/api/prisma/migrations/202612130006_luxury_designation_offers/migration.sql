CREATE TABLE "LuxuryBlindBoxDesignationOffer" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "designationId" TEXT NOT NULL,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "startsAt" TIMESTAMP(3) NOT NULL,
 "endsAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'HELD',
 "revision" INTEGER NOT NULL DEFAULT 0,
 "source" JSONB NOT NULL,
 "sourceHash" TEXT NOT NULL,
 "commandHash" TEXT NOT NULL,
 "idempotencyKey" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "createdBy" TEXT NOT NULL,
 "releasedAt" TIMESTAMP(3),
 "releasedBy" TEXT,
 "releaseReason" TEXT,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LBDO_scope_fkey" FOREIGN KEY ("designationId","orderId","customerId")
  REFERENCES "LuxuryBlindBoxDesignation"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT "LBDO_values_check" CHECK (
  "createdAt"<"expiresAt" AND "expiresAt"<="startsAt" AND "startsAt"<"endsAt"
  AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "commandHash" ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof("source")='object'
  AND (("status"='HELD' AND "revision"=0 AND "releasedAt" IS NULL AND "releasedBy" IS NULL AND "releaseReason" IS NULL)
   OR ("status" IN ('EXPIRED','RELEASED') AND "revision"=1 AND "releasedAt" IS NOT NULL
    AND "releasedBy" IS NOT NULL AND "releaseReason" IS NOT NULL AND LENGTH(TRIM("releaseReason"))>0))
 )
);
CREATE UNIQUE INDEX "LBDO_command_key" ON "LuxuryBlindBoxDesignationOffer"("createdBy","idempotencyKey");
CREATE UNIQUE INDEX "LBDO_order_key" ON "LuxuryBlindBoxDesignationOffer"("id","orderId");
CREATE UNIQUE INDEX "LBDO_open_order_key" ON "LuxuryBlindBoxDesignationOffer"("orderId") WHERE "status"='HELD';
CREATE INDEX "LBDO_list_idx" ON "LuxuryBlindBoxDesignationOffer"("designationId","createdAt");
CREATE INDEX "LBDO_expiry_idx" ON "LuxuryBlindBoxDesignationOffer"("status","expiresAt","id");
ALTER TABLE "VehicleHold" ADD COLUMN "designationOfferId" TEXT;
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_designation_scope_fkey" FOREIGN KEY ("designationOfferId","orderId")
 REFERENCES "LuxuryBlindBoxDesignationOffer"("id","orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE UNIQUE INDEX "VehicleHold_designation_role_key" ON "VehicleHold"("designationOfferId","capacityRole");
CREATE UNIQUE INDEX "VehicleHold_designation_vehicle_key" ON "VehicleHold"("designationOfferId","vehicleId");

-- Existing hold kinds retain their original source constraints.
ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
 ("designationOfferId" IS NULL AND (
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
 ))
 OR ("kind"='LUXURY_BLIND_BOX_DESIGNATION' AND "designationOfferId" IS NOT NULL AND "orderId" IS NOT NULL
  AND "capacityRole" IS NOT NULL AND "capacityRole" IN ('OUTBOUND','RETURN') AND "expiresAt" IS NOT NULL
  AND "blindBoxReservationId" IS NULL AND "blindBoxAllocationId" IS NULL AND "applicationId" IS NULL
  AND "scenarioId" IS NULL AND "changeId" IS NULL AND "quoteId" IS NULL)
);
