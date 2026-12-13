-- A recovery never creates or edits an outgoing bank payment. The original
-- negative statement and, for a set-off, its positive target remain separate.
CREATE TABLE "PartnerStatementRecovery" (
 "id" TEXT PRIMARY KEY,
 "ownerId" TEXT NOT NULL,
 "settlementId" TEXT NOT NULL REFERENCES "PartnerSettlement"("id") ON DELETE RESTRICT,
 "version" INTEGER NOT NULL CHECK ("version" > 0),
 "kind" TEXT NOT NULL CHECK ("kind" IN ('RETURN','OFFSET')),
 "amount" INTEGER NOT NULL CHECK ("amount" > 0),
 "paymentId" TEXT REFERENCES "PartnerSettlementPayment"("id") ON DELETE RESTRICT,
 "paymentLineId" TEXT REFERENCES "PartnerSettlementLine"("id") ON DELETE RESTRICT,
 "targetId" TEXT REFERENCES "PartnerSettlement"("id") ON DELETE RESTRICT,
 "targetLineId" TEXT REFERENCES "PartnerSettlementLine"("id") ON DELETE RESTRICT,
 "entry" JSONB NOT NULL,
 "entryHash" TEXT NOT NULL CHECK ("entryHash" ~ '^[0-9a-f]{64}$'),
 "recordedBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (CASE WHEN kind='RETURN' THEN "paymentId" IS NOT NULL AND "paymentLineId" IS NOT NULL
   AND "targetId" IS NULL AND "targetLineId" IS NULL
  ELSE "paymentId" IS NULL AND "paymentLineId" IS NULL AND "targetId" IS NOT NULL AND "targetLineId" IS NOT NULL
   AND "targetId"<>"settlementId" END)
);
CREATE UNIQUE INDEX "PartnerStatementRecovery_settlementId_version_key" ON "PartnerStatementRecovery"("settlementId","version");
CREATE INDEX "PartnerStatementRecovery_targetId_idx" ON "PartnerStatementRecovery"("targetId");
CREATE INDEX "PartnerStatementRecovery_paymentId_paymentLineId_idx" ON "PartnerStatementRecovery"("paymentId","paymentLineId");
CREATE TABLE "PartnerStatementRecoveryReview" (
 "recoveryId" TEXT PRIMARY KEY REFERENCES "PartnerStatementRecovery"("id") ON DELETE RESTRICT,
 "decision" TEXT NOT NULL CHECK ("decision" IN ('APPROVE','REJECT')),
 "reason" TEXT NOT NULL,
 "postingKey" TEXT UNIQUE,
 "proofSha256" TEXT[] NOT NULL,
 "reviewHash" TEXT NOT NULL CHECK ("reviewHash" ~ '^[0-9a-f]{64}$'),
 "reviewedBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (CASE WHEN decision='APPROVE' THEN "postingKey" IS NOT NULL AND "postingKey" ~ '^[0-9a-f]{64}$'
   AND cardinality("proofSha256")>0 ELSE "postingKey" IS NULL AND cardinality("proofSha256")=0 END)
);
CREATE TRIGGER protect_c04_recovery BEFORE UPDATE OR DELETE ON "PartnerStatementRecovery"
 FOR EACH ROW EXECUTE FUNCTION protect_partner_transfer_history();
CREATE TRIGGER protect_c04_recovery_review BEFORE UPDATE OR DELETE ON "PartnerStatementRecoveryReview"
 FOR EACH ROW EXECUTE FUNCTION protect_partner_transfer_history();

