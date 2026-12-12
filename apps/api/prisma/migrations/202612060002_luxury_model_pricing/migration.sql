BEGIN;
ALTER TABLE "Product" ADD COLUMN "luxuryPricingModelId" TEXT;
ALTER TABLE "ProductVersion" ADD COLUMN "scarceVehicle" BOOLEAN;
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_scarceVehicle_check"
  CHECK ("scarceVehicle" IS NULL OR "businessKind" IS NOT DISTINCT FROM 'LUXURY_MAINCAR');

CREATE UNIQUE INDEX "Product_luxuryPricingModelId_key" ON "Product"("luxuryPricingModelId");
ALTER TABLE "Product" ADD CONSTRAINT "Product_luxuryPricingModelId_fkey"
  FOREIGN KEY ("luxuryPricingModelId") REFERENCES "ModelDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Register a surviving family only when all its versions identify the same
-- single model and no other live main-car family claims that model.
WITH candidates AS (
  SELECT v."productId", min(v."modelDefinitionIds"[1]) AS "modelId"
  FROM "ProductVersion" v
  GROUP BY v."productId"
  HAVING bool_and(v."businessKind" IS NOT DISTINCT FROM 'LUXURY_MAINCAR')
     AND bool_and(cardinality(v."modelDefinitionIds") = 1)
     AND count(DISTINCT v."modelDefinitionIds"[1]) = 1
     AND bool_or(v."status" IN ('DRAFT', 'PUBLISHED', 'SUSPENDED'))
)
UPDATE "Product" p
SET "luxuryPricingModelId" = candidate."modelId"
FROM candidates candidate JOIN "ModelDefinition" m ON m.id = candidate."modelId"
WHERE p.id = candidate."productId"
  AND NOT EXISTS (
    SELECT 1
    FROM "ProductVersion" other
    WHERE other."productId" <> p.id
      AND other."businessKind" = 'LUXURY_MAINCAR'
      AND other."status" IN ('DRAFT', 'PUBLISHED', 'SUSPENDED')
      AND candidate."modelId" = ANY(other."modelDefinitionIds")
  );
COMMIT;
