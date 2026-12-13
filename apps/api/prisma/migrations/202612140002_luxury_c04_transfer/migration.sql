-- Requests and bank observations remain separate from confirmed cash.
CREATE TABLE "PartnerStatementTransfer" (
 "id" TEXT PRIMARY KEY,
 "ownerId" TEXT NOT NULL,
 "settlementId" TEXT NOT NULL REFERENCES "PartnerSettlement"("id") ON DELETE RESTRICT,
 "version" INTEGER NOT NULL CHECK ("version" > 0),
 "amount" INTEGER NOT NULL CHECK ("amount" > 0),
 "transferKey" TEXT NOT NULL CHECK ("transferKey" ~ '^[0-9a-f]{64}$'),
 "request" JSONB NOT NULL,
 "requestHash" TEXT NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
 "recordedBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PartnerStatementTransfer_transferKey_key" ON "PartnerStatementTransfer"("transferKey");
CREATE UNIQUE INDEX "PartnerStatementTransfer_settlementId_version_key" ON "PartnerStatementTransfer"("settlementId","version");

CREATE TABLE "PartnerStatementTransferEvent" (
 "id" TEXT PRIMARY KEY,
 "transferId" TEXT NOT NULL REFERENCES "PartnerStatementTransfer"("id") ON DELETE RESTRICT,
 "seq" INTEGER NOT NULL CHECK ("seq" > 0),
 "kind" TEXT NOT NULL CHECK ("kind" IN ('UNKNOWN','NOT_CREDITED','PAID','FAILED','RETURNED','CONFIRMED_PAID','CONFIRMED_FAILED')),
 "payload" JSONB NOT NULL,
 "eventHash" TEXT NOT NULL CHECK ("eventHash" ~ '^[0-9a-f]{64}$'),
 "receiptKey" TEXT UNIQUE,
 "receiptSha256" TEXT[] NOT NULL,
 "recordedBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (CASE WHEN "kind" = 'CONFIRMED_PAID' THEN "receiptKey" IS NOT NULL
   AND "receiptKey" ~ '^[0-9a-f]{64}$' AND cardinality("receiptSha256") > 0
  ELSE "receiptKey" IS NULL AND cardinality("receiptSha256") = 0 END)
);
CREATE UNIQUE INDEX "PartnerStatementTransferEvent_transferId_seq_key" ON "PartnerStatementTransferEvent"("transferId","seq");
ALTER TABLE "PartnerSettlementPayment" ADD COLUMN "statementTransferId" TEXT REFERENCES "PartnerStatementTransfer"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX "PartnerSettlementPayment_statementTransferId_key" ON "PartnerSettlementPayment"("statementTransferId");

CREATE FUNCTION protect_partner_transfer_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'C04_TRANSFER_IMMUTABLE';
END;
$$;
CREATE TRIGGER protect_partner_transfer_trigger BEFORE UPDATE OR DELETE ON "PartnerStatementTransfer"
 FOR EACH ROW EXECUTE FUNCTION protect_partner_transfer_history();
CREATE TRIGGER protect_partner_transfer_event_trigger BEFORE UPDATE OR DELETE ON "PartnerStatementTransferEvent"
 FOR EACH ROW EXECUTE FUNCTION protect_partner_transfer_history();

CREATE FUNCTION check_partner_transfer_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' AND OLD."statementTransferId" IS NOT NULL THEN RAISE EXCEPTION 'C04_TRANSFER_IMMUTABLE'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF NEW."statementTransferId" IS NOT NULL THEN
  IF TG_OP <> 'INSERT' OR NEW.status <> 'RECONCILED' OR NOT EXISTS (
   SELECT 1 FROM "PartnerStatementTransfer" t JOIN "PartnerStatementTransferEvent" e ON e."transferId" = t.id
    JOIN "PartnerSettlement" s ON s.id = t."settlementId"
    WHERE t.id = NEW."statementTransferId" AND t."settlementId" = NEW."settlementId"
     AND t."ownerId" = NEW."ownerId" AND t.amount = NEW.amount AND e.kind = 'CONFIRMED_PAID'
     AND e."recordedBy" = NEW."reconciledBy" AND s."ownerId" = t."ownerId"
     AND s."accountHash" = NEW."accountHash" AND s."accountVersionId" = NEW."accountVersionId"
     AND s.status = 'PAYMENT_RECORDED')
   THEN RAISE EXCEPTION 'C04_CASH_PROOF_REQUIRED'; END IF;
 ELSIF EXISTS (SELECT 1 FROM "PartnerStatementTransfer" WHERE "settlementId" = NEW."settlementId") THEN
  RAISE EXCEPTION 'C04_TRACK_REQUIRED';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER check_partner_transfer_payment_trigger BEFORE INSERT OR UPDATE OR DELETE ON "PartnerSettlementPayment"
 FOR EACH ROW EXECUTE FUNCTION check_partner_transfer_payment();

CREATE FUNCTION check_partner_transfer_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE settled BIGINT;
BEGIN
 IF EXISTS (SELECT 1 FROM "PartnerStatementTransfer" WHERE "settlementId" = NEW.id) THEN
  IF NEW.status NOT IN ('APPROVED','PAYMENT_RECORDED','PAID') THEN RAISE EXCEPTION 'C04_HAS_TRANSFERS'; END IF;
  SELECT COALESCE(SUM(amount),0) INTO settled FROM "PartnerSettlementPayment"
   WHERE "settlementId" = NEW.id AND status = 'RECONCILED';
  IF settled > NEW."payableAmount" OR (NEW.status = 'PAID') <> (settled = NEW."payableAmount")
   THEN RAISE EXCEPTION 'C04_BALANCE_INVALID'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER check_partner_transfer_balance_trigger BEFORE UPDATE ON "PartnerSettlement"
 FOR EACH ROW EXECUTE FUNCTION check_partner_transfer_balance();
