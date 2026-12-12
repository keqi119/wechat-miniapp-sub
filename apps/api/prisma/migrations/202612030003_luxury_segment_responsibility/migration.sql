BEGIN;
-- CreateTable
CREATE TABLE "LuxurySegmentResponsibilitySettlement" (
    "id" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "source" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "customerConfirmedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "recipientJson" JSONB,
    "recipientHash" TEXT,
    "payoutStatus" TEXT,
    "payoutReceiptKey" TEXT,
    "payoutReceiptJson" JSONB,
    "payoutRecordedBy" TEXT,
    "payoutReviewedBy" TEXT,
    "payoutPaidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LuxurySegmentResponsibilitySettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentResponsibilitySettlement_segmentId_key" ON "LuxurySegmentResponsibilitySettlement"("segmentId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentResponsibilitySettlement_payoutReceiptKey_key" ON "LuxurySegmentResponsibilitySettlement"("payoutReceiptKey");

-- CreateIndex
CREATE INDEX "LuxurySegmentResponsibilitySettlement_orderId_status_idx" ON "LuxurySegmentResponsibilitySettlement"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentResponsibilitySettlement_segmentId_orderId_cus_key" ON "LuxurySegmentResponsibilitySettlement"("segmentId", "orderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "LuxurySegmentResponsibilitySettlement_id_orderId_customerId_key" ON "LuxurySegmentResponsibilitySettlement"("id", "orderId", "customerId");

-- AddForeignKey
ALTER TABLE "LuxurySegmentResponsibilitySettlement" ADD CONSTRAINT "LuxurySegmentResponsibilitySettlement_segmentId_orderId_cu_fkey" FOREIGN KEY ("segmentId", "orderId", "customerId") REFERENCES "LuxuryServiceSegment"("id", "orderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "LuxurySegmentResponsibilitySettlement" ADD CONSTRAINT "LuxurySegmentResponsibilitySettlement_state_check" CHECK (
 "revision">=0 AND "status" IN ('PROPOSED','REVIEWED','EXECUTED') AND jsonb_typeof("source")='object' AND "sourceHash" ~ '^[a-f0-9]{64}$'
 AND ("status"='PROPOSED' OR ("reviewedBy" IS NOT NULL AND "reviewedBy"<>"createdBy" AND "reviewedAt" IS NOT NULL))
 AND ("status"<>'EXECUTED' OR ("customerConfirmedAt" IS NOT NULL AND "executedAt" IS NOT NULL))
 AND ("payoutStatus" IS NULL OR "payoutStatus" IN ('RESERVED','RECORDED','CONFIRMED'))
 AND ("payoutStatus" IS NULL OR "status"='EXECUTED')
 AND ("payoutStatus" NOT IN ('RECORDED','CONFIRMED') OR ("payoutReceiptKey" IS NOT NULL AND "payoutReceiptJson" IS NOT NULL AND "payoutRecordedBy" IS NOT NULL))
 AND ("payoutStatus"<>'CONFIRMED' OR ("payoutReviewedBy" IS NOT NULL AND "payoutReviewedBy"<>"payoutRecordedBy" AND "payoutPaidAt" IS NOT NULL))
);
CREATE FUNCTION luxury_segment_responsibility_bank_claim() RETURNS trigger AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD."payoutStatus"='CONFIRMED' AND OLD IS DISTINCT FROM NEW THEN
  RAISE EXCEPTION 'confirmed payout is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW."payoutReceiptKey" IS NOT NULL THEN
  PERFORM luxury_claim_bank_receipt('PAYOUT',NEW.id,NEW."payoutReceiptKey",ARRAY[NEW."payoutReceiptJson"->>'fileHash']);
 END IF;
 RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER luxury_segment_responsibility_bank_claim BEFORE INSERT OR UPDATE ON "LuxurySegmentResponsibilitySettlement" FOR EACH ROW EXECUTE FUNCTION luxury_segment_responsibility_bank_claim();
CREATE TRIGGER luxury_segment_responsibility_no_delete BEFORE DELETE ON "LuxurySegmentResponsibilitySettlement" FOR EACH ROW WHEN(OLD."status"='EXECUTED') EXECUTE FUNCTION luxury_immutable_bank_evidence();

COMMIT;
