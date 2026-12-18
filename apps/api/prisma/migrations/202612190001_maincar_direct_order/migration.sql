BEGIN;
-- A checkout is a numbered order from the first customer action. No historical
-- application, offer, reservation, price or contract is rewritten here.
CREATE TABLE "MainCarCheckout" (
 "id" TEXT PRIMARY KEY,
 "customerId" TEXT NOT NULL REFERENCES "Customer"("id") ON DELETE RESTRICT,
 "originAppId" TEXT NOT NULL CHECK (length(trim("originAppId")) > 0),
 "vehicleId" TEXT NOT NULL REFERENCES "Vehicle"("id") ON DELETE RESTRICT,
 "offerVersionId" TEXT NOT NULL REFERENCES "MainCarOfferVersion"("id") ON DELETE RESTRICT,
 "requestedStartDate" TEXT NOT NULL CHECK ("requestedStartDate" ~ '^\d{4}-\d{2}-\d{2}$'),
 "subscriptionMonths" INT NOT NULL CHECK ("subscriptionMonths" IN (3,6,12)),
 "monthlyFen" INT NOT NULL CHECK ("monthlyFen">0),
 "depositFen" INT NOT NULL CHECK ("depositFen">=0),
 "offerSnapshot" JSONB NOT NULL,
 "vehicleSnapshot" JSONB NOT NULL,
 "consents" JSONB NOT NULL,
 "ownerSharing" JSONB NOT NULL,
 "credit" JSONB NOT NULL,
 "selectionHash" TEXT NOT NULL CHECK ("selectionHash" ~ '^[0-9a-f]{64}$'),
 "settingsRevision" INT NOT NULL CHECK ("settingsRevision">0),
 "signingHours" INT NOT NULL CHECK ("signingHours" BETWEEN 1 AND 720),
 "phase" TEXT NOT NULL CHECK ("phase" IN ('PENDING_REVIEW','NEEDS_INFO','REJECTED','CANCELLED','EXPIRED','APPROVED')),
 "revision" INT NOT NULL DEFAULT 0 CHECK ("revision">=0),
 "reason" TEXT NOT NULL DEFAULT '',
 "supplement" TEXT NOT NULL DEFAULT '',
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "applicationId" TEXT UNIQUE REFERENCES "Application"("id") ON DELETE RESTRICT,
 "orderId" TEXT UNIQUE REFERENCES "Order"("id") ON DELETE RESTRICT,
 "reviewedBy" TEXT REFERENCES "AdminUser"("id") ON DELETE RESTRICT,
 "reviewedAt" TIMESTAMP(3),
 "reviewSnapshot" JSONB,
 "handoverAt" TIMESTAMP(3),
 "activatedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CHECK (("orderId" IS NULL AND "applicationId" IS NULL AND "phase"<>'APPROVED')
   OR ("phase" IN ('APPROVED','CANCELLED','EXPIRED') AND "orderId" IS NOT NULL AND "id"="orderId"
       AND "applicationId" IS NOT NULL AND "reviewedBy" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "reviewSnapshot" IS NOT NULL)),
 CHECK ("activatedAt" IS NULL OR ("handoverAt" IS NOT NULL AND "activatedAt">="handoverAt")),
 UNIQUE ("id","vehicleId")
);
CREATE INDEX "MainCarCheckout_customerId_createdAt_idx" ON "MainCarCheckout"("customerId","createdAt");
CREATE INDEX "MainCarCheckout_vehicleId_createdAt_idx" ON "MainCarCheckout"("vehicleId","createdAt");
CREATE INDEX "MainCarCheckout_phase_expiresAt_idx" ON "MainCarCheckout"("phase","expiresAt");
CREATE UNIQUE INDEX "MainCarCheckout_one_pending_customer" ON "MainCarCheckout"("customerId") WHERE "phase" IN ('PENDING_REVIEW','NEEDS_INFO');
CREATE UNIQUE INDEX "MainCarCheckout_one_pending_vehicle" ON "MainCarCheckout"("vehicleId") WHERE "phase" IN ('PENDING_REVIEW','NEEDS_INFO');

CREATE TABLE "MainCarOrderSettings" (
 "id" TEXT PRIMARY KEY CHECK ("id"='MAINCAR'),
 "revision" INT NOT NULL CHECK ("revision">0),
 "reviewHours" INT NOT NULL CHECK ("reviewHours" BETWEEN 1 AND 720),
 "signingHours" INT NOT NULL CHECK ("signingHours" BETWEEN 1 AND 720),
 "noticeId" TEXT NOT NULL REFERENCES "LegalDocument"("id") ON DELETE RESTRICT,
 "noticeHash" TEXT NOT NULL CHECK ("noticeHash" ~ '^[0-9a-f]{64}$'),
 "updatedBy" TEXT NOT NULL REFERENCES "AdminUser"("id") ON DELETE RESTRICT,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "MainCarOrderJob" (
 "id" TEXT PRIMARY KEY,
 "checkoutId" TEXT NOT NULL REFERENCES "MainCarCheckout"("id") ON DELETE RESTRICT,
 "action" TEXT NOT NULL CHECK ("action" IN ('START_SIGNATURE','ARCHIVE_RECEIVABLES','ARRANGE_DELIVERY','CLOSE_UNSIGNED')),
 "phase" TEXT NOT NULL CHECK ("phase" IN ('PENDING','RUNNING','RETRY','DONE','BLOCKED')),
 "attempts" INT NOT NULL DEFAULT 0 CHECK ("attempts">=0),
 "runAfter" TIMESTAMP(3) NOT NULL,
 "leaseKey" TEXT, "lastError" TEXT,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("checkoutId","action")
);
CREATE INDEX "MainCarOrderJob_phase_runAfter_idx" ON "MainCarOrderJob"("phase","runAfter");
-- Retain the installed source checks for every existing hold variant.
ALTER TABLE "VehicleHold" ADD COLUMN "checkoutId" TEXT UNIQUE REFERENCES "MainCarCheckout"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 ADD CONSTRAINT "VehicleHold_checkout_vehicle_fkey" FOREIGN KEY ("checkoutId","vehicleId") REFERENCES "MainCarCheckout"("id","vehicleId") ON DELETE RESTRICT ON UPDATE RESTRICT;
DO $extend$
DECLARE previous TEXT;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT previous FROM pg_constraint
 WHERE conrelid='"VehicleHold"'::regclass AND conname='VehicleHold_kind_source_check' AND contype='c';
 ALTER TABLE "VehicleHold" DROP CONSTRAINT "VehicleHold_kind_source_check";
 EXECUTE format('ALTER TABLE "VehicleHold" ADD CONSTRAINT "VehicleHold_kind_source_check" CHECK
  (("checkoutId" IS NULL AND (%s)) OR ("checkoutId" IS NOT NULL AND "kind"=''MAINCAR_CHECKOUT''
    AND "applicationId" IS NULL AND "orderId" IS NULL AND "changeId" IS NULL AND "quoteId" IS NULL
    AND "scenarioId" IS NULL AND "capacityRole" IS NULL AND "blindBoxReservationId" IS NULL AND "blindBoxAllocationId" IS NULL
    AND "expiresAt" IS NOT NULL AND (("status"=''HELD'' AND "releasedAt" IS NULL)
      OR ("status"=''RELEASED'' AND "releasedAt" IS NOT NULL))))',previous);
END $extend$;
COMMIT;
