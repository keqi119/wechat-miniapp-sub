import assert from 'node:assert/strict';
import test from 'node:test';
import { offerPriceIsCurrent } from '../src/luxury-maincar/offers';
import { requireCurrentLuxuryPricingVersion } from '../src/products/model-pricing';
import { command, JourneyHarness } from './seven-module-journey-fixtures';

function pricing(modelDefinitionId: string, name: string, scarceVehicle: boolean) {
  return {
    businessKind: 'LUXURY_MAINCAR', configurationVersion: 3, name, months: 3, minimumTermMonths: 3,
    monthlyFeeAmount: 3050000, mileagePerMonthKm: 1600, excessMileagePriceAmount: 1500,
    energyDescription: '能源自付', conditions: '只用于本地合成验收', vehicleIds: [], modelDefinitionIds: [modelDefinitionId],
    scarceVehicle, items: [{ kind: 'BASE_SUBSCRIPTION' }],
  };
}

test('同一车型的并发建价仅注册一个家族，价格版本可追加且不覆盖历史', {
  skip: process.env.NODE_ENV !== 'test',
}, async () => {
  const h = new JourneyHarness();
  try {
    await h.start();
    const model = await h.db.modelDefinition.create({
      data: { brand: '合成', name: '单一车型-'+h.prefix, modelYear: 2026 },
    });
    const other = await h.db.modelDefinition.create({
      data: { brand: '合成', name: '其他车型-'+h.prefix, modelYear: 2026 },
    });
    const base = pricing(model.id, '主驾定价-'+h.prefix, false);
    const unknownYear = await h.db.modelDefinition.create({
      data: { brand: '合成', name: '未登记年款-'+h.prefix },
    });
    await h.reject('/admin/products', { ...base, modelDefinitionIds: [unknownYear.id], ...command() },
      h.maker, 'LUXURY_PRICING_MODEL_YEAR_REQUIRED');
    const { scarceVehicle: _, ...withoutScarcity } = base;
    await h.reject('/admin/products', { ...withoutScarcity, ...command() }, h.maker, 'LUXURY_PRICING_SCARCITY_REQUIRED');
    await h.reject('/admin/products', { ...base, modelDefinitionIds: [model.id, other.id], ...command() }, h.maker, 'LUXURY_PRICING_MODEL_REQUIRED');

    const concurrent = await Promise.all([
      h.raw('/admin/products', { ...base, ...command() }, h.maker),
      h.raw('/admin/products', { ...base, ...command() }, h.reviewer),
    ]);
    const created = concurrent.filter(row => row.status >= 200 && row.status < 300);
    assert.equal(created.length, 1, JSON.stringify(concurrent));
    assert.equal(concurrent.find(row => row.status === 409)?.data.error.code, 'LUXURY_PRICING_MODEL_CONFLICT');
    const first = created[0].data;
    assert.equal(first.scarceVehicle, false);
    assert.equal(await h.db.product.count({ where: { luxuryPricingModelId: model.id } }), 1);
    const path = '/admin/products/'+first.productId;
    const initial = await h.get(path);
    assert.equal(initial.luxuryPricingModelId, model.id);
    assert.equal(initial.currentPricingVersionId, null);
    await h.reject(path+'/versions', { ...base, modelDefinitionIds: [other.id], ...command(initial.revision) },
      h.maker, 'LUXURY_PRICING_MODEL_IMMUTABLE');
    await h.reject(path+'/versions/'+first.id, { ...base, modelDefinitionIds: [other.id], ...command(first.revision) },
      h.maker, 'LUXURY_PRICING_MODEL_IMMUTABLE', 'PATCH');

    const firstPublished = await h.post(path+'/publish', { ...command(first.revision), versionId: first.id });
    assert.equal((await h.get(path)).currentPricingVersionId, first.id, 'Model pricing can publish before vehicle stocking');
    const family = await h.get(path);
    const earlier = await h.db.modelDefinition.create({data:{brand:model.brand,name:model.name,modelYear:2024}});
    const second = await h.post(path+'/versions', {
      ...base, modelDefinitionIds:[model.id,earlier.id],monthlyFeeAmount: 4200000, scarceVehicle: true, ...command(family.revision),
    });
    await h.reject('/admin/products',{...base,modelDefinitionIds:[earlier.id],...command()},h.maker,'LUXURY_PRICING_MODEL_CONFLICT');
    assert.equal(second.version, 2);
    assert.equal((await h.get(path)).currentPricingVersionId, first.id);
    const secondPublished = await h.post(path+'/publish', { ...command(second.revision), versionId: second.id });
    const current = await h.get(path);
    assert.equal(current.currentPricingVersionId, second.id);
    assert.equal(current.versions[0].scarceVehicle, true);
    const listing = await h.get('/admin/products?businessKind=LUXURY_MAINCAR&modelDefinitionId='+model.id);
    assert.equal(listing.total, 1);
    assert.equal(listing.items[0].currentPricingVersionId, second.id);
    const historic = await h.db.productVersion.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(historic.status, firstPublished.status);
    assert.equal(historic.scarceVehicle, false);
    assert.equal(historic.monthlyFeeAmount, 3050000);
    const enabled = (id: string) => offerPriceIsCurrent(h.db, {productVersionId:id});
    assert.equal(await enabled(first.id), true, 'Publishing a new price must not invalidate the existing offer');
    await requireCurrentLuxuryPricingVersion(h.db, historic);
    assert.equal(await enabled(second.id), true);
    const manual = { ...command(firstPublished.revision), reason:'只暂停原版' };
    const stop = path+'/versions/'+first.id+'/suspend';
    const suspended = await h.post(stop, manual);
    assert.equal((await h.post(stop, manual)).revision, suspended.revision, 'A repeated command has one effect');
    assert.equal(await enabled(first.id), false);
    assert.equal(await enabled(second.id), true);
    await assert.rejects(requireCurrentLuxuryPricingVersion(h.db, historic),
      (error: any) => error.getResponse()?.error?.code === 'LUXURY_PRICING_NOT_CURRENT');
    const restore = path+'/versions/'+first.id+'/resume';
    await h.reject(restore, { ...command(firstPublished.revision), reason:'过期操作' }, h.maker, 'REVISION_CONFLICT');
    await h.post(restore, { ...command(suspended.revision), reason:'恢复原版' });
    assert.equal(await enabled(first.id), true);
    assert.equal((await h.get(path)).currentPricingVersionId, second.id, 'Restoring an older price does not choose it for display');
    await h.post(path+'/versions/'+second.id+'/suspend', { ...command(secondPublished.revision), reason: '合成验收暂停' });
    assert.equal(await enabled(first.id), true);
    assert.equal(await enabled(second.id), false);
    assert.equal((await h.get(path)).currentPricingVersionId, null, 'The latest inactive price cannot fall back to an older version');
  } finally {
    await h.close();
  }
});

