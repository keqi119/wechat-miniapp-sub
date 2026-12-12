CREATE TABLE "LuxuryBlindBoxRetention" (
 "id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL REFERENCES "Order"("id"), "customerId" TEXT NOT NULL REFERENCES "Customer"("id"),
 "custodyId" TEXT NOT NULL REFERENCES "LuxuryBlindBoxCustody"("id"), "vehicleId" TEXT NOT NULL REFERENCES "Vehicle"("id"),
 "ownerId" TEXT NOT NULL REFERENCES "VehicleOwner"("id"), "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'OFFERED', "revision" INTEGER NOT NULL DEFAULT 0, "source" JSONB NOT NULL, "sourceHash" TEXT NOT NULL,
 "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "customerConfirmedAt" TIMESTAMP(3),
 "contractId" TEXT REFERENCES "Contract"("id"), "archiveVersionId" TEXT REFERENCES "ArchiveVersion"("id"), "signedAt" TIMESTAMP(3),
 CHECK ("startsAt" < "endsAt"), CHECK ("status" IN ('OFFERED','AWAITING_SIGNATURE','EFFECTIVE','REVIEW','CANCELLED')),
 CHECK ("status" <> 'EFFECTIVE' OR ("signedAt" <= "startsAt" AND "signedAt" IS NOT NULL AND "archiveVersionId" IS NOT NULL AND "customerConfirmedAt" IS NOT NULL AND "contractId" IS NOT NULL))
);
CREATE UNIQUE INDEX "LuxuryBlindBoxRetention_contractId_key" ON "LuxuryBlindBoxRetention"("contractId");
CREATE UNIQUE INDEX "LuxuryBlindBoxRetention_archiveVersionId_key" ON "LuxuryBlindBoxRetention"("archiveVersionId");
CREATE UNIQUE INDEX "LuxuryBlindBoxRetention_orderId_sourceHash_key" ON "LuxuryBlindBoxRetention"("orderId","sourceHash");
CREATE INDEX "LuxuryBlindBoxRetention_custodyId_status_endsAt_idx" ON "LuxuryBlindBoxRetention"("custodyId","status","endsAt");
CREATE TABLE "LuxuryBlindBoxRetentionSettlement" (
 "id" TEXT PRIMARY KEY, "custodyId" TEXT NOT NULL REFERENCES "LuxuryBlindBoxCustody"("id"), "orderId" TEXT NOT NULL REFERENCES "Order"("id"),
 "customerId" TEXT NOT NULL REFERENCES "Customer"("id"), "billId" TEXT REFERENCES "Bill"("id"),
 "source" JSONB NOT NULL, "sourceHash" TEXT NOT NULL, "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "LuxuryBlindBoxRetentionSettlement_custodyId_key" ON "LuxuryBlindBoxRetentionSettlement"("custodyId");
CREATE UNIQUE INDEX "LuxuryBlindBoxRetentionSettlement_billId_key" ON "LuxuryBlindBoxRetentionSettlement"("billId");
