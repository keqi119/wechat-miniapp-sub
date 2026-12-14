-- Prices already quoted or signed retain their original deposit calculation.
ALTER TABLE "ProductVersion" ADD COLUMN "termDepositAmounts" JSONB;
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_maincar_term_deposits_check" CHECK (
 "termDepositAmounts" IS NULL OR (
   "termMonthlyFees" IS NOT NULL
   AND jsonb_typeof("termDepositAmounts")='object'
   AND "termDepositAmounts" ?& ARRAY['3','6','12']
   AND "termDepositAmounts" - ARRAY['3','6','12'] = '{}'::jsonb
   AND jsonb_typeof("termDepositAmounts"->'3')='number'
   AND ("termDepositAmounts"->>'3') ~ '^[1-9][0-9]*$'
   AND ("termDepositAmounts"->>'3')::numeric+("termMonthlyFees"->>'3')::numeric<=2147483647
   AND jsonb_typeof("termDepositAmounts"->'6')='number'
   AND ("termDepositAmounts"->>'6') ~ '^[1-9][0-9]*$'
   AND ("termDepositAmounts"->>'6')::numeric+("termMonthlyFees"->>'6')::numeric<=2147483647
   AND jsonb_typeof("termDepositAmounts"->'12')='number'
   AND ("termDepositAmounts"->>'12') ~ '^[1-9][0-9]*$'
   AND ("termDepositAmounts"->>'12')::numeric+("termMonthlyFees"->>'12')::numeric<=2147483647
 ));
