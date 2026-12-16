-- Keep every previously enabled version unchanged on publication. Public sales
-- select the greatest published version for a package, including a paused head.
-- The unique draft and (packageKey, version) constraints remain in force.
BEGIN;
ALTER TABLE "LuxuryBlindBoxPackageVersion" DROP CONSTRAINT "LuxuryBlindBoxPackageVersion_state_check";
ALTER TABLE "LuxuryBlindBoxPackageVersion" ADD CONSTRAINT "LuxuryBlindBoxPackageVersion_state_check" CHECK (
  "packageKey" IN ('PERFORMANCE','BUSINESS') AND "version">0 AND "revision">=0
  AND jsonb_typeof("configuration")='object'
  AND (
    ("status"='DRAFT' AND "publishedAt" IS NULL AND "publishedBy" IS NULL AND "retiredAt" IS NULL
      AND "snapshot" IS NULL AND "snapshotHash" IS NULL)
    OR ("status" IN ('PUBLISHED','SUSPENDED','RETIRED') AND "publishedAt" IS NOT NULL AND "publishedBy" IS NOT NULL
      AND "snapshot" IS NOT NULL AND jsonb_typeof("snapshot")='object' AND "snapshotHash" IS NOT NULL AND "snapshotHash" ~ '^[0-9a-f]{64}$'
      AND (("status"='RETIRED' AND "retiredAt" IS NOT NULL AND "retiredAt">="publishedAt")
        OR ("status" IN ('PUBLISHED','SUSPENDED') AND "retiredAt" IS NULL)))
  )
);
DROP INDEX "LuxuryBlindBoxPackageVersion_live_key";
COMMIT;
