import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalHash } from '../src/customers/types';
import { productDraftData, storedProductDraft } from '../src/products/configuration';
import { currentLuxuryPricingVersionId, isCurrentPublishedLuxuryPricingVersion, mainCarPricingModel, requireCurrentLuxuryPricingVersion } from '../src/products/model-pricing';
import { versionSnapshot } from '../src/products/snapshot';
import { draftCommandInput, productDraftInput } from '../src/products/types';

const base = {
  businessKind: 'LUXURY_MAINCAR',
  configurationVersion: 3,
  name: '单车型主驾定价',
  months: 3,
  minimumTermMonths: 3,
  monthlyFeeAmount: 3000000,
  mileagePerMonthKm: 1400,
  excessMileagePriceAmount: 1500,
  energyDescription: '能源自付',
  conditions: '仅合成验收',
  vehicleIds: [],
  modelDefinitionIds: ['one-model'],
  items: [{ kind: 'BASE_SUBSCRIPTION' }],
};

test('明确定价时，正常与稀缺都能按原布尔值冻结至当前产品版本', () => {
  for (const scarceVehicle of [false, true]) {
    const input = draftCommandInput.parse({
      ...base, scarceVehicle, revision: 0, idempotencyKey: 'local-model-price',
    });
    const { revision: _revision, idempotencyKey: _idempotencyKey, ...draft } = input;
    const row = {
      ...productDraftData(draft), id: 'version', productId: 'family', version: 1, items: base.items,
    };
    const stored = storedProductDraft(row);
    assert.ok('scarceVehicle' in stored);
    assert.equal(stored.scarceVehicle, scarceVehicle);
    assert.equal(versionSnapshot(row).scarceVehicle, scarceVehicle);
  }
});

test('历史产品没有稀缺字段时，冻结快照摘要保持一致', () => {
  const draft = productDraftInput.parse(base);
  const row = { ...productDraftData(draft), id: 'version', productId: 'family', version: 1, items: base.items };
  const legacy = versionSnapshot(row);
  assert.equal('scarceVehicle' in legacy, false);
  assert.equal(canonicalHash(versionSnapshot({ ...row, scarceVehicle: null })), canonicalHash(legacy));
});


test('current pricing excludes drafts and never falls back after the most recent issued price is suspended', () => {
  const version = (id: string, sequence: number, status: string) => ({
    id, version: sequence, status, businessKind: 'LUXURY_MAINCAR',
  });
  const first = version('first', 1, 'PUBLISHED');
  const second = version('second', 2, 'PUBLISHED');
  assert.equal(currentLuxuryPricingVersionId([version('draft', 3, 'DRAFT'), first, second]), 'second');
  assert.equal(currentLuxuryPricingVersionId([first, { ...second, status: 'SUSPENDED' }]), null);
  assert.equal(currentLuxuryPricingVersionId([first, { ...second, status: 'RETIRED' }]), null);
});

test('new offers require an explicitly enabled registered price and a confirmed normal or scarce choice', async () => {
  const tx = {
    product: { findUnique: async () => ({ luxuryPricingModelId: 'one-model' }) },
    productVersion: { findFirst: async () => ({ id: 'current', status: 'PUBLISHED' }) },
  };
  const source = { ...base, id: 'current', productId: 'family', scarceVehicle: false };
  await requireCurrentLuxuryPricingVersion(tx, source);
  await assert.rejects(requireCurrentLuxuryPricingVersion(tx, { ...source, id: 'old' }),
    (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_NOT_CURRENT');
  await assert.rejects(requireCurrentLuxuryPricingVersion(tx, { ...source, scarceVehicle: null }),
    (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_SCARCITY_REQUIRED');
  const legacy = { product: { findUnique: async () => ({ luxuryPricingModelId: null }) } };
  for (const configurationVersion of [1, 3]) {
    const unregistered = { ...source, id: 'legacy', configurationVersion };
    await assert.rejects(requireCurrentLuxuryPricingVersion(legacy, unregistered),
      (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_LEGACY_SCOPE');
  }
});


test('new pricing requires a concrete model year, with an existing pricing conflict diagnosed first', async () => {
  for (const modelYear of [null, 1899, 2101, 2026.5, 2026]) {
    let duplicateFamily = true;
    const tx = {
      $queryRaw: async () => [{ id: 'one-model' }],
      modelDefinition: { findUnique: async () => ({ id: 'one-model', modelYear }) },
      product: { findUnique: async () => duplicateFamily ? { id: 'old-family' } : null },
      productVersion: { findFirst: async () => null },
    };
    const input = { ...base, scarceVehicle: false };
    await assert.rejects(mainCarPricingModel(tx, null, input),
      (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_MODEL_CONFLICT');
    duplicateFamily = false;
    if (modelYear === 2026) assert.equal(await mainCarPricingModel(tx, null, input), 'one-model');
    else await assert.rejects(mainCarPricingModel(tx, null, input),
      (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_MODEL_YEAR_REQUIRED');
  }
});


test('existing retail eligibility follows manual status even after a newer price is released', async () => {
  const current = { ...base, productId: 'family', id: 'current', status: 'PUBLISHED' };
  const registered = {
    product: { findUnique: async () => ({ luxuryPricingModelId: 'one-model' }) },
    productVersion: { findFirst: async () => ({ id: 'current', status: 'PUBLISHED' }) },
  };
  const earlier = { ...current, id: 'earlier-issued', scarceVehicle: false };
  registered.productVersion.findFirst = async (...args: any[]) => {
    const { where } = args[0];
    assert.equal(where.businessKind, 'LUXURY_MAINCAR');
    assert.equal(where.productId, current.productId);
    return { id: where.id || current.id, status: where.id === 'off' ? 'SUSPENDED' : 'PUBLISHED' };
  };
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, current), true);
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, earlier), true);
  await requireCurrentLuxuryPricingVersion(registered, earlier);
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, { ...earlier, id: 'off' }), false);
  await assert.rejects(requireCurrentLuxuryPricingVersion(registered, { ...earlier, id: 'off' }),
    (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_NOT_CURRENT');
  for (const status of ['DRAFT', 'RETIRED', 'SUSPENDED']) {
    assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, { ...earlier, status }), false);
  }
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, { ...current, status: 'SUSPENDED' }), false);
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(registered, { ...current, modelDefinitionIds: ['other-model'] }), false);
  const legacy = { product: { findUnique: async () => ({ luxuryPricingModelId: null }) } };
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(legacy, current), true);
  assert.equal(await isCurrentPublishedLuxuryPricingVersion(legacy, { ...current, status: 'DRAFT' }), false);
});
