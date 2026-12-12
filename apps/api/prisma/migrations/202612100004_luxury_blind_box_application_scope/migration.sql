ALTER TABLE "Application" DROP CONSTRAINT "Application_business_kind_check";

ALTER TABLE "Application" ADD CONSTRAINT "Application_business_kind_check" CHECK (
  ("businessKind" IS DISTINCT FROM 'LUXURY_BLIND_BOX'
    AND ("businessKind" IS NULL OR "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'))
    AND "subscriptionPlanId" IS NOT NULL AND "blindBoxPackageSnapshot" IS NULL)
  OR ("businessKind" IS NOT DISTINCT FROM 'LUXURY_BLIND_BOX' AND "originAppId" IS NOT NULL
    AND "subscriptionPlanId" IS NULL AND "blindBoxPackageSnapshot" IS NOT NULL
    AND "mainCarSnapshot" IS NULL AND "luxuryPackageSnapshot" IS NULL)
);
