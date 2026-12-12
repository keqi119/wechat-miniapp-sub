CREATE TABLE "LuxuryBlindBoxAllocation" (
  "id" TEXT PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "contractId" TEXT NOT NULL,
  "poolVersionId" TEXT NOT NULL,
  "ruleVersionId" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL UNIQUE,
  "poolSnapshot" JSONB NOT NULL,
  "readinessSnapshot" JSONB NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "redrawCount" INTEGER NOT NULL DEFAULT 0,
  "currentVehicleId" TEXT,
  "currentHoldId" TEXT,
  "currentModelKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LuxuryBlindBoxAllocation_order_scope_key" UNIQUE ("id","orderId"),
  CONSTRAINT "LuxuryBlindBoxAllocation_order_scope_fkey"
    FOREIGN KEY ("orderId","customerId") REFERENCES "Order"("id","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LuxuryBlindBoxAllocation_contract_scope_fkey"
    FOREIGN KEY ("contractId","orderId","customerId") REFERENCES "Contract"("id","orderId","customerId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LuxuryBlindBoxAllocation_state_check" CHECK (
    "status" IN ('READY','DRAWN','CONFIRMED','CANCELLED') AND "revision">=0
    AND "redrawCount" BETWEEN 0 AND 1 AND "startsAt"<"endsAt"
    AND ("currentVehicleId" IS NULL)=("currentHoldId" IS NULL)
    AND ("currentModelKey" IS NULL OR "currentVehicleId" IS NOT NULL)
    AND ("status"<>'READY' OR ("redrawCount"=0 AND "currentModelKey" IS NULL))
    AND ("status" NOT IN ('DRAWN','CONFIRMED') OR "currentModelKey" IS NOT NULL)
  )
);
CREATE INDEX "LuxuryBlindBoxAllocation_customer_app_status_idx"
  ON "LuxuryBlindBoxAllocation" ("customerId","appId","status");

ALTER TABLE "Order" DROP CONSTRAINT "Order_business_kind_check";
ALTER TABLE "Order" ADD CONSTRAINT "Order_business_kind_check"
  CHECK ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR','LUXURY_BLIND_BOX'));

ALTER TABLE "VehicleHold" ADD COLUMN "blindBoxAllocationId" TEXT;
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_blind_box_vehicle_key" UNIQUE ("id","blindBoxAllocationId","vehicleId");
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_blind_box_scope_fkey"
  FOREIGN KEY ("blindBoxAllocationId","orderId") REFERENCES "LuxuryBlindBoxAllocation"("id","orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "VehicleHold_blind_box_status_idx" ON "VehicleHold" ("blindBoxAllocationId","status");

ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK (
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
);

CREATE TABLE "LuxuryBlindBoxDraw" (
  "id" TEXT PRIMARY KEY,
  "allocationId" TEXT NOT NULL,
  "round" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "vehicleModelId" TEXT NOT NULL,
  "modelKey" TEXT NOT NULL,
  "agreementVersionId" TEXT NOT NULL,
  "holdId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "modelYear" INTEGER NOT NULL,
  "pointsSpent" INTEGER NOT NULL,
  "candidateSnapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LuxuryBlindBoxDraw_request_key" UNIQUE ("allocationId","idempotencyKey"),
  CONSTRAINT "LuxuryBlindBoxDraw_round_key" UNIQUE ("allocationId","round"),
  CONSTRAINT "LuxuryBlindBoxDraw_allocationId_fkey"
    FOREIGN KEY ("allocationId") REFERENCES "LuxuryBlindBoxAllocation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LuxuryBlindBoxDraw_hold_scope_fkey"
    FOREIGN KEY ("holdId","allocationId","vehicleId") REFERENCES "VehicleHold"("id","blindBoxAllocationId","vehicleId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "LuxuryBlindBoxDraw_round_check" CHECK (
    (("round"='FIRST' AND "pointsSpent"=0) OR ("round"='REDRAW' AND "pointsSpent"=1))
    AND "revision">0 AND "modelYear" BETWEEN 1900 AND 2100
  )
);
