CREATE TABLE "LuxuryBlindBoxCustody" (
 "id" TEXT PRIMARY KEY,
 "orderId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "contractId" TEXT NOT NULL,
 "allocationId" TEXT NOT NULL UNIQUE,
 "segmentReservationId" TEXT NOT NULL REFERENCES "LuxuryBlindBoxReservation" ("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
 "vehicleId" TEXT NOT NULL,
 "vin" TEXT NOT NULL,
 "assignmentId" TEXT NOT NULL UNIQUE,
 "deliveryHandoverId" TEXT NOT NULL UNIQUE REFERENCES "Handover" ("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
 "deliveredAt" TIMESTAMP(3) NOT NULL,
 "segmentEndAt" TIMESTAMP(3) NOT NULL,
 "rotationDueAt" TIMESTAMP(3) NOT NULL,
 "noticeDueAt" TIMESTAMP(3),
 "returnHandoverId" TEXT UNIQUE REFERENCES "Handover" ("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
 "returnedAt" TIMESTAMP(3),
 "returnKind" TEXT,
 "receiptEventId" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("allocationId","orderId") REFERENCES "LuxuryBlindBoxAllocation" ("id","orderId") ON UPDATE RESTRICT ON DELETE RESTRICT,
 FOREIGN KEY ("assignmentId","orderId","customerId","vehicleId") REFERENCES "VehicleAssignment" ("id","orderId","customerId","vehicleId") ON UPDATE RESTRICT ON DELETE RESTRICT,
 CHECK ("segmentEndAt">"deliveredAt" AND "rotationDueAt"="deliveredAt"+INTERVAL '720 hours'),
 CHECK (("segmentEndAt"<="rotationDueAt" AND "noticeDueAt" IS NULL) OR
        ("segmentEndAt">"rotationDueAt" AND "noticeDueAt" IS NOT NULL AND "noticeDueAt"="rotationDueAt"-INTERVAL '72 hours')),
 CHECK (("returnedAt" IS NULL AND "returnHandoverId" IS NULL AND "returnKind" IS NULL AND "receiptEventId" IS NULL) OR
        ("returnedAt" IS NOT NULL AND "returnHandoverId" IS NOT NULL AND "receiptEventId" IS NOT NULL AND "returnKind" IS NOT NULL
         AND "returnKind" IN ('SEGMENT_RETURN','ROTATION','EXCHANGE_RETURN') AND "returnedAt">="deliveredAt"))
);
CREATE INDEX "LuxuryBlindBoxCustody_orderId_deliveredAt_idx" ON "LuxuryBlindBoxCustody" ("orderId","deliveredAt");
CREATE UNIQUE INDEX "LuxuryBlindBoxCustody_open_order" ON "LuxuryBlindBoxCustody" ("orderId") WHERE "returnedAt" IS NULL;
CREATE UNIQUE INDEX "LuxuryBlindBoxCustody_open_vin" ON "LuxuryBlindBoxCustody" ("vin") WHERE "returnedAt" IS NULL;
