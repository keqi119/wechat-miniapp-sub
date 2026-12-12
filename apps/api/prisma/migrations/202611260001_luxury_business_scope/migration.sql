-- Provenance metadata only. Signed/commercial JSON is never rewritten.
ALTER TABLE "Application" ADD COLUMN "businessKind" TEXT, ADD COLUMN "originAppId" TEXT, ADD COLUMN "mainCarSnapshot" JSONB;
ALTER TABLE "FinalPlan" ADD COLUMN "mainCarSnapshot" JSONB;
ALTER TABLE "Order" ADD COLUMN "businessKind" TEXT, ADD COLUMN "originAppId" TEXT;
ALTER TABLE "ProductVersion" ADD COLUMN "businessKind" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "originAppId" TEXT;

-- Null remains deliberately unclassified for malformed/unknown legacy sources.
UPDATE "Application" SET "businessKind"=CASE
 WHEN "luxuryPackageSnapshot" IS NULL THEN 'STANDARD_SUBSCRIPTION'
 WHEN "luxuryPackageSnapshot"->>'schema'='LUXURY_PACKAGE_V1' THEN 'LUXURY_LEGACY'
 ELSE NULL END;
UPDATE "Order" o SET "businessKind"=a."businessKind" FROM "Application" a WHERE o."applicationId"=a.id;
UPDATE "ProductVersion" p SET "businessKind"=CASE
 WHEN EXISTS(SELECT 1 FROM "LuxuryPackageVersion" l WHERE l."productVersionId"=p.id) THEN 'LUXURY_LEGACY'
 ELSE 'STANDARD_SUBSCRIPTION' END;

ALTER TABLE "Application" ADD CONSTRAINT "Application_business_kind_check" CHECK ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'));
ALTER TABLE "Order" ADD CONSTRAINT "Order_business_kind_check" CHECK ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'));
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_business_kind_check" CHECK ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'));
ALTER TABLE "Application" ADD CONSTRAINT "Application_maincar_source_check" CHECK ("mainCarSnapshot" IS NULL OR COALESCE("businessKind"='LUXURY_MAINCAR' AND "luxuryPackageSnapshot" IS NULL AND "mainCarSnapshot"->>'schema'='LUXURY_MAINCAR_V1',false));
ALTER TABLE "FinalPlan" ADD CONSTRAINT "FinalPlan_maincar_source_check" CHECK ("mainCarSnapshot" IS NULL OR COALESCE("luxuryPackageSnapshot" IS NULL AND "mainCarSnapshot"->>'schema'='LUXURY_MAINCAR_V1',false));
CREATE UNIQUE INDEX "Application_id_customerId_key" ON "Application"("id","customerId");
CREATE INDEX "Application_customer_business_status_idx" ON "Application"("customerId","businessKind","status");
CREATE INDEX "Order_customer_business_status_idx" ON "Order"("customerId","businessKind","status");
