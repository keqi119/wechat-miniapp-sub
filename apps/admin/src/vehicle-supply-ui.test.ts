import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
import {publicationReadyFixture} from './vehicle-publication.test-support.ts';
let browser:Browser,server:Server,origin:string;
before(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{VehicleSupplyDesk}from'/src/vehicle-supply';import{supplyTarget}from'/src/vehicle-supply-model';import{api}from'/src/core';import'/src/style.css';api.setSession({user:{id:'operator',username:'local',role:'OPERATIONS',permissions:location.search==='?no'?['goods.read']:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(React.createElement(VehicleSupplyDesk,{target:supplyTarget(location.hash)}));`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'catalog-workspace',resolveId:id=>id==='virtual:catalog-workspace'?id:undefined,load:id=>id==='virtual:catalog-workspace'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:catalog-workspace'}}});
 const out=(Array.isArray(built)?built[0]:built) as {output:{type:string;fileName:string;code?:string;source?:string|Uint8Array}[]},assets=new Map(out.output.map(v=>['/'+v.fileName,v])),html=`<html><head>${out.output.filter(v=>v.fileName.endsWith('.css')).map(v=>`<link rel="stylesheet" href="/${v.fileName}">`).join('')}</head><body style="margin:0"><div id="root"></div><script type="module" src="/${out.output.find(v=>v.type==='chunk')!.fileName}"></script></body></html>`;
 server=createServer((req,res)=>{const a=assets.get(req.url!);res.setHeader('Content-Type',a?a.fileName.endsWith('.css')?'text/css':'text/javascript':'text/html');res.end(a?a.code||a.source:html);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});
async function setup(hash:string,power='PURE_ELECTRIC'){
 const page=await browser.newPage({viewport:{width:1366,height:780}}),reads:string[]=[],writes:string[]=[],errors:string[]=[];
 page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
 const vehicle={id:'car',title:'合成车',revision:4,status:'PUBLISHED',catalogPublished:false,plateNumber:'演示牌照',powertrainType:power};
 const plans=[['ev','电车短租'],['ev2','电车长租'],['mc1','车型第一版'],['mc2','车型第二版']].map(([id,name],k)=>({id,vehicleId:'car',revision:1,status:'PUBLISHED',visible:true,recommended:false,sortOrder:k,productVersionId:id,subscriptionPlanId:id,vehicle,
 productVersion:{businessKind:k<2?'STANDARD_SUBSCRIPTION':'LUXURY_MAINCAR',id,version:k+1,name,status:'PUBLISHED'},
 plan:{id,name,months:3,monthlyFeeAmount:11000,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'自付',conditions:'无',benefits:[]}}));
 await page.route('**/api/**',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname.slice(4);
  if(req.method()!=='GET'){writes.push(path);return route.abort();}
  reads.push(path);
  if(path==='/admin/luxury/inventory/vehicles/car/supply')return route.fulfill({json:{vehicleId:'car',vehicleRevision:4,excluded:false,revision:0,reason:null,changedAt:null}});
  if(path==='/admin/vehicles/car')return route.fulfill({json:vehicle});
  if(path==='/admin/goods'&&url.searchParams.get('vehicleId')==='car')return route.fulfill({json:{items:plans,total:plans.length,page:1,pageSize:20}});
  if(path.endsWith('/catalog/readiness'))return route.fulfill({json:{...publicationReadyFixture('car',4),ready:true,catalogPublished:false,vehicleActivated:true,publishedPlanCount:2,blockers:[]}});
  if(path.endsWith('/publish-readiness'))return route.fulfill({json:publicationReadyFixture('car',4)});
  return route.fulfill({status:503,json:{error:{message:'测试数据暂缺'}}});
 });
 await page.goto(origin+'/'+hash);
 return {page,reads,writes,errors};
}
test('old versioned stock tasks and the new electric desk return to the exact source section',async()=>{
 for(const [target,from,power] of [
  ['#vehicles?record=car&view=listing&productLine=LUXURY_MAINCAR&g_productVersionId=mc2',
   '#luxury-product-workbench?record=p1&view=stock&versionId=mc2','FUEL'],
  ['#goods?record=car&view=vehicle','#vehicles?record=car&view=schedule','PURE_ELECTRIC'],
 ] as const){
  const {page,writes,errors}=await setup(target+'&returnTo='+encodeURIComponent(from),power);
  try{
   await expect(page.locator('.process-return button')).toHaveCount(1);
   await page.locator('.process-return button').click();
   await expect.poll(()=>new URL(page.url()).hash).toBe(from);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
});
test('per-car electric shelf and inventory each expose their own control and keep plan selection',async()=>{
 for(const luxury of [false,true]){
  const {page,writes,errors}=await setup(luxury?'#luxury-inventory?record=car&view=supply&versionId=mc2':'#goods?record=car&view=vehicle',luxury?'FUEL':'PURE_ELECTRIC');
  try{
   await expect(page.getByRole('heading',{name:luxury?'共享车源管理':'按车管理'})).toBeVisible();
   await expect(page.locator('.vehicle-catalog-control')).toHaveAttribute('aria-label',luxury?'共享车源启用控制':'商品上架控制');
   await expect(page.getByRole('region',{name:'豪车履约范围'})).toHaveCount(luxury?1:0);
   await expect(page.locator('.vehicle-product-slot')).toHaveCount(2);
   await expect(page.locator('.vehicle-product-slot.is-selected')).toContainText(luxury?'车型第二版':'电车短租');
   await expect(page.locator('.vehicle-product-line-tabs')).toHaveCount(0);
   await expect(page.locator('.vehicle-product-slots')).not.toContainText(luxury?'电车长租':'车型第一版');
   assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
  }finally{await page.close();}
 }
});
test('luxury exclusion confirms a reason, survives an ambiguous write and never calls the shared switch',async()=>{
 const {page,errors,writes}=await setup('#luxury-inventory?record=car&view=supply','FUEL');
 try{
  const path='/admin/luxury/inventory/vehicles/car/supply';
  let current:any={vehicleId:'car',vehicleRevision:4,excluded:false,revision:0,reason:null,changedAt:null};
  const updates:any[]=[];
  await page.route('**/api'+path,route=>{
   const req=route.request();
   if(req.method()==='GET')return route.fulfill({json:current});
   const body=req.postDataJSON();
   updates.push(body);
   if(updates.length===1)return route.fulfill({status:503,json:{error:{code:'RETRY',message:'未确认'}}});
   current={...current,excluded:body.excluded,revision:body.revision+1,reason:body.reason,changedAt:'2026-12-16T03:00:00.000Z'};
   return route.fulfill({json:current});
  });
  await page.reload();
  const control=page.getByRole('region',{name:'豪车履约范围'});
  await control.getByRole('button',{name:'排除本车'}).click();
  await expect(control.getByText('确认排除',{exact:true})).toBeDisabled();
  await control.getByLabel('调整原因').fill('临时保留给其他业务');
  await control.getByText('确认排除',{exact:true}).click();
  await control.getByRole('button',{name:'重试原操作'}).click();
  await expect(control).toContainText('已人工排除');
  await expect(control).toContainText('临时保留给其他业务');
  assert.equal(updates.length,2);
  assert.deepEqual(updates[1],updates[0]);
  assert.equal(updates[0].vehicleRevision,4);assert.equal(updates[0].excluded,true);assert.ok(updates[0].idempotencyKey);
  await control.getByRole('button',{name:'解除排除'}).click();
  await control.getByLabel('调整原因').fill('核实可参与履约');
  await control.getByRole('button',{name:'确认解除'}).click();
  await expect(control).toContainText('未人工排除');
  assert.equal(updates[2].excluded,false);assert.equal(updates[2].revision,1);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('supply routes fail closed for non-EV, malformed origin or lost vehicle permission',async()=>{
 for(const [hash,msg] of [['#goods?record=car&view=vehicle',/不属于电车/],['#goods?record=car&record=other&view=vehicle',/入口无效/],['?no#luxury-inventory?record=car&view=supply',/无权/]] as const){
  const {page,writes,reads}=await setup(hash,'FUEL');
  try{await expect(page.locator('body')).toContainText(msg);assert.deepEqual(writes,[]);assert.deepEqual(reads,hash.startsWith('#goods?record=car&view')?['/admin/vehicles/car']:[]);}
  finally{await page.close();}
 }
});

test('授权合格的按车型供车可以单独启用共享，重试保留原核验摘要，不顺带发布商品',async()=>{
 const {page,writes,errors}=await setup('#luxury-inventory?record=car&view=supply','FUEL');
 try{
  const hash='a'.repeat(64),posted:any[]=[];
  let shared=false;
  const base='/admin/vehicles/car';
  const vehicle={id:'car',title:'合成车',revision:4,status:'PUBLISHED',catalogPublished:false,plateNumber:'演示牌照',powertrainType:'FUEL'};
  await page.route('**/api/admin/vehicles/car**',route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname.slice(4);
   if(path===base&&req.method()==='GET')return route.fulfill({json:{...vehicle,revision:shared?5:4,catalogPublished:shared}});
   if(path===base+'/publish-readiness'&&req.method()==='GET'){
    const data=publicationReadyFixture('car',shared?5:4);
    return route.fulfill({json:{...data,ready:false,powertrainType:'FUEL',checks:data.checks.map(c=>c.key==='PRODUCT'?{...c,passed:false,messages:['须先建卡槽']}:c)}});
   }
   if(path===base+'/catalog/readiness'&&req.method()==='GET'){
    const data=publicationReadyFixture('car',shared?5:4);
    return route.fulfill({json:{...data,ready:false,checks:data.checks.map(c=>c.key==='PRODUCT'?{...c,passed:false,messages:['缺少单车方案']}:c),
     catalogPublished:shared,vehicleActivated:true,publishedPlanCount:0,blockers:[{code:'CATALOG_PLAN_REQUIRED',message:'须先上架单车方案'}],
     ...(!shared&&url.searchParams.get('modelSupply')==='1'?{modelSupply:{allowed:true,hash,blockers:[],sources:[{line:'MAINCAR',label:'合成跑车 2025 款',version:2}]}}:{})}});
   }
   if(path===base+'/catalog/publish'&&req.method()==='POST'){
    posted.push(req.postDataJSON());
    if(posted.length===1)return route.fulfill({status:503,json:{error:{message:'处理中'}}});
    shared=true;
    return route.fulfill({json:{id:'car',vehicleId:'car',status:'PUBLISHED',revision:5,catalogPublished:true}});
   }
   return route.fallback();
  });
  await page.route('**/api/admin/goods?*',route=>route.fulfill({json:{items:[],total:0,page:1,pageSize:20}}));
  await page.reload();
  const section=page.getByRole('region',{name:'共享车源启用控制'});
  await expect(section).toContainText('合成跑车 2025 款');
  await expect(section).not.toContainText('须先上架单车方案');
  await expect(section).toContainText('无需单车方案');
  await expect(page.locator('[data-publish-check="PRODUCT"]')).toContainText('按车型供车无需单车方案');
  await expect(page.locator('.vehicle-listing-conditions')).not.toContainText('须先建卡槽');
  await section.getByRole('button',{name:'启用共享车源',exact:true}).click();
  assert.equal(posted.length,0);
  await expect(section).toContainText('不会创建单车方案');
  await section.getByRole('button',{name:'确认启用共享车源',exact:true}).click();
  await section.getByRole('button',{name:'重试原车源请求'}).click();
  await expect(section).toContainText('共享车源已启用');
  assert.equal(posted.length,2);assert.deepEqual(posted[1],posted[0]);
  assert.equal(posted[0].modelSupplyHash,hash);
  assert.equal(posted[0].revision,4);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
