-- Existing subscriptions stay on the schedule in their signed snapshots.
ALTER TABLE "LuxuryServiceSegment"
  ADD COLUMN "pauseApprovedAt" TIMESTAMP(3),
  ADD COLUMN "pauseApprovedBy" TEXT,
  ADD CONSTRAINT "LuxuryServiceSegment_pause_approval_check" CHECK (
    ("pauseApprovedAt" IS NULL AND "pauseApprovedBy" IS NULL)
    OR (
      "pauseApprovedAt" IS NOT NULL AND "pauseApprovedBy" IS NOT NULL AND length(trim("pauseApprovedBy")) > 0
      AND "returnRequestedAt" IS NOT NULL AND "requestedReturnDate" IS NOT NULL
      AND "actualDeliveryAt" IS NOT NULL AND "returnRequestedAt" >= "actualDeliveryAt"
      AND "pauseApprovedAt" >= "returnRequestedAt"
      AND "status" IN ('ACTIVE','RETURNED')
      AND ("snapshot"->>'billingPolicy') IS NOT DISTINCT FROM 'MAINCAR_30D_PREPAID_V1'
    )
  );
