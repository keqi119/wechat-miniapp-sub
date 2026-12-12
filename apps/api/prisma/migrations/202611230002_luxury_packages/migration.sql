CREATE TABLE "LuxuryPackageVersion" (
 "id" TEXT NOT NULL, "packageId" TEXT NOT NULL, "version" INTEGER NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 0, "status" TEXT NOT NULL DEFAULT 'DRAFT',
 "title" TEXT NOT NULL, "description" TEXT NOT NULL, "productVersionId" TEXT NOT NULL,
 "vehicleIds" TEXT[] NOT NULL, "snapshot" JSONB NOT NULL, "createdBy" TEXT NOT NULL,
 "publishedBy" TEXT, "publishedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "LuxuryPackageVersion_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "LuxuryPackageVersion_productVersionId_fkey" FOREIGN KEY ("productVersionId") REFERENCES "ProductVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "LuxuryPackageVersion_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED')),
 CONSTRAINT "LuxuryPackageVersion_version_check" CHECK ("version" > 0 AND "revision" >= 0)
);
CREATE UNIQUE INDEX "LuxuryPackageVersion_packageId_version_key" ON "LuxuryPackageVersion"("packageId","version");
CREATE INDEX "LuxuryPackageVersion_status_createdAt_idx" ON "LuxuryPackageVersion"("status","createdAt");
CREATE TABLE "LuxuryApplication" (
 "id" TEXT NOT NULL, "customerId" TEXT NOT NULL, "packageVersionId" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'SUBMITTED', "revision" INTEGER NOT NULL DEFAULT 0,
 "packageSnapshot" JSONB NOT NULL, "preferredVehicleIds" TEXT[] NOT NULL,
 "preferencesNonbindingAccepted" BOOLEAN NOT NULL, "consents" JSONB NOT NULL,
 "applicationId" TEXT, "assignedVehicleId" TEXT, "assignedBy" TEXT, "assignedAt" TIMESTAMP(3),
 "note" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "LuxuryApplication_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "LuxuryApplication_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "LuxuryApplication_packageVersionId_fkey" FOREIGN KEY ("packageVersionId") REFERENCES "LuxuryPackageVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "LuxuryApplication_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "LuxuryApplication_assignedVehicleId_fkey" FOREIGN KEY ("assignedVehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "LuxuryApplication_status_check" CHECK ("status" IN ('SUBMITTED','IN_REVIEW','REJECTED','CANCELLED','FIRST_VEHICLE_CONFIRMED')),
 CONSTRAINT "LuxuryApplication_preference_check" CHECK ("preferencesNonbindingAccepted" = true AND "revision" >= 0),
 CONSTRAINT "LuxuryApplication_assignment_check" CHECK (("applicationId" IS NULL AND "assignedVehicleId" IS NULL AND "assignedBy" IS NULL AND "assignedAt" IS NULL) OR ("applicationId" IS NOT NULL AND "assignedVehicleId" IS NOT NULL AND "assignedBy" IS NOT NULL AND "assignedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "LuxuryApplication_applicationId_key" ON "LuxuryApplication"("applicationId");
CREATE INDEX "LuxuryApplication_customerId_status_idx" ON "LuxuryApplication"("customerId","status");
CREATE INDEX "LuxuryApplication_status_createdAt_idx" ON "LuxuryApplication"("status","createdAt");
ALTER TABLE "Application" ADD COLUMN "luxuryPackageSnapshot" JSONB;
ALTER TABLE "FinalPlan" ADD COLUMN "luxuryPackageSnapshot" JSONB;
