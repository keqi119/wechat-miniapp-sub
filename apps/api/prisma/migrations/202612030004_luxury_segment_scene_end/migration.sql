BEGIN;
ALTER TABLE "LuxuryScenarioBooking" DROP CONSTRAINT "LuxuryScenarioBooking_source_check";
ALTER TABLE "LuxuryScenarioBooking" ADD CONSTRAINT "LuxuryScenarioBooking_source_check" CHECK (
 (("reason"='CUSTOMER_SCENE' AND "workOrderId" IS NULL) OR ("reason"='PROVIDER_REPLACEMENT' AND "workOrderId" IS NOT NULL))
 AND "revision">=0 AND "endAt">"startAt" AND "endAt"<="serviceEndAt"
 AND (
  ("returnDisposition"='RESTORE_MAINCAR' AND "endAt"<"serviceEndAt")
  OR ("returnDisposition"='END_SUBSCRIPTION' AND "endAt"="serviceEndAt" AND COALESCE("mainCarSnapshotJson"->>'schema'='LUXURY_MAINCAR_V1',false))
  OR ("returnDisposition"='END_SEGMENT' AND "endAt"="serviceEndAt" AND COALESCE("mainCarSnapshotJson"->>'schema'='LUXURY_MAINCAR_SEGMENTED_V1',false))
 )
 AND (("confirmedOutboundQuoteId" IS NULL AND "confirmedOutboundQuoteHash" IS NULL) OR ("confirmedOutboundQuoteId" IS NOT NULL AND "confirmedOutboundQuoteHash" IS NOT NULL))
);
COMMIT;
