import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Db } from '../src/common/db';

test('live lineage registers only one evidenced active model and leaves historical source rows intact', {
  skip: process.env.NODE_ENV !== 'test',
}, async () => {
  const db = new Db();
  try {
    const migration = await readFile(new URL(
      '../prisma/migrations/202612060004_luxury_pricing_live_lineage/migration.sql', import.meta.url
    ), 'utf8');
    const statement = migration.replace(/^BEGIN;\s*/u, '').replace(/;\s*COMMIT;\s*$/u, '');
    await db.$transaction(async tx => {
      await tx.$executeRaw`CREATE TEMP TABLE "Product" (
        id text PRIMARY KEY, "luxuryPricingModelId" text UNIQUE
      ) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "ProductVersion" (
        id text PRIMARY KEY, "productId" text, "version" integer, "businessKind" text,
        "modelDefinitionIds" text[], "status" text, "monthlyFeeAmount" integer,
        "publishedBy" text, "publishedAt" timestamp
      ) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "ModelDefinition" (
        id text PRIMARY KEY, "modelYear" integer
      ) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "MainCarOfferVersion" (
        id text PRIMARY KEY, "offerId" text, "version" integer, "status" text, "productVersionId" text,
        "modelDefinitionIds" text[], "yearMin" integer, "yearMax" integer,
        "publishedBy" text, "publishedAt" timestamp, "snapshot" jsonb
      ) ON COMMIT DROP`;

      const fixture = async (family: string, scenarios: string[] = []) => {
        const previousModel = family + '-old-model', model = family + '-new-model';
        const oldPrice = family + '-old-price', price = family + '-new-price';
        const oldOffer = family + '-old-offer', latestOffer = family + '-new-offer';
        const offerGroup = family + '-group';
        const fee = 5500000;
        const snapshot = (offerId: string, offerVersionId: string, productVersionId: string, modelId: string) => JSON.stringify({
          offerId, offerVersionId, productVersionId, modelDefinitionIds: [modelId], monthlyFeeAmount: fee,
          productHash: 'a'.repeat(64), snapshotHash: 'b'.repeat(64),
        });
        await tx.$executeRaw`INSERT INTO "Product" VALUES (${family}, NULL)`;
        await tx.$executeRaw`INSERT INTO "ModelDefinition" VALUES (${previousModel}, 2026), (${model}, 2018)`;
        await tx.$executeRaw`INSERT INTO "ProductVersion" VALUES
          (${oldPrice}, ${family}, 1, 'LUXURY_MAINCAR', ARRAY[${previousModel}], 'PUBLISHED', ${fee}, 'operator', NOW()),
          (${family+'-draft'}, ${family}, 2, 'LUXURY_MAINCAR', ARRAY[${previousModel}], 'DRAFT', ${fee}, NULL, NULL),
          (${price}, ${family}, 3, 'LUXURY_MAINCAR', ARRAY[${model}], 'PUBLISHED', ${fee}, 'operator', NOW())`;
        const oldGroup = scenarios.includes('divergent-live-offer') ? family + '-different-group' : offerGroup;
        const currentEvidence = snapshot(offerGroup, latestOffer, price, model);
        await tx.$executeRaw`INSERT INTO "MainCarOfferVersion" VALUES
          (${oldOffer}, ${oldGroup}, 1, 'PUBLISHED', ${oldPrice}, ARRAY[${previousModel}], 2026, 2026, 'operator', NOW(),
           ${snapshot(oldGroup, oldOffer, oldPrice, previousModel)}::jsonb),
          (${latestOffer}, ${offerGroup}, 2, 'PUBLISHED', ${price}, ARRAY[${model}], 2018, 2018, 'operator', NOW(), ${currentEvidence}::jsonb),
          (${family+'-voided-offer'}, ${offerGroup}, 3, 'VOIDED', ${oldPrice}, ARRAY[${previousModel}], 2026, 2026, NULL, NULL, NULL)`;
        if (scenarios.includes('invalid-snapshot')) await tx.$executeRaw`UPDATE "MainCarOfferVersion"
          SET "snapshot" = "snapshot" - 'productHash' WHERE id=${latestOffer}`;
        if (scenarios.includes('later-retired-price')) await tx.$executeRaw`INSERT INTO "ProductVersion" VALUES
          (${family+'-retired-price'}, ${family}, 4, 'LUXURY_MAINCAR', ARRAY[${model}], 'RETIRED', ${fee}, 'operator', NOW())`;
        if (scenarios.includes('unregistered-competitor')) {
          await tx.$executeRaw`INSERT INTO "Product" VALUES (${family+'-competitor'}, NULL)`;
          await tx.$executeRaw`INSERT INTO "ProductVersion" VALUES
            (${family+'-competitor-price'}, ${family+'-competitor'}, 1, 'LUXURY_MAINCAR', ARRAY[${model}], 'DRAFT', ${fee}, NULL, NULL)`;
        }
        if (scenarios.includes('registered-other-historical-price')) {
          await tx.$executeRaw`INSERT INTO "Product" VALUES (${family+'-different-registration'}, ${family+'-different-model'})`;
          await tx.$executeRaw`INSERT INTO "ProductVersion" VALUES
            (${family+'-different-registration-price'}, ${family+'-different-registration'}, 1, 'LUXURY_MAINCAR', ARRAY[${model}], 'PUBLISHED', ${fee}, 'operator', NOW())`;
        }
      };

      await fixture('current', ['registered-other-historical-price']);
      await fixture('two-live-offers', ['divergent-live-offer']);
      await fixture('no-evidence', ['invalid-snapshot']);
      await fixture('competing', ['unregistered-competitor']);
      await fixture('no-fallback', ['later-retired-price']);
      const before = await tx.$queryRaw`SELECT
        (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM "ProductVersion" v) AS prices,
        (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM "MainCarOfferVersion" o) AS offers`;
      assert.equal(await tx.$executeRawUnsafe(statement), 1);
      const after = await tx.$queryRaw`SELECT
        (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM "ProductVersion" v) AS prices,
        (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM "MainCarOfferVersion" o) AS offers`;
      assert.deepEqual(after, before);
      const updated = await tx.$queryRaw<{ id: string; luxuryPricingModelId: string }[]>`
        SELECT id, "luxuryPricingModelId" FROM "Product"
        WHERE "luxuryPricingModelId" IS NOT NULL ORDER BY id`;
      assert.deepEqual(updated, [
        { id: 'current', luxuryPricingModelId: 'current-new-model' },
        { id: 'current-different-registration', luxuryPricingModelId: 'current-different-model' },
      ]);
      assert.equal(await tx.$executeRawUnsafe(statement), 0, 'Replay does not change an already registered family');
    }, { timeout: 15000 });
  } finally {
    await db.$disconnect();
  }
});