test('旧的重叠车型定价仍可查看但保守阻止重复新登记，不改旧记录', {
  skip: process.env.NODE_ENV !== 'test',
}, async () => {
  const h = new JourneyHarness();
  try {
    await h.start();
    const one = await h.db.modelDefinition.create({ data: { brand: '旧合成', name: '旧甲-'+h.prefix } });
    const two = await h.db.modelDefinition.create({ data: { brand: '旧合成', name: '旧乙-'+h.prefix } });
    const base = pricing(one.id, '旧价-'+h.prefix, true);
    const { items: _items, scarceVehicle: _scarceVehicle, ...version } = base;
    const legacyFamily = await h.db.product.create({
      data: {
        name: base.name, createdBy: h.maker.id,
        versions: {
          create: { ...version, version: 1, modelDefinitionIds: [one.id, two.id], status: 'PUBLISHED', createdBy: h.maker.id,
            items: { create: { kind: 'BASE_SUBSCRIPTION', position: 0 } } },
        },
      },
      include: { versions: true },
    });
    const detail = await h.get('/admin/products/'+legacyFamily.id);
    assert.equal(detail.luxuryPricingModelId, null);
    assert.equal(detail.versions[0].scarceVehicle, null);
    await h.reject('/admin/products', { ...base, ...command() }, h.maker, 'LUXURY_PRICING_MODEL_CONFLICT');
    await h.reject('/admin/products/'+legacyFamily.id+'/versions', { ...base, ...command() }, h.maker, 'LUXURY_PRICING_LEGACY_SCOPE');
    assert.deepEqual(await h.db.productVersion.findUniqueOrThrow({ where: { id: legacyFamily.versions[0].id } }), legacyFamily.versions[0]);

    // A safely registered live family can retain another model in its history.
    // That old model remains available to its own explicitly registered new price.
    await h.db.modelDefinition.update({ where: { id: one.id }, data: { modelYear: 2026 } });
    await h.db.product.update({ where: { id: legacyFamily.id }, data: { luxuryPricingModelId: two.id } });
    const separatePrice = await h.post('/admin/products', { ...base, ...command() });
    assert.notEqual(separatePrice.productId, legacyFamily.id);
    assert.equal((await h.get('/admin/products/'+separatePrice.productId)).luxuryPricingModelId, one.id);
    assert.deepEqual(await h.db.productVersion.findUniqueOrThrow({ where: { id: legacyFamily.versions[0].id } }), legacyFamily.versions[0]);
  } finally {
    await h.close();
  }
});
