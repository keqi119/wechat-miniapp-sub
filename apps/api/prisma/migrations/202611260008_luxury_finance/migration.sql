-- AlterTable
ALTER TABLE "Bill" ADD COLUMN     "scenarioId" TEXT,
ADD COLUMN     "scenarioQuoteId" TEXT;

-- CreateTable
CREATE TABLE "LuxurySettlementLine" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "chargeBillId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySettlementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillAdjustment" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillCredit" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompensationPayout" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RESERVED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "recordedBy" TEXT,
    "recordedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "evidenceFileId" TEXT,
    "receiptKey" TEXT,
    "receiptJson" JSONB,
    "recipientJson" JSONB,
    "recipientHash" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompensationPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlementLine_chargeBillId_key" ON "LuxurySettlementLine"("chargeBillId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlementLine_settlementId_lineKey_key" ON "LuxurySettlementLine"("settlementId", "lineKey");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlementLine_id_orderId_customerId_key" ON "LuxurySettlementLine"("id", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySettlementLine_chargeBillId_orderId_customerId_key" ON "LuxurySettlementLine"("chargeBillId", "orderId", "customerId");

-- CreateIndex
CREATE INDEX "BillAdjustment_billId_idx" ON "BillAdjustment"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "BillAdjustment_lineId_billId_key" ON "BillAdjustment"("lineId", "billId");

-- CreateIndex
CREATE INDEX "BillCredit_billId_idx" ON "BillCredit"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "BillCredit_lineId_billId_key" ON "BillCredit"("lineId", "billId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_lineId_key" ON "CompensationPayout"("lineId");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_receiptKey_key" ON "CompensationPayout"("receiptKey");

-- CreateIndex
CREATE INDEX "CompensationPayout_orderId_status_idx" ON "CompensationPayout"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CompensationPayout_lineId_orderId_customerId_key" ON "CompensationPayout"("lineId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Bill_scenarioQuoteId_key" ON "Bill"("scenarioQuoteId");

-- AddForeignKey
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_scenarioId_orderId_customerId_fkey" FOREIGN KEY ("scenarioId", "orderId", "customerId") REFERENCES "LuxuryScenarioBooking"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_scenarioQuoteId_fkey" FOREIGN KEY ("scenarioQuoteId") REFERENCES "DelayQuote"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySettlementLine" ADD CONSTRAINT "LuxurySettlementLine_settlementId_orderId_customerId_fkey" FOREIGN KEY ("settlementId", "orderId", "customerId") REFERENCES "LuxurySettlement"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LuxurySettlementLine" ADD CONSTRAINT "LuxurySettlementLine_chargeBillId_orderId_customerId_fkey" FOREIGN KEY ("chargeBillId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillAdjustment" ADD CONSTRAINT "BillAdjustment_lineId_orderId_customerId_fkey" FOREIGN KEY ("lineId", "orderId", "customerId") REFERENCES "LuxurySettlementLine"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillAdjustment" ADD CONSTRAINT "BillAdjustment_billId_orderId_customerId_fkey" FOREIGN KEY ("billId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillCredit" ADD CONSTRAINT "BillCredit_lineId_orderId_customerId_fkey" FOREIGN KEY ("lineId", "orderId", "customerId") REFERENCES "LuxurySettlementLine"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BillCredit" ADD CONSTRAINT "BillCredit_billId_orderId_customerId_fkey" FOREIGN KEY ("billId", "orderId", "customerId") REFERENCES "Bill"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CompensationPayout" ADD CONSTRAINT "CompensationPayout_lineId_orderId_customerId_fkey" FOREIGN KEY ("lineId", "orderId", "customerId") REFERENCES "LuxurySettlementLine"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Bill" ADD CONSTRAINT "Bill_luxury_scene_source_check" CHECK (
 ("type"='LUXURY_SCENE' AND "scenarioId" IS NOT NULL AND "scenarioQuoteId" IS NOT NULL AND "amount">0)
 OR ("type"<>'LUXURY_SCENE' AND "scenarioId" IS NULL AND "scenarioQuoteId" IS NULL)
);
ALTER TABLE "LuxurySettlementLine" ADD CONSTRAINT "LuxurySettlementLine_amount_kind_check" CHECK (
 "amount">=0 AND "kind" IN ('LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT','TEMPORARY_COMPENSATION','TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_COMPENSATION','NO_VEHICLE_SERVICE_REMISSION','UNPERFORMED_SERVICE_REDUCTION')
 AND ("chargeBillId" IS NULL OR "kind" IN ('LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT'))
);
ALTER TABLE "BillAdjustment" ADD CONSTRAINT "BillAdjustment_positive_amount" CHECK ("amount">0);
ALTER TABLE "BillCredit" ADD CONSTRAINT "BillCredit_positive_amount" CHECK ("amount">0);
ALTER TABLE "CompensationPayout" ADD CONSTRAINT "CompensationPayout_state_check" CHECK (
 "amount">0 AND "revision">=0 AND "status" IN ('RESERVED','RECORDED','CONFIRMED','FAILED','UNKNOWN')
 AND ("status" NOT IN ('RECORDED','CONFIRMED') OR ("createdBy" IS NOT NULL AND "recordedBy" IS NOT NULL AND "recordedAt" IS NOT NULL AND "evidenceFileId" IS NOT NULL AND "receiptKey" IS NOT NULL AND "receiptJson" IS NOT NULL AND "recipientJson" IS NOT NULL AND "recipientHash" IS NOT NULL))
 AND ("status"<>'CONFIRMED' OR ("reviewedBy" IS NOT NULL AND "paidAt" IS NOT NULL AND "reviewedBy"<>"recordedBy"))
);
CREATE FUNCTION guard_luxury_scene_bill_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD."scenarioId" IS NOT NULL AND (OLD."scenarioId",OLD."scenarioQuoteId",OLD."orderId",OLD."customerId",OLD."type",OLD."amount") IS DISTINCT FROM (NEW."scenarioId",NEW."scenarioQuoteId",NEW."orderId",NEW."customerId",NEW."type",NEW."amount") THEN
  RAISE EXCEPTION 'Luxury scene bill source is immutable; supersede untouched drafts' USING ERRCODE='23514';
 END IF;
 IF NEW."scenarioId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "DelayQuote" q JOIN "OrderChange" c ON c.id=q."changeId"
  WHERE q.id=NEW."scenarioQuoteId" AND c."scenarioId"=NEW."scenarioId" AND c."orderId"=NEW."orderId" AND c."customerId"=NEW."customerId" AND c.kind='LUXURY_SCENE' AND c.leg='OUTBOUND' AND (q.snapshot->'price'->>'totalFen')::integer=NEW.amount
 ) THEN RAISE EXCEPTION 'Luxury scene bill quote scope or amount mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "Bill_luxury_scene_source_guard" BEFORE INSERT OR UPDATE ON "Bill" FOR EACH ROW EXECUTE FUNCTION guard_luxury_scene_bill_source();
CREATE FUNCTION guard_luxury_money_line_kind() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_kind text; source_amount integer;
BEGIN
 SELECT kind,amount INTO source_kind,source_amount FROM "LuxurySettlementLine" WHERE id=NEW."lineId";
 IF source_kind IS NULL OR NEW.amount>source_amount OR
  (TG_TABLE_NAME='BillAdjustment' AND source_kind NOT IN ('TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_SERVICE_REMISSION','UNPERFORMED_SERVICE_REDUCTION')) OR
  (TG_TABLE_NAME IN ('BillCredit','CompensationPayout') AND source_kind NOT IN ('TEMPORARY_COMPENSATION','NO_VEHICLE_COMPENSATION')) THEN
  RAISE EXCEPTION 'Luxury money action does not match approved line kind or amount' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "BillAdjustment_line_kind_guard" BEFORE INSERT OR UPDATE ON "BillAdjustment" FOR EACH ROW EXECUTE FUNCTION guard_luxury_money_line_kind();
CREATE TRIGGER "BillCredit_line_kind_guard" BEFORE INSERT OR UPDATE ON "BillCredit" FOR EACH ROW EXECUTE FUNCTION guard_luxury_money_line_kind();
CREATE TRIGGER "CompensationPayout_line_kind_guard" BEFORE INSERT OR UPDATE ON "CompensationPayout" FOR EACH ROW EXECUTE FUNCTION guard_luxury_money_line_kind();
