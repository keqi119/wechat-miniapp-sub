import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('electric goods accepts only electric products and vehicles in search, create and batch even with a legacy API',async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import {GoodsPage} from '/src/goods';api.setSession({user:{id:'staff',username:'demo',role:'OPERATIONS',permissions:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(<GoodsPage electricShelf/>);`;
 const result=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'shelf',resolveId:id=>id==='virtual:shelf.tsx'?id:undefined,load:id=>id==='virtual:shelf.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:shelf.tsx'}}});
 const bundle=Array.isArray(result)?result[0]:result;
 if(!('output' in bundle))throw Error('Expected a single build');
 const output=bundle.output;
 const browser=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'msedge',headless:true}));
 const cars=[{id:'a',title:'纯电甲',powertrainType:'PURE_ELECTRIC',modelDefinitionId:'m1'},{id:'b',title:'燃油乙',powertrainType:'FUEL',modelDefinitionId:'m2'}];
 const versions=['STANDARD_SUBSCRIPTION','LUXURY_MAINCAR'].map((businessKind,i)=>({id:'v'+i,productId:'p'+i,name:i?'豪车方案':'电车方案',status:'PUBLISHED',version:1,businessKind,vehicleIds:['a','b'],modelDefinitionIds:[]}));
 const rows=[0,1,0,1].map((i,j)=>({id:'s'+j,vehicleId:cars[j%2].id,vehicle:cars[j%2],productVersion:versions[i],productVersionId:versions[i].id,plan:{months:j+1,monthlyFeeAmount:200000,excessMileagePriceAmount:100,mileagePerMonthKm:900},revision:1,visible:true,recommended:false,sortOrder:0,status:'PUBLISHED'}));
 const calls:string[]=[],errors:string[]=[];
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),path=url.pathname;
   if(route.request().method()!=='GET'||url.origin!=='http://shelf.test'){errors.push(path);return route.abort();}
   if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/'+output.find(f=>'isEntry'in f&&f.isEntry)!.fileName+'"></script>'});
   const asset=output.find(f=>'/'+f.fileName===path);if(asset)return route.fulfill({contentType:asset.type==='chunk'?'text/javascript':'text/css',body:asset.type==='chunk'?asset.code:String(asset.source)});
   const list=(items:any[])=>route.fulfill({json:{items,page:1,total:items.length,pageSize:Number(url.searchParams.get('pageSize'))}});
   if(path==='/api/admin/goods'){calls.push(url.search);return list(rows);}
   if(path==='/api/admin/vehicles')return list(cars);
   if(path==='/api/admin/products')return list(versions.map(v=>({id:v.productId,versions:[v]})));
   if(path==='/api/admin/model-definitions')return list(cars.map(c=>({id:c.modelDefinitionId,brand:'合成',name:c.title,powertrainType:c.powertrainType})));
   if(path==='/api/admin/vehicles/filter-options')return list([]);
   errors.push(path);return route.abort();
  });
  await page.goto('http://shelf.test/#goods');
  await expect(page.locator('tbody')).toContainText('纯电甲');await expect(page.locator('tbody')).not.toContainText('燃油乙');
  await expect(page.locator('tbody tr')).toHaveCount(2);await expect(page.locator('body')).toContainText('共 1 辆');
  if(await page.locator('.goods-shelf-filter-form').count()){
   await expect(page.getByLabel('车型',{exact:true})).toContainText('纯电甲');
   await expect(page.getByLabel('车型',{exact:true})).not.toContainText('燃油乙');
   await expect(page.getByLabel('产品',{exact:true})).not.toContainText('豪车方案');
  }
  await page.getByRole('button',{name:'新增商品',exact:true}).click();
  const car=page.getByLabel('车辆',{exact:true});await expect(car).toContainText('纯电甲');await expect(car).not.toContainText('燃油乙');
  await expect(page.getByLabel('产品类型',{exact:true})).toHaveCount(0);
  await car.selectOption('a');const versionsList=page.getByLabel('产品版本',{exact:true});await expect(versionsList).toContainText('电车方案');await expect(versionsList).not.toContainText('豪车方案');
  await page.reload();
  await page.getByRole('button',{name:'批量上架 / 下架产品方案',exact:true}).click();
  const picker=page.getByLabel('生效产品版本',{exact:true});await expect(picker).toContainText('电车方案');await expect(picker).not.toContainText('豪车方案');
  await picker.selectOption('v0');await expect(page.getByText(/适用车辆 1 辆/)).toBeVisible();
  assert.ok(calls.some(q=>q.includes('shelf=ELECTRIC')));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
