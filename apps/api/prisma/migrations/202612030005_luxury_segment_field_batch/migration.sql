BEGIN;
ALTER TABLE "FieldHandoverTask" ADD COLUMN "luxurySegmentId" TEXT;
ALTER TABLE "FieldHandoverTask" ADD CONSTRAINT "FieldHandoverTask_luxurySegmentId_orderId_fkey" FOREIGN KEY ("luxurySegmentId","orderId") REFERENCES "LuxuryServiceSegment"("id","orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "FieldHandoverTask" DROP CONSTRAINT "FieldHandoverTask_batch_scope";
ALTER TABLE "FieldHandoverTask" ADD CONSTRAINT "FieldHandoverTask_batch_scope" CHECK ((
 ("luxurySegmentId" IS NULL AND (
  (type IN ('DELIVERY','RETURN') AND "changeId" IS NULL AND "quoteId" IS NULL AND "termsVersionId" IS NULL AND "batchKey"='LEGACY:'||id)
  OR (type='DELIVERY' AND "changeId" IS NULL AND "quoteId" IS NULL AND "batchKey"='DELIVERY:'||COALESCE("termsVersionId",'INITIAL'))
  OR (type='RETURN' AND "changeId" IS NULL AND "quoteId" IS NULL AND "termsVersionId" IS NULL AND "vehicleAssignmentId" IS NOT NULL AND "batchKey"='FINAL_RETURN:'||"vehicleAssignmentId")
  OR (type IN ('SWAP_RETURN','SWAP_DELIVERY') AND "changeId" IS NOT NULL AND "quoteId" IS NOT NULL AND "termsVersionId" IS NULL AND (type<>'SWAP_RETURN' OR "vehicleAssignmentId" IS NOT NULL) AND "batchKey"='CHANGE:'||"changeId"||CASE WHEN type='SWAP_RETURN' THEN ':RETURN' ELSE ':DELIVERY' END)
 ))
 OR ("luxurySegmentId" IS NOT NULL AND type='DELIVERY' AND "changeId" IS NULL AND "quoteId" IS NULL AND "termsVersionId" IS NULL AND "vehicleAssignmentId" IS NULL AND "batchKey"='DELIVERY:SEGMENT:'||"luxurySegmentId")
) IS TRUE AND length(btrim("batchKey"))>0);
COMMIT;
