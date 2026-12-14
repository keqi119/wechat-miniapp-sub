-- Scene upgrades are claimed by their bill, independently of the base subscription.
CREATE OR REPLACE FUNCTION guard_partner_c02_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE details jsonb;
BEGIN
 IF TG_OP <> 'INSERT' AND OLD."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT') THEN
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
    AND (NEW."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT') OR l."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT'))) THEN
  RAISE EXCEPTION 'C04_MIXED_STATEMENT';
 END IF;
 IF NEW."sourceType" = 'C03_ADJUSTMENT' THEN
  details := NEW."sourceSnapshot" -> 'adjustment';
  IF NEW."orderId" IS NULL OR NEW.category <> 'ADJUSTMENT'
   OR NEW."sourceId" !~ '^[0-9a-f]{64}$' OR NEW."sourceShareAmount" >= 0
   OR NEW."payableAmount" > 0 OR NEW."payableAmount" < NEW."sourceShareAmount"
   OR NEW."originalSettlementLineId" IS NULL OR NEW."ruleVersionId" IS NOT NULL OR NEW."ruleSnapshot" IS NOT NULL
   OR cardinality(NEW."evidenceFileIds") IS DISTINCT FROM 0
   OR (NEW."sourceSnapshot" #>> '{preview,kind}') IS DISTINCT FROM 'DESIGNATION'
   OR (NEW."sourceSnapshot" #>> '{preview,orderId}') IS DISTINCT FROM NEW."orderId"
   OR (NEW."sourceSnapshot" #>> '{preview,agreement,ownerId}') IS DISTINCT FROM NEW."ownerId"
   OR (details ->> 'kind') IS DISTINCT FROM 'C03_DESIGNATION_V1'
   OR (details ->> 'originalLineId') IS DISTINCT FROM NEW."originalSettlementLineId"
   OR (details ->> 'deltaFen') IS DISTINCT FROM NEW."payableAmount"::text
   OR (details ->> 'basisDeltaFen') IS DISTINCT FROM NEW."sourceShareAmount"::text
   OR EXISTS (SELECT 1 FROM "PartnerSettlementLine" WHERE "settlementId" = NEW."settlementId")
   OR NOT EXISTS (
    SELECT 1 FROM "PartnerSettlementLine" p
     JOIN "PartnerSettlement" s ON p."settlementId" = s.id AND p."ownerId" = s."ownerId"
     JOIN "PartnerStatementConfirmation" c ON c."settlementId" = s.id AND c."ownerId" = s."ownerId"
    WHERE p.id = NEW."originalSettlementLineId" AND p."ownerId" = NEW."ownerId"
     AND p."orderId" = NEW."orderId" AND p."sourceType" IN ('C03_ADDITIONAL','C03_ADJUSTMENT')
     AND p."rentClaimKey" = p."sourceId" AND p."settlementId" = details ->> 'originalSettlementId'
     AND p."sourceSnapshot" #>> '{preview,kind}' = 'DESIGNATION'
     AND p."sourceSnapshot" #>> '{preview,additional,billId}' = NEW."sourceSnapshot" #>> '{preview,additional,billId}'
     AND p."sourceSnapshot" #> '{preview,handover}' = NEW."sourceSnapshot" #> '{preview,handover}'
     AND p."sourceSnapshot" #> '{preview,agreement}' = NEW."sourceSnapshot" #> '{preview,agreement}'
     AND p."sourceSnapshot" #> '{preview,payments}' = NEW."sourceSnapshot" #> '{preview,payments}'
     AND p."sourceSnapshot" -> 'parties' = NEW."sourceSnapshot" -> 'parties'
     AND (NEW."sourceSnapshot" #>> '{preview,additional,basisFen}')::bigint -
      (p."sourceSnapshot" #>> '{preview,additional,basisFen}')::bigint = NEW."sourceShareAmount"
     AND (NEW."sourceSnapshot" #>> '{preview,additional,partnerFen}')::bigint -
      (p."sourceSnapshot" #>> '{preview,additional,partnerFen}')::bigint = NEW."payableAmount"
     AND c."statementHash" = details ->> 'originalStatementHash' AND c."proofHash" = details ->> 'originalProofHash'
     AND s."reviewedBy" IS NOT NULL AND s."reviewedAt" IS NOT NULL
     AND s.status IN ('APPROVED','PAYMENT_RECORDED','PAID','SETTLED','OFFSET_REQUIRED','RECOVERED')
   ) THEN
   RAISE EXCEPTION 'C03_INVALID_ADJUSTMENT';
  END IF;
 ELSIF NEW."sourceType" = 'C03_SCENE' THEN
  details := NEW."sourceSnapshot" #> '{preview,scene}';
  IF COALESCE(details ->> 'kind','') NOT IN ('SCENE','EXTENSION')
   OR jsonb_typeof(NEW."sourceSnapshot" #> '{preview,handover}') IS DISTINCT FROM 'object'
   OR jsonb_typeof(NEW."sourceSnapshot" #> '{preview,scheduled}') IS DISTINCT FROM 'object'
   OR jsonb_typeof(NEW."sourceSnapshot" #> '{preview,actual}') IS DISTINCT FROM 'object'
   OR COALESCE(details ->> 'billId','') = '' OR COALESCE(details ->> 'quoteId','') = ''
   OR COALESCE(details ->> 'sourceHash','') !~ '^[0-9a-f]{64}$'
   OR COALESCE(NEW."sourceSnapshot" #>> '{preview,archiveId}','') = ''
   OR COALESCE(NEW."sourceSnapshot" #>> '{preview,bookingId}','') = ''
   OR NEW."sourceShareAmount" <= 0
   OR (details ->> 'chargedDays')::bigint * (details ->> 'dailyUpgradeFen')::bigint IS DISTINCT FROM NEW."sourceShareAmount"::bigint
   OR (details ->> 'upgradeFen')::bigint - (details ->> 'reductionFen')::bigint IS DISTINCT FROM NEW."sourceShareAmount"::bigint
   OR (details ->> 'platformFen')::bigint + NEW."payableAmount" IS DISTINCT FROM NEW."sourceShareAmount"::bigint
   OR ((NEW."sourceShareAmount"::bigint * (NEW."sourceSnapshot" #>> '{preview,agreement,partnerRateBps}')::bigint + 5000) / 10000)
      IS DISTINCT FROM NEW."payableAmount"::bigint
   OR NOT EXISTS (SELECT 1 FROM "Bill" b WHERE b.id = details ->> 'billId' AND b."orderId" = NEW."orderId"
     AND b.amount::text = details ->> 'grossFen'
     AND ((details ->> 'kind' = 'SCENE' AND b.type = 'LUXURY_SCENE' AND b."scenarioQuoteId" = details ->> 'quoteId'
      AND b."scenarioId" = NEW."sourceSnapshot" #>> '{preview,bookingId}')
     OR (details ->> 'kind' = 'EXTENSION' AND b.type = 'LUXURY_EXTENSION' AND b."idempotencyKey" = 'luxury-extension:' || (details ->> 'quoteId'))))
  THEN
   RAISE EXCEPTION 'C03_INVALID_SCENE';
  END IF;
 ELSIF NEW."sourceType" = 'C03_ADDITIONAL' THEN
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
 IF NEW."sourceType" IN ('C03_BASE','C03_ADDITIONAL','C03_SCENE') AND (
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
 IF NEW."sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT') THEN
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
 IF EXISTS (SELECT 1 FROM "PartnerSettlementLine" WHERE "settlementId" = OLD.id AND "sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT')) THEN
  IF TG_OP = 'DELETE' OR OLD.status = 'REJECTED' OR
    (to_jsonb(OLD) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','revision','submittedBy','reviewedBy','reviewedAt','reviewReason']) THEN
   RAISE EXCEPTION 'C04_HEADER_IMMUTABLE';
  END IF;
  IF NEW.status = 'REJECTED' AND EXISTS (
   SELECT 1 FROM "PartnerSettlementLine" p JOIN "PartnerSettlementLine" a ON a."originalSettlementLineId" = p.id
    WHERE p."settlementId" = OLD.id AND a."sourceType" = 'C03_ADJUSTMENT' AND a."rentClaimKey" IS NOT NULL) THEN
   RAISE EXCEPTION 'C04_HAS_ADJUSTMENT';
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
  WHERE "settlementId" = NEW.id AND "sourceType" IN ('C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE','C03_ADJUSTMENT') AND "rentClaimKey" IS NOT NULL;
 RETURN NEW;
END;
$$;
