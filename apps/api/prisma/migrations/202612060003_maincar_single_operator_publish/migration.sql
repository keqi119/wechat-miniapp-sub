BEGIN;
ALTER TABLE "MainCarOfferVersion"
  DROP CONSTRAINT "MainCarOfferVersion_published_check",
  ADD CONSTRAINT "MainCarOfferVersion_published_check" CHECK (
    "status" <> 'PUBLISHED' OR ("snapshot" IS NOT NULL AND "publishedBy" IS NOT NULL AND "publishedAt" IS NOT NULL)
  );
COMMIT;