CREATE FUNCTION check_c04_recovery_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE remaining BIGINT;
BEGIN
 PERFORM 1 FROM "PartnerSettlement" WHERE id IN (NEW."settlementId",NEW."targetId") ORDER BY id FOR UPDATE;
 SELECT -s."payableAmount"::bigint INTO remaining FROM "PartnerSettlement" s
  JOIN "PartnerStatementConfirmation" c ON c."settlementId"=s.id AND c."ownerId"=s."ownerId"
  WHERE s.id=NEW."settlementId" AND s."ownerId"=NEW."ownerId" AND s.status='OFFSET_REQUIRED'
    AND s."payableAmount"<0 AND s."reviewedBy" IS NOT NULL;
 IF remaining IS NULL OR EXISTS (
   SELECT 1 FROM "PartnerStatementRecovery" a LEFT JOIN "PartnerStatementRecoveryReview" b ON a.id=b."recoveryId"
    WHERE b."recoveryId" IS NULL AND (a."settlementId"=NEW."settlementId" OR a."targetId"=NEW."targetId"))
   THEN RAISE EXCEPTION 'C04_RECOVERY_PENDING'; END IF;
 SELECT remaining-COALESCE(sum(a.amount),0) INTO remaining FROM "PartnerStatementRecovery" a
  JOIN "PartnerStatementRecoveryReview" b ON b."recoveryId"=a.id AND b.decision='APPROVE' WHERE a."settlementId"=NEW."settlementId";
 IF NEW."amount">remaining THEN RAISE EXCEPTION 'C04_RECOVERY_AMOUNT'; END IF;
 IF NEW.kind='RETURN' THEN
  IF NOT EXISTS(SELECT 1 FROM "PartnerSettlementPayment" p JOIN "PartnerSettlementLine" l ON p."settlementId"=l."settlementId"
    WHERE p.id=NEW."paymentId" AND p."ownerId"=NEW."ownerId" AND p.status='RECONCILED' AND p."statementTransferId" IS NOT NULL
     AND l.id=NEW."paymentLineId" AND l."ownerId"=NEW."ownerId" AND p.amount>=NEW.amount AND l."payableAmount">=NEW.amount)
   THEN RAISE EXCEPTION 'C04_RECOVERY_PAYMENT'; END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM "PartnerSettlement" t JOIN "PartnerSettlementLine" l ON l."settlementId"=t.id
    JOIN "PartnerStatementConfirmation" c ON c."settlementId"=t.id AND c."ownerId"=t."ownerId"
    WHERE t.id=NEW."targetId" AND t.status='APPROVED' AND t."ownerId"=NEW."ownerId"
     AND l.id=NEW."targetLineId" AND l."ownerId"=NEW."ownerId" AND l."payableAmount">=NEW.amount)
   THEN RAISE EXCEPTION 'C04_RECOVERY_TARGET';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER check_c04_recovery_entry_trigger BEFORE INSERT ON "PartnerStatementRecovery"
 FOR EACH ROW EXECUTE FUNCTION check_c04_recovery_entry();

CREATE FUNCTION check_c04_recovery_reviewer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "PartnerStatementRecovery" WHERE id=NEW."recoveryId" AND "recordedBy"<>NEW."reviewedBy")
  THEN RAISE EXCEPTION 'C04_RECOVERY_SELF_REVIEW'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER check_c04_recovery_reviewer_trigger BEFORE INSERT ON "PartnerStatementRecoveryReview"
 FOR EACH ROW EXECUTE FUNCTION check_c04_recovery_reviewer();

-- Keep PAID reserved for cash-only statements. SETTLED always includes a
-- reviewed set-off, so neither side reports noncash closure as a bank transfer.
CREATE OR REPLACE FUNCTION check_partner_transfer_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cash BIGINT; credited BIGINT; recovered BIGINT;
BEGIN
 IF EXISTS (SELECT 1 FROM "PartnerStatementRecovery" WHERE "settlementId"=NEW.id) OR NEW.status='RECOVERED' THEN
  SELECT COALESCE(sum(a.amount),0) INTO recovered FROM "PartnerStatementRecovery" a
   JOIN "PartnerStatementRecoveryReview" b ON b."recoveryId"=a.id AND b.decision='APPROVE' WHERE a."settlementId"=NEW.id;
  IF NEW.status NOT IN ('OFFSET_REQUIRED','RECOVERED') OR NEW."payableAmount">=0 OR recovered > -NEW."payableAmount"::bigint
   OR (NEW.status='RECOVERED')<>(recovered = -NEW."payableAmount"::bigint) THEN RAISE EXCEPTION 'C04_RECOVERY_BALANCE'; END IF;
 END IF;
 IF EXISTS (SELECT 1 FROM "PartnerStatementTransfer" WHERE "settlementId"=NEW.id)
  OR EXISTS (SELECT 1 FROM "PartnerStatementRecovery" a LEFT JOIN "PartnerStatementRecoveryReview" b ON b."recoveryId"=a.id
    WHERE a."targetId"=NEW.id AND b.decision IS DISTINCT FROM 'REJECT') OR NEW.status='SETTLED' THEN
  SELECT COALESCE(sum(amount),0) INTO cash FROM "PartnerSettlementPayment" WHERE "settlementId"=NEW.id AND status='RECONCILED';
  SELECT COALESCE(sum(a.amount),0) INTO credited FROM "PartnerStatementRecovery" a
   JOIN "PartnerStatementRecoveryReview" b ON b."recoveryId"=a.id AND b.decision='APPROVE' WHERE a."targetId"=NEW.id;
  IF NEW.status NOT IN ('APPROVED','PAYMENT_RECORDED','PAID','SETTLED') OR cash+credited>NEW."payableAmount"
   OR (NEW.status='PAID')<>(cash=NEW."payableAmount") OR (NEW.status='SETTLED')<>(credited>0 AND cash+credited=NEW."payableAmount")
   THEN RAISE EXCEPTION 'C04_BALANCE_INVALID'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
