-- An unclassified historical row is not permission to infer its business scope.
-- Revert provisional metadata from 001; the audited backfill command verifies
-- actual plan / vehicle / immutable snapshot sources before assigning a value.
-- Commercial and signed JSON is never changed.
UPDATE "Order" SET "businessKind"=NULL
 WHERE "originAppId" IS NULL AND "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY');
UPDATE "Application" SET "businessKind"=NULL
 WHERE "originAppId" IS NULL AND "mainCarSnapshot" IS NULL
 AND "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY');
UPDATE "ProductVersion" SET "businessKind"=NULL
 WHERE "businessKind" IN ('STANDARD_SUBSCRIPTION','LUXURY_LEGACY')
 AND "createdAt" <= (SELECT "finished_at" FROM "_prisma_migrations"
 WHERE "migration_name"='202611260001_luxury_business_scope' AND "finished_at" IS NOT NULL
 ORDER BY "finished_at" DESC LIMIT 1);
