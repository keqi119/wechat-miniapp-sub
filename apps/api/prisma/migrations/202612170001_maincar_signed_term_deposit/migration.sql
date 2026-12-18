-- Keep the original constraint name and all non-pricing checks. Replace it
-- atomically, so a rejected historical row leaves the old constraint in place.
ALTER TABLE "LuxurySubscription"
 DROP CONSTRAINT "LuxurySubscription_shape_check",
 ADD CONSTRAINT "LuxurySubscription_shape_check" CHECK (
  "monthlyFeeAmount" > 0 AND "minimumPaidMonths" = 3
  AND "availableMonths" BETWEEN 3 AND 12 AND "revision" >= 0
  AND "validUntil" > "contractEffectiveAt"
  AND "status" IN ('ACTIVE','PAUSED','FULFILLED','EXPIRED','TERMINATED')
  AND jsonb_typeof("snapshot") = 'object' AND "snapshotHash" ~ '^[a-f0-9]{64}$'
  AND CASE
   WHEN "snapshot" #> '{mainCarSnapshot,termDepositAmounts}' IS NOT NULL
     OR "snapshot" #>> '{mainCarSnapshot,depositKind}' = 'FIXED'
   THEN (
    "snapshot" ->> 'schema' = 'LUXURY_SUBSCRIPTION_V1'
    AND "snapshot" #>> '{mainCarSnapshot,schema}' = 'LUXURY_MAINCAR_SEGMENTED_V1'
    AND "snapshot" #>> '{mainCarSnapshot,billingPolicy}' = 'MAINCAR_30D_PREPAID_V1'
    AND "snapshot" #>> '{mainCarSnapshot,depositKind}' = 'FIXED'
    AND "availableMonths" IN (3,6,12)
    AND "depositRequiredAmount" > 0
    AND "monthlyFeeAmount"::bigint + "depositRequiredAmount" <= 2147483647
    AND "snapshot" #> '{mainCarSnapshot,months}' = to_jsonb("availableMonths")
    AND "snapshot" #> '{mainCarSnapshot,monthlyFeeAmount}' = to_jsonb("monthlyFeeAmount")
    AND "snapshot" #> '{mainCarSnapshot,firstMonthRentFen}' = to_jsonb("monthlyFeeAmount")
    AND "snapshot" #> '{mainCarSnapshot,depositAmount}' = to_jsonb("depositRequiredAmount")
    AND jsonb_typeof("snapshot" #> '{mainCarSnapshot,termMonthlyFees}') = 'object'
    AND jsonb_typeof("snapshot" #> '{mainCarSnapshot,termDepositAmounts}') = 'object'
    AND ("snapshot" #> '{mainCarSnapshot,termMonthlyFees}') ?& ARRAY['3','6','12']
    AND ("snapshot" #> '{mainCarSnapshot,termDepositAmounts}') ?& ARRAY['3','6','12']
    AND "snapshot" #> ARRAY['mainCarSnapshot','termMonthlyFees',"availableMonths"::text] = to_jsonb("monthlyFeeAmount")
    AND "snapshot" #> ARRAY['mainCarSnapshot','termDepositAmounts',"availableMonths"::text] = to_jsonb("depositRequiredAmount")
   ) IS TRUE
   ELSE "monthlyFeeAmount"::bigint * 2 = "depositRequiredAmount"
  END
 );
