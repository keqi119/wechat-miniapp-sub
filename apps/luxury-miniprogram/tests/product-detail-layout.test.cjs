const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../src/pages', name), 'utf8');

function detail(name, entry) {
  let page;
  const routes = [];
  vm.runInNewContext(read(name + '/index.js'), {
    Page(options) { page = options; },
    require(module) {
      if (module.endsWith('/vehicle-presentation')) return require('../src/services/vehicle-presentation');
      if (module.includes('services')) return {getMainCarOffer: async () => entry, getBlindBoxPackage: async () => entry};
      return {load: async (instance, get) => instance.setData({...await get(), loading: false}), go: route => routes.push(route)};
    }
  });
  page.setData = values => Object.assign(page.data, values);
  return {page, routes};
}

test('scene visuals are resolved by definition id for each year and never display a vehicle media source', async () => {
  const models = [{id: 'm21', name: 'GT', brand: '宾利', modelYear: 2021}, {id: 'm24', name: 'GT', brand: '宾利', modelYear: 2024}];
  const entry = {id: 'v1', models, sceneModels: models, sceneModelCards: [{id: 'm24'}, {id: 'invalid'}, {id: 'm21'}], canApply: false};
  const {page, routes} = detail('maincar-detail', entry);
  page.onLoad({id: entry.id});
  await page.onShow();
  const cards = page.data.entry.sceneModelCards;
  assert.deepEqual(Array.from(cards, c => Array.from(c.presentationModels, m => m.id)), [['m24'], [], ['m21']]);
  page.apply();
  assert.equal(routes.length, 0);
  const template = read('maincar-detail/index.wxml');
  assert.match(template, /<vehicle-stage models="{{entry.models}}"/);
  assert.doesNotMatch(template, /coverImageUrl|model-cover/);
  assert.match(template, /entry.applicationReadiness.blockers/);
  assert.match(template, /entry.orderReadiness.blockers/);
});

test('random draw package uses abstract package artwork, preserves R4 gating, and labels the exact application', async () => {
  const {page, routes} = detail('blind-box-package', {id:'pkg', key:'PERFORMANCE', name:'性能超跑盲盒订阅', canApply:true, packageHash:'a'.repeat(64)});
  page.onLoad({id:'pkg'});
  await page.onShow();
  assert.equal(page.data.entry.displayName, '性能超跑随机抽卡订阅');
  page.apply();
  assert.deepEqual(routes, ['/pages/blind-box-apply/index?id=pkg']);
  const template = read('blind-box-package/index.wxml');
  assert.match(template, /package-art/);
  assert.doesNotMatch(template, /盲盒|开盒|coverImageUrl|vehicle-stage/);
  assert.match(template, /entry.hasRotationRule/);
  for (const rule of ['30 天','72 小时','60 分钟','1 积分','最低租金承诺']) assert.ok(template.includes(rule), rule);
});
