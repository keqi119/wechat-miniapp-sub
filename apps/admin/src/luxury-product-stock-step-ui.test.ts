import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium, expect, type Browser} from '@playwright/test';
import {publicationReadyFixture} from './vehicle-publication.test-support.ts';

let browser: Browser;
let assets: {fileName: string; code?: string; source?: string; isEntry?: boolean}[];
const origin = 'http://luxury-stock.test';

before(async () => {
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {api} from '/src/core';
    import {ProductStockStep} from '/src/luxury/product-stock-step';
    api.setSession({user:{id:'operator',username:'operator',role:'OPERATIONS',permissions:['*']},csrfToken:'fixture'});
    const source = {id:'price-2',productId:'price',version:2,name:'示例定价',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',modelDefinitionIds:['lux-model'],vehicleIds:['car']};
    createRoot(document.getElementById('root')).render(<ProductStockStep source={source} refreshVersion={0} vehicleIds={['car']}/>);
  `;
  const result = await build({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    logLevel: 'silent',
    define: {'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api')},
    plugins: [{name:'stock-fixture', resolveId: id => id === 'virtual:stock.tsx' ? id : undefined, load: id => id === 'virtual:stock.tsx' ? entry : undefined}],
    build: {write: false, rolldownOptions: {input: 'virtual:stock.tsx'}},
  });
  assets = ((Array.isArray(result) ? result[0] : result) as {output: typeof assets}).output;
  browser = await chromium.launch({headless: true}).catch((error: Error) => {
    if (!error.message.includes("Executable doesn't exist")) throw error;
    return chromium.launch({channel: 'chrome', headless: true});
  });
});

after(async () => { await browser?.close(); });

test('车源步骤按定价范围列车，点开后才核验，其他定价的已发布卡槽不能替代本版', async () => {
  const page = await browser.newPage();
  const details: string[] = [];
  try {
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      assert.equal(url.origin, origin);
      assert.equal(request.method(), 'GET');
      const path = url.pathname;
      if (path === '/') return route.fulfill({contentType:'text/html', body:'<div id="root"></div><script type="module" src="/'+assets.find(asset=>asset.isEntry)!.fileName+'"></script>'});
      const asset = assets.find(target => '/'+target.fileName === path);
      if (asset) return route.fulfill({contentType:asset.code?'text/javascript':'text/css', body:asset.code||asset.source||''});
      const car = {id:'car',title:'本商品实车',modelDefinitionId:'lux-model',status:'PUBLISHED',catalogPublished:true,revision:3,cooperationRegistration:{status:'PENDING_AGREEMENT',owners:[{id:'partner',name:'待签合作方'}]}};
      if (path === '/api/admin/vehicles') return route.fulfill({json:{items:[car,{...car,id:'other',title:'范围外车辆',modelDefinitionId:'other-model'},{...car,id:'virtual',title:'虚拟车辆',virtualAcceptanceScopeId:'virtual'}],total:3,page:1,pageSize:100}});
      details.push(path);
      if (path === '/api/admin/goods') {
        assert.equal(url.searchParams.get('vehicleId'), 'car');
        return route.fulfill({json:{items:[{id:'old-slot',vehicleId:'car',productVersionId:'price-1',status:'PUBLISHED',visible:true,productVersion:{id:'price-1',version:1,name:'旧定价',businessKind:'LUXURY_MAINCAR'},vehicle:{id:'car',status:'PUBLISHED'},plan:{id:'old-plan'},subscriptionPlanId:'old-plan'}],total:1,page:1,pageSize:100}});
      }
      assert.equal(path, '/api/admin/vehicles/car/catalog/readiness');
      const facts = publicationReadyFixture('car', 3);
      facts.checks[3] = {...facts.checks[3], passed: false, messages:['请补本车封面']};
      return route.fulfill({json:{...facts,ready:false,catalogPublished:true,vehicleActivated:true,publishedPlanCount:1,blockers:[]}});
    });
    await page.goto(origin+'/#luxury-product-workbench?record=price&view=stock');
    await expect(page.getByText('本商品实车',{exact:true})).toBeVisible();
    await expect(page.getByText('范围外车辆',{exact:true})).toHaveCount(0);
    await expect(page.getByText('虚拟车辆',{exact:true})).toHaveCount(0);
    await expect(page.getByText('未核验',{exact:true})).toBeVisible();
    assert.deepEqual(details, []);
    await page.getByRole('button',{name:'核对本车履约条件'}).click();
    await expect(page.getByText('缺少本定价第 2 版的履约方案',{exact:true})).toBeVisible();
    await expect(page.getByText('请补本车封面',{exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:'补车辆照片'})).toHaveAttribute('href', /^#vehicles\?record=car&view=photos/);
    await expect(page.getByRole('link',{name:'打开合作协议'})).toHaveAttribute('href', /^#partners\?record=partner&view=agreements/);
    const href = await page.getByRole('link',{name:'办理本车履约方案'}).getAttribute('href');
    const target = new URLSearchParams(href!.split('?')[1]);
    assert.equal(target.get('record'),'car');
    assert.equal(target.get('view'),'listing');
    assert.equal(target.get('productLine'),'LUXURY_MAINCAR');
    assert.equal(target.get('g_productVersionId'),'price-2');
    assert.equal(target.get('returnTo'),'#luxury-product-workbench?record=price&view=stock');
    assert.deepEqual(details.sort(), ['/api/admin/goods','/api/admin/vehicles/car/catalog/readiness']);
  } finally {
    await page.close();
  }
});
