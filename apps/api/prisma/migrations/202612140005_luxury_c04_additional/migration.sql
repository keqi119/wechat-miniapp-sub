-- Freeze designation and authorized retention separately from base rent.
CREATE OR REPLACE FUNCTION guard_partner_c02_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE details jsonb;
BEGIN
 IF TG_OP <> 'INSERT' AND OLD."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL') THEN
  IF TG_OP = 'UPDATE' AND NEW."rentClaimKey" IS NULL AND OLD."rentClaimKey" IS NOT NULL
   AND (to_jsonb(OLD) - 'rentClaimKey') = (to_jsonb(NEW) - 'rentClaimKey')
   AND EXISTS (SELECT 1 FROM "PartnerSettlement" WHERE id = OLD."settlementId" AND status = 'REJECTED') THEN
   RETURN NEW;
  END IF;
  RAISE EXCEPTION 'C02_LINE_IMMUTABLE';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF EXISTS (SELECT 1 FROM "PartnerSettlementLine" l
   WHERE l."settlementId" = NEW."settlementId" AND l."sourceType" IS DISTINCT FROM NEW."sourceType"
    AND (NEW."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL') OR l."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL'))) THEN
  RAISE EXCEPTION 'C04_MIXED_STATEMENT';
 END IF;
 IF NEW."sourceType" = 'C03_ADDITIONAL' THEN
  details := NEW."sourceSnapshot" #> '{preview,additional}';
  IF COALESCE(NEW."sourceSnapshot" #>> '{preview,kind}','') NOT IN ('DESIGNATION','RETENTION')
   OR jsonb_typeof(NEW."sourceSnapshot" #> '{preview,decision}') IS DISTINCT FROM 'object'
   OR jsonb_typeof(NEW."sourceSnapshot" #> '{preview,handover}') IS DISTINCT FROM 'object'
   OR COALESCE(details ->> 'billId','') = '' THEN
   RAISE EXCEPTION 'C03_INVALID_ADDITIONAL';
  END IF;
 ELSIF NEW."sourceType" = 'C03_BASE' THEN
  details := NEW."sourceSnapshot" #> '{preview,month}';
 END IF;
 IF NEW."sourceType" IN ('C03_BASE','C03_ADDITIONAL') AND (
  NEW."orderId" IS NULL OR NEW.category <> 'REVENUE' OR NEW."sourceId" !~ '^[0-9a-f]{64}$'
  OR NEW."payableAmount" < 0 OR NEW."sourceShareAmount" < NEW."payableAmount"
  OR NEW."originalSettlementLineId" IS NOT NULL OR NEW."ruleVersionId" IS NOT NULL OR NEW."ruleSnapshot" IS NOT NULL
  OR cardinality(NEW."evidenceFileIds") IS DISTINCT FROM 0
  OR jsonb_typeof(details) IS DISTINCT FROM 'object'
  OR (NEW."sourceSnapshot" #>> '{preview,orderId}') IS DISTINCT FROM NEW."orderId"
  OR (NEW."sourceSnapshot" #>> '{preview,agreement,ownerId}') IS DISTINCT FROM NEW."ownerId"
  OR (details ->> 'partnerFen') IS DISTINCT FROM NEW."payableAmount"::text
  OR (details ->> 'basisFen') IS DISTINCT FROM NEW."sourceShareAmount"::text
 ) THEN
  RAISE EXCEPTION 'C03_INVALID_RENT';
 END IF;
 IF NEW."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL') THEN
  IF TG_OP <> 'INSERT' OR NEW."rentClaimKey" IS NULL OR NEW."rentClaimKey" IS DISTINCT FROM NEW."sourceId"
   OR NOT EXISTS (SELECT 1 FROM "PartnerSettlement" s WHERE s.id = NEW."settlementId"
     AND s."ownerId" = NEW."ownerId" AND s.status = 'DRAFT') THEN
   RAISE EXCEPTION 'C02_CLAIM_REQUIRED';
  END IF;
 ELSIF NEW."rentClaimKey" IS NOT NULL THEN
  RAISE EXCEPTION 'C04_CLAIM_FORBIDDEN';
 END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_partner_c04_header() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM "PartnerSettlementLine" WHERE "settlementId" = OLD.id AND "sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL')) THEN
  IF TG_OP = 'DELETE' OR OLD.status = 'REJECTED' OR
    (to_jsonb(OLD) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) THEN
   RAISE EXCEPTION 'C04_HEADER_IMMUTABLE';
  END IF;
  IF NEW.status IN ('APPROVED','OFFSET_REQUIRED','PAYMENT_RECORDED','PAID','SETTLED','RECOVERED')
   AND NOT EXISTS (SELECT 1 FROM "PartnerStatementConfirmation" WHERE "settlementId" = OLD.id AND "ownerId" = OLD."ownerId") THEN
   RAISE EXCEPTION 'C04_BILATERAL_REQUIRED';
  END IF;
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION release_partner_c02_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "PartnerSettlementLine" SET "rentClaimKey" = NULL
  WHERE "settlementId" = NEW.id AND "sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL') AND "rentClaimKey" IS NOT NULL;
 RETURN NEW;
END;
$$;
