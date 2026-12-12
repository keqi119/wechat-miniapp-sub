BEGIN;
-- Preserve historical version rows. A mixed family can resume maintenance only
-- where the issued price and all surviving public offers prove one live model.
WITH issued_prices AS (
  SELECT DISTINCT ON (v."productId")
    v.id, v."productId", v."modelDefinitionIds", v."status",
    v."monthlyFeeAmount", v."publishedBy", v."publishedAt"
  FROM "ProductVersion" v
  WHERE v."businessKind" = 'LUXURY_MAINCAR'
    AND v."status" IN ('PUBLISHED', 'SUSPENDED', 'RETIRED')
  ORDER BY v."productId", v."version" DESC
),
latest_offers AS (
  SELECT DISTINCT ON (o."offerId")
    o.id, o."offerId", o."productVersionId", o."modelDefinitionIds",
    o."yearMin", o."yearMax", o."publishedBy", o."publishedAt", o."snapshot"
  FROM "MainCarOfferVersion" o
  WHERE o."status" = 'PUBLISHED'
  ORDER BY o."offerId", o."version" DESC
),
offer_sources AS (
  SELECT o.*, v."productId"
  FROM latest_offers o
  JOIN "ProductVersion" v ON v.id = o."productVersionId"
),
candidates AS (
  SELECT p.id AS "productId", model.id AS "modelId"
  FROM "Product" p
  JOIN issued_prices price ON price."productId" = p.id
  JOIN "ModelDefinition" model ON model.id = price."modelDefinitionIds"[1]
  WHERE p."luxuryPricingModelId" IS NULL
    AND price."status" = 'PUBLISHED'
    AND cardinality(price."modelDefinitionIds") = 1
    AND price."monthlyFeeAmount" > 0
    AND price."publishedBy" IS NOT NULL AND price."publishedAt" IS NOT NULL
    AND model."modelYear" BETWEEN 1900 AND 2100
    AND EXISTS (
      SELECT 1 FROM "ProductVersion" previous
      WHERE previous."productId" = p.id
        AND previous."modelDefinitionIds" IS DISTINCT FROM price."modelDefinitionIds"
    )
    AND NOT EXISTS (
      SELECT 1 FROM "ProductVersion" unrelated
      WHERE unrelated."productId" = p.id
        AND unrelated."businessKind" IS DISTINCT FROM 'LUXURY_MAINCAR'
    )
    AND EXISTS (
      SELECT 1 FROM offer_sources current_offer WHERE current_offer."productId" = p.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM offer_sources current_offer
      WHERE current_offer."productId" = p.id
        AND NOT COALESCE(
          current_offer."productVersionId" = price.id
          AND current_offer."modelDefinitionIds" = price."modelDefinitionIds"
          AND model."modelYear" BETWEEN current_offer."yearMin" AND current_offer."yearMax"
          AND current_offer."publishedBy" IS NOT NULL AND current_offer."publishedAt" IS NOT NULL
          AND current_offer."snapshot"->>'offerId' = current_offer."offerId"
          AND current_offer."snapshot"->>'offerVersionId' = current_offer.id
          AND current_offer."snapshot"->>'productVersionId' = price.id
          AND current_offer."snapshot"->'modelDefinitionIds' = to_jsonb(price."modelDefinitionIds")
          AND current_offer."snapshot"->'monthlyFeeAmount' = to_jsonb(price."monthlyFeeAmount")
          AND current_offer."snapshot"->>'productHash' ~ '^[0-9a-f]{64}$'
          AND current_offer."snapshot"->>'snapshotHash' ~ '^[0-9a-f]{64}$',
          false
        )
    )
    AND NOT EXISTS (
      SELECT 1 FROM "Product" competing
      WHERE competing.id <> p.id
        AND (
          competing."luxuryPricingModelId" = model.id
          OR (
            competing."luxuryPricingModelId" IS NULL AND EXISTS (
              SELECT 1 FROM "ProductVersion" overlapping
              WHERE overlapping."productId" = competing.id
                AND overlapping."businessKind" = 'LUXURY_MAINCAR'
                AND overlapping."status" IN ('DRAFT', 'PUBLISHED', 'SUSPENDED')
                AND model.id = ANY(overlapping."modelDefinitionIds")
            )
          )
        )
    )
)
UPDATE "Product" p
SET "luxuryPricingModelId" = candidates."modelId"
FROM candidates
WHERE p.id = candidates."productId";
COMMIT;
