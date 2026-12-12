BEGIN;
ALTER TABLE "MainCarOfferVersion"
  DROP CONSTRAINT "MainCarOfferVersion_status_check",
  ADD CONSTRAINT "MainCarOfferVersion_status_check" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'VOIDED'));
COMMIT;
