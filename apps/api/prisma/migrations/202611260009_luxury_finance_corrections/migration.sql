-- DropIndex
DROP INDEX "BillCredit_lineId_billId_key";

-- DropIndex
DROP INDEX "CompensationPayout_lineId_key";

-- DropIndex
DROP INDEX "CompensationPayout_lineId_orderId_customerId_key";

-- AlterTable
ALTER TABLE "LuxurySettlement" ADD COLUMN     "recoveryAcceptanceJson" JSONB;

-- AlterTable
ALTER TABLE "LuxurySettlementLine" ADD COLUMN     "direction" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "sourceJson" JSONB;

-- AlterTable
ALTER TABLE "BillAdjustment" ADD COLUMN     "direction" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "BillCredit" ADD COLUMN     "creditReleaseId" TEXT,
ADD COLUMN     "sourceKey" TEXT;

-- AlterTable
ALTER TABLE "CompensationPayout" ADD COLUMN     "cancelledAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "creditReleaseId" TEXT,
ADD COLUMN     "sourceKey" TEXT;

-- CreateTable
CREATE TABLE "BillCreditRelease" (
    "id" TEXT NOT NULL,
    "creditId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillCreditRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompensationPayoutCancellation" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompensationPayoutCancellation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillCreditRelease_creditId_lineId_key" ON "BillCreditRelease"("creditId", "lineId");

-- CreateIndex
CREATE UNIQUE INDEX "BillCreditRelease_id_orderId_customerId_key" ON "BillCreditRelease"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayoutCancellation_payoutId_lineId_key" ON "CompensationPayoutCancellation"("payoutId", "lineId");

-- CreateIndex
CREATE UNIQUE INDEX "BillCredit_sourceKey_key" ON "BillCredit"("sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "BillCredit_id_orderId_customerId_key" ON "BillCredit"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_sourceKey_key" ON "CompensationPayout"("sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_creditReleaseId_key" ON "CompensationPayout"("creditReleaseId");

-- CreateIndex
CREATE INDEX "CompensationPayout_lineId_idx" ON "CompensationPayout"("lineId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_id_orderId_customerId_key" ON "CompensationPayout"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_creditReleaseId_orderId_customerId_key" ON "CompensationPayout"("creditReleaseId", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "BillCredit" ADD CONSTRAINT "BillCredit_creditReleaseId_orderId_customerId_fkey" FOREIGN KEY ("creditReleaseId", "orderId", "customerId") REFERENCES "BillCreditRelease"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillCreditRelease" ADD CONSTRAINT "BillCreditRelease_creditId_orderId_customerId_fkey" FOREIGN KEY ("creditId", "orderId", "customerId") REFERENCES "BillCredit"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillCreditRelease" ADD CONSTRAINT "BillCreditRelease_lineId_orderId_customerId_fkey" FOREIGN KEY ("lineId", "orderId", "customerId") REFERENCES "LuxurySettlementLine"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CompensationPayout" ADD CONSTRAINT "CompensationPayout_creditReleaseId_orderId_customerId_fkey" FOREIGN KEY ("creditReleaseId", "orderId", "customerId") REFERENCES "BillCreditRelease"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CompensationPayoutCancellation" ADD CONSTRAINT "CompensationPayoutCancellation_payoutId_orderId_customerId_fkey" FOREIGN KEY ("payoutId", "orderId", "customerId") REFERENCES "CompensationPayout"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CompensationPayoutCancellation" ADD CONSTRAINT "CompensationPayoutCancellation_lineId_orderId_customerId_fkey" FOREIGN KEY ("lineId", "orderId", "customerId") REFERENCES "LuxurySettlementLine"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Stable keys retain prior rows when upgrading a populated database.
UPDATE "BillCredit" SET "sourceKey"='legacy-credit:'||id WHERE "sourceKey" IS NULL;
UPDATE "CompensationPayout" SET "sourceKey"='legacy-payout:'||id WHERE "sourceKey" IS NULL;
ALTER TABLE "BillCredit" ALTER COLUMN "sourceKey" SET NOT NULL;
ALTER TABLE "CompensationPayout" ALTER COLUMN "sourceKey" SET NOT NULL;

ALTER TABLE "LuxurySettlementLine" DROP CONSTRAINT "LuxurySettlementLine_amount_kind_check";
ALTER TABLE "LuxurySettlementLine" ADD CONSTRAINT "LuxurySettlementLine_amount_kind_check" CHECK (
 "amount">=0 AND "direction" IN (1,-1)
 AND "kind" IN ('LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT','TEMPORARY_COMPENSATION','TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_COMPENSATION','NO_VEHICLE_SERVICE_REMISSION','UNPERFORMED_SERVICE_REDUCTION')
 AND ("direction"=1 OR ("sourceJson" IS NOT NULL AND jsonb_typeof("sourceJson"->'originalLineId')='string'))
 AND ("chargeBillId" IS NULL OR "direction"=-1 OR "kind" IN ('LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT'))
);
ALTER TABLE "BillAdjustment" ADD CONSTRAINT "BillAdjustment_direction_check" CHECK ("direction" IN (1,-1));
ALTER TABLE "BillCreditRelease" ADD CONSTRAINT "BillCreditRelease_positive_amount" CHECK ("amount">0);
ALTER TABLE "CompensationPayoutCancellation" ADD CONSTRAINT "CompensationPayoutCancellation_positive_amount" CHECK ("amount">0);
ALTER TABLE "CompensationPayout" DROP CONSTRAINT "CompensationPayout_state_check";
ALTER TABLE "CompensationPayout" ADD CONSTRAINT "CompensationPayout_state_check" CHECK (
 "amount">0 AND "revision">=0 AND "cancelledAmount">=0 AND "cancelledAmount"<="amount"
 AND "status" IN ('RESERVED','RECORDED','CONFIRMED','FAILED','UNKNOWN','CANCELLED')
 AND (("status"='CANCELLED' AND "cancelledAmount"="amount") OR ("status"<>'CANCELLED' AND "cancelledAmount"<"amount"))
 AND ("status" NOT IN ('RECORDED','CONFIRMED') OR ("createdBy" IS NOT NULL AND "recordedBy" IS NOT NULL AND "recordedAt" IS NOT NULL AND "evidenceFileId" IS NOT NULL AND "receiptKey" IS NOT NULL AND "receiptJson" IS NOT NULL AND "recipientJson" IS NOT NULL AND "recipientHash" IS NOT NULL))
 AND ("status"<>'CONFIRMED' OR ("reviewedBy" IS NOT NULL AND "paidAt" IS NOT NULL AND "reviewedBy"<>"recordedBy"))
);
CREATE OR REPLACE FUNCTION guard_luxury_money_line_kind() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_kind text; source_amount integer; source_direction integer;
BEGIN
 SELECT kind,amount,direction INTO source_kind,source_amount,source_direction FROM "LuxurySettlementLine" WHERE id=NEW."lineId";
 IF source_kind IS NULL OR NEW.amount>source_amount THEN
  RAISE EXCEPTION 'Luxury money action exceeds its source' USING ERRCODE='23514';
 END IF;
 IF TG_TABLE_NAME='BillAdjustment' THEN
  IF NOT (
   (source_kind IN ('TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_SERVICE_REMISSION','UNPERFORMED_SERVICE_REDUCTION') AND NEW.direction=source_direction)
   OR (source_kind IN ('LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT') AND source_direction=-1 AND NEW.direction=1)
  ) THEN RAISE EXCEPTION 'Adjustment does not match approved direction' USING ERRCODE='23514'; END IF;
 ELSE
  IF source_direction<>1 OR source_kind NOT IN ('TEMPORARY_COMPENSATION','NO_VEHICLE_COMPENSATION') THEN
   RAISE EXCEPTION 'Compensation requires an approved positive entitlement' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- Financial history is append-only. A charge-bill pointer can be bound once in its creating transaction.
CREATE FUNCTION guard_luxury_financial_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Luxury financial history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='LuxurySettlementLine' THEN
  IF (to_jsonb(OLD)-'chargeBillId') IS DISTINCT FROM (to_jsonb(NEW)-'chargeBillId') OR (OLD."chargeBillId" IS NOT NULL AND OLD."chargeBillId" IS DISTINCT FROM NEW."chargeBillId") THEN
   RAISE EXCEPTION 'Luxury settlement lines are immutable' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='CompensationPayout' THEN
  IF (OLD.id,OLD."lineId",OLD."orderId",OLD."customerId",OLD.amount,OLD."sourceKey",OLD."creditReleaseId",OLD."createdAt") IS DISTINCT FROM (NEW.id,NEW."lineId",NEW."orderId",NEW."customerId",NEW.amount,NEW."sourceKey",NEW."creditReleaseId",NEW."createdAt")
   OR (OLD.status<>'RESERVED' AND OLD."cancelledAmount" IS DISTINCT FROM NEW."cancelledAmount")
   OR NEW."cancelledAmount"<OLD."cancelledAmount" THEN
   RAISE EXCEPTION 'Payout source or settled cancellation is immutable' USING ERRCODE='23514';
  END IF;
 ELSE RAISE EXCEPTION 'Luxury money postings are append-only' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "LuxurySettlementLine_history_guard" BEFORE UPDATE OR DELETE ON "LuxurySettlementLine" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();
CREATE TRIGGER "BillAdjustment_history_guard" BEFORE UPDATE OR DELETE ON "BillAdjustment" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();
CREATE TRIGGER "BillCredit_history_guard" BEFORE UPDATE OR DELETE ON "BillCredit" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();
CREATE TRIGGER "BillCreditRelease_history_guard" BEFORE UPDATE OR DELETE ON "BillCreditRelease" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();
CREATE TRIGGER "CompensationPayout_history_guard" BEFORE UPDATE OR DELETE ON "CompensationPayout" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();
CREATE TRIGGER "CompensationPayoutCancellation_history_guard" BEFORE UPDATE OR DELETE ON "CompensationPayoutCancellation" FOR EACH ROW EXECUTE FUNCTION guard_luxury_financial_history();

-- Deferred sums permit posting and cache updates in either order within one locked transaction.
CREATE FUNCTION check_luxury_financial_releases() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_id text; allowed_amount integer; posted_amount bigint; source_direction integer; source_kind text;
BEGIN
 IF TG_TABLE_NAME IN ('CompensationPayout','CompensationPayoutCancellation') THEN
  IF TG_TABLE_NAME='CompensationPayout' THEN target_id=NEW.id; ELSE target_id=NEW."payoutId"; END IF;
  SELECT "cancelledAmount" INTO allowed_amount FROM "CompensationPayout" WHERE id=target_id;
  SELECT coalesce(sum(amount),0) INTO posted_amount FROM "CompensationPayoutCancellation" WHERE "payoutId"=target_id;
  IF allowed_amount IS DISTINCT FROM posted_amount THEN RAISE EXCEPTION 'Payout cancellation cache must match immutable postings' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='CompensationPayoutCancellation' THEN
   SELECT direction,kind INTO source_direction,source_kind FROM "LuxurySettlementLine" WHERE id=NEW."lineId";
   IF source_direction<>-1 OR source_kind NOT IN ('TEMPORARY_COMPENSATION','NO_VEHICLE_COMPENSATION') THEN RAISE EXCEPTION 'Cancellation requires compensation correction' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 IF TG_TABLE_NAME='BillCreditRelease' THEN
  SELECT amount INTO allowed_amount FROM "BillCredit" WHERE id=NEW."creditId";
  SELECT coalesce(sum(amount),0) INTO posted_amount FROM "BillCreditRelease" WHERE "creditId"=NEW."creditId";
  IF posted_amount>allowed_amount THEN RAISE EXCEPTION 'Credit released more than once' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME IN ('BillCredit','CompensationPayout') THEN
 IF NEW."creditReleaseId" IS NOT NULL THEN
  SELECT amount INTO allowed_amount FROM "BillCreditRelease" WHERE id=NEW."creditReleaseId";
  SELECT coalesce(sum(amount),0) INTO posted_amount FROM (
   SELECT amount FROM "BillCredit" WHERE "creditReleaseId"=NEW."creditReleaseId"
   UNION ALL SELECT amount FROM "CompensationPayout" WHERE "creditReleaseId"=NEW."creditReleaseId"
  ) shares;
  IF posted_amount>allowed_amount THEN RAISE EXCEPTION 'Released credit reallocated more than once' USING ERRCODE='23514'; END IF;
 END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER "CompensationPayout_cancel_total" AFTER INSERT OR UPDATE ON "CompensationPayout" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_luxury_financial_releases();
CREATE CONSTRAINT TRIGGER "CompensationPayoutCancellation_total" AFTER INSERT ON "CompensationPayoutCancellation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_luxury_financial_releases();
CREATE CONSTRAINT TRIGGER "BillCreditRelease_total" AFTER INSERT ON "BillCreditRelease" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_luxury_financial_releases();
CREATE CONSTRAINT TRIGGER "BillCredit_reallocation_total" AFTER INSERT ON "BillCredit" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_luxury_financial_releases();
