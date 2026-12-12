-- Existing products keep their signed pricing. Never fill missing prices with inferred discounts.
ALTER TABLE "ProductVersion" ADD COLUMN "termMonthlyFees" JSONB;
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_maincar_term_fees_check" CHECK (
 "termMonthlyFees" IS NULL OR (
   "businessKind" IS NOT DISTINCT FROM 'LUXURY_MAINCAR' AND "configurationVersion"=3 AND "months"=3
   AND jsonb_typeof("termMonthlyFees")='object'
   AND "termMonthlyFees" ?& ARRAY['3','6','12']
   AND "termMonthlyFees" - ARRAY['3','6','12'] = '{}'::jsonb
   AND jsonb_typeof("termMonthlyFees"->'3')='number'
   AND jsonb_typeof("termMonthlyFees"->'6')='number'
   AND jsonb_typeof("termMonthlyFees"->'12')='number'
   AND ("termMonthlyFees"->>'3')::numeric="monthlyFeeAmount"
   AND "monthlyFeeAmount"<=715827882
   AND ("termMonthlyFees"->>'6') ~ '^[1-9][0-9]*$'
   AND ("termMonthlyFees"->>'12') ~ '^[1-9][0-9]*$'
   AND "monthlyFeeAmount">("termMonthlyFees"->>'6')::numeric
   AND ("termMonthlyFees"->>'6')::numeric>("termMonthlyFees"->>'12')::numeric
 ));
