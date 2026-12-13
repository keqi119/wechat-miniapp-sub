-- New C04 statements reference immutable C02 facts. Legacy lines retain NULL keys.
ALTER TABLE "PartnerSettlementLine" ADD COLUMN "rentClaimKey" TEXT;
CREATE UNIQUE INDEX "PartnerSettlementLine_rentClaimKey_key" ON "PartnerSettlementLine"("rentClaimKey");

CREATE TABLE "PartnerStatementConfirmation" (
 "settlementId" TEXT PRIMARY KEY REFERENCES "PartnerSettlement"("id") ON DELETE RESTRICT,
 "ownerId" TEXT NOT NULL,
 "documentNumber" TEXT NOT NULL,
 "statementHash" TEXT NOT NULL CHECK ("statementHash" ~ '^[0-9a-f]{64}$'),
 "basis" JSONB NOT NULL,
 "evidenceFileIds" TEXT[] NOT NULL,
 "evidenceSha256" TEXT[] NOT NULL,
 "proofHash" TEXT NOT NULL CHECK ("proofHash" ~ '^[0-9a-f]{64}$'),
 "recordedBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (cardinality("evidenceFileIds") > 0 AND cardinality("evidenceFileIds") = cardinality("evidenceSha256"))
);
CREATE UNIQUE INDEX "PartnerStatementConfirmation_ownerId_documentNumber_key"
 ON "PartnerStatementConfirmation"("ownerId","documentNumber");

CREATE FUNCTION guard_partner_c04_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'C04_PROOF_IMMUTABLE'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "PartnerSettlement" s WHERE s.id = NEW."settlementId"
  AND s."ownerId" = NEW."ownerId" AND s.status = 'SUBMITTED') THEN
  RAISE EXCEPTION 'C04_NOT_SUBMITTED';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_partner_c04_confirmation_trigger BEFORE INSERT OR UPDATE OR DELETE
 ON "PartnerStatementConfirmation" FOR EACH ROW EXECUTE FUNCTION guard_partner_c04_confirmation();

CREATE FUNCTION guard_partner_c02_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' AND OLD."sourceType" = 'C02_FIXED' THEN
  IF TG_OP = 'UPDATE' AND NEW."rentClaimKey" IS NULL AND OLD."rentClaimKey" IS NOT NULL
   AND (to_jsonb(OLD) - 'rentClaimKey') = (to_jsonb(NEW) - 'rentClaimKey')
   AND EXISTS (SELECT 1 FROM "PartnerSettlement" WHERE id = OLD."settlementId" AND status = 'REJECTED') THEN
   RETURN NEW;
  END IF;
  RAISE EXCEPTION 'C02_LINE_IMMUTABLE';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF NEW."sourceType" = 'C02_FIXED' THEN
  IF TG_OP <> 'INSERT' OR NEW."rentClaimKey" IS NULL OR NEW."rentClaimKey" IS DISTINCT FROM NEW."sourceId"
   OR NOT EXISTS (SELECT 1 FROM "PartnerSettlement" s WHERE s.id = NEW."settlementId"
     AND s."ownerId" = NEW."ownerId" AND s.status = 'DRAFT') THEN
   RAISE EXCEPTION 'C02_CLAIM_REQUIRED';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_partner_c02_line_trigger BEFORE INSERT OR UPDATE OR DELETE
 ON "PartnerSettlementLine" FOR EACH ROW EXECUTE FUNCTION guard_partner_c02_line();

CREATE FUNCTION guard_partner_c04_header() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM "PartnerSettlementLine" WHERE "settlementId" = OLD.id AND "sourceType" = 'C02_FIXED') THEN
  IF TG_OP = 'DELETE' OR OLD.status = 'REJECTED' OR
    (to_jsonb(OLD) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) THEN
   RAISE EXCEPTION 'C04_HEADER_IMMUTABLE';
  END IF;
  IF NEW.status IN ('APPROVED','OFFSET_REQUIRED','PAYMENT_RECORDED','PAID')
   AND NOT EXISTS (SELECT 1 FROM "PartnerStatementConfirmation" WHERE "settlementId" = OLD.id AND "ownerId" = OLD."ownerId") THEN
   RAISE EXCEPTION 'C04_BILATERAL_REQUIRED';
  END IF;
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_partner_c04_header_trigger BEFORE UPDATE OR DELETE
 ON "PartnerSettlement" FOR EACH ROW EXECUTE FUNCTION guard_partner_c04_header();

CREATE FUNCTION release_partner_c02_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "PartnerSettlementLine" SET "rentClaimKey" = NULL
  WHERE "settlementId" = NEW.id AND "sourceType" = 'C02_FIXED' AND "rentClaimKey" IS NOT NULL;
 RETURN NEW;
END;
$$;
CREATE TRIGGER release_partner_c02_claim_trigger AFTER UPDATE OF status ON "PartnerSettlement"
 FOR EACH ROW WHEN (NEW.status = 'REJECTED' AND OLD.status <> 'REJECTED') EXECUTE FUNCTION release_partner_c02_claim();
