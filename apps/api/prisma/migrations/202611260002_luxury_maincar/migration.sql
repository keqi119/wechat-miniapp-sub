CREATE TABLE "MainCarOfferVersion" (
 "id" TEXT PRIMARY KEY, "offerId" TEXT NOT NULL, "version" INTEGER NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 0, "status" TEXT NOT NULL DEFAULT 'DRAFT',
 "title" TEXT NOT NULL, "description" TEXT NOT NULL, "category" TEXT NOT NULL,
 "productVersionId" TEXT NOT NULL REFERENCES "ProductVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "modelDefinitionIds" TEXT[] NOT NULL, "yearMin" INTEGER NOT NULL, "yearMax" INTEGER NOT NULL,
 "conditionStandard" TEXT NOT NULL, "vehicleIds" TEXT[] NOT NULL, "policyDraft" JSONB NOT NULL, "snapshot" JSONB,
 "createdBy" TEXT NOT NULL, "publishedBy" TEXT, "publishedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "MainCarOfferVersion_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED')),
 CONSTRAINT "MainCarOfferVersion_version_check" CHECK ("version">0 AND "revision">=0),
 CONSTRAINT "MainCarOfferVersion_year_check" CHECK ("yearMin">=1900 AND "yearMax"<=2100 AND "yearMin"<="yearMax"),
 CONSTRAINT "MainCarOfferVersion_published_check" CHECK ("status"<>'PUBLISHED' OR ("snapshot" IS NOT NULL AND "publishedBy" IS NOT NULL AND "publishedAt" IS NOT NULL AND "publishedBy"<>"createdBy"))
);
CREATE UNIQUE INDEX "MainCarOfferVersion_offerId_version_key" ON "MainCarOfferVersion"("offerId","version");
CREATE INDEX "MainCarOfferVersion_status_createdAt_idx" ON "MainCarOfferVersion"("status","createdAt");

CREATE TABLE "MainCarRequest" (
 "id" TEXT PRIMARY KEY, "customerId" TEXT NOT NULL REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "offerVersionId" TEXT NOT NULL REFERENCES "MainCarOfferVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "status" TEXT NOT NULL DEFAULT 'SUBMITTED', "revision" INTEGER NOT NULL DEFAULT 0,
 "offerSnapshot" JSONB NOT NULL, "consents" JSONB NOT NULL, "requestedStartDate" TEXT NOT NULL,
 "originAppId" TEXT NOT NULL, "note" TEXT NOT NULL DEFAULT '', "applicationId" TEXT,
 "assignedVehicleId" TEXT REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "assignedBy" TEXT, "assignedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "MainCarRequest_application_scope_fkey" FOREIGN KEY ("applicationId","customerId") REFERENCES "Application"("id","customerId") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "MainCarRequest_status_check" CHECK ("status" IN ('SUBMITTED','IN_REVIEW','REJECTED','CANCELLED','FIRST_VEHICLE_CONFIRMED')),
 CONSTRAINT "MainCarRequest_revision_check" CHECK ("revision">=0),
 CONSTRAINT "MainCarRequest_date_check" CHECK ("requestedStartDate" ~ '^\d{4}-\d{2}-\d{2}$'),
 CONSTRAINT "MainCarRequest_app_check" CHECK (length(trim("originAppId"))>0),
 CONSTRAINT "MainCarRequest_assignment_check" CHECK (("applicationId" IS NULL AND "assignedVehicleId" IS NULL AND "assignedBy" IS NULL AND "assignedAt" IS NULL AND "status"<>'FIRST_VEHICLE_CONFIRMED') OR ("applicationId" IS NOT NULL AND "assignedVehicleId" IS NOT NULL AND "assignedBy" IS NOT NULL AND "assignedAt" IS NOT NULL AND "status"='FIRST_VEHICLE_CONFIRMED'))
);
CREATE UNIQUE INDEX "MainCarRequest_applicationId_key" ON "MainCarRequest"("applicationId");
CREATE UNIQUE INDEX "MainCarRequest_applicationId_customerId_key" ON "MainCarRequest"("applicationId","customerId");
CREATE UNIQUE INDEX "MainCarRequest_active_customer_key" ON "MainCarRequest"("customerId") WHERE "status" IN ('SUBMITTED','IN_REVIEW');
CREATE INDEX "MainCarRequest_customerId_status_idx" ON "MainCarRequest"("customerId","status");
CREATE INDEX "MainCarRequest_status_createdAt_idx" ON "MainCarRequest"("status","createdAt");
