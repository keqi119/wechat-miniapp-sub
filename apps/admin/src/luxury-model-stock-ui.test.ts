import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
let browser:Browser,server:Server,origin:string;
before(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{ProductStockStep}from'/src/luxury/product-stock-step';import * as stock from'/src/luxury/model-stock';import{api}from'/src/core';import'/src/style.css';api.setSession({user:{id:'operator',username:'local',role:'OPERATIONS',permissions:location.search.includes('no')?['goods.read']:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(location.search.startsWith('?scene')?React.createElement(stock.SceneStock,{modelIds:['a','b','a']}):React.createElement(ProductStockStep,{source:{id:'price',businessKind:'LUXURY_MAINCAR',status:location.search==='?draft'?'DRAFT':'PUBLISHED',configurationVersion:3,vehicleIds:[],modelDefinitionIds:['model']},offerVersionId:'off',refreshVersion:1}));`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'catalog-workspace',resolveId:id=>id==='virtual:catalog-workspace'?id:undefined,load:id=>id==='virtual:catalog-workspace'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:catalog-workspace'}}});
 const out=(Array.isArray(built)?built[0]:built) as {output:{type:string;fileName:string;code?:string;source?:string|Uint8Array}[]},assets=new Map(out.output.map(v=>['/'+v.fileName,v])),html=`<html><head>${out.output.filter(v=>v.fileName.endsWith('.css')).map(v=>`<link rel="stylesheet" href="/${v.fileName}">`).join('')}</head><body style="margin:0"><div id="root"></div><script type="module" src="/${out.output.find(v=>v.type==='chunk')!.fileName}"></script></body></html>`;
 server=createServer((req,res)=>{const a=assets.get(req.url!);res.setHeader('Content-Type',a?a.fileName.endsWith('.css')?'text/css':'text/javascript':'text/html');res.end(a?a.code||a.source:html);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});

test('model scope separates date checks, missing links, explicit exclusions and assigned cars before publication',async()=>{
 for(const query of ['?draft','','?no']){
  const page=await browser.newPage({viewport:{width:1100,height:740}});
  try{
   const reads:string[]=[],writes:string[]=[],errors:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/api/**',route=>{
    const req=route.request(),url=new URL(req.url()),startDate=url.searchParams.get('startDate')!;
    (req.method()==='GET'?reads:writes).push(url.pathname+url.search);
    if(url.pathname!=='/api/admin/luxury/maincar-stock/price')return route.fulfill({status:404,json:{}});
    const throughDate=new Date(Date.parse(startDate)+29*86400000).toISOString().slice(0,10);
    const items=Array.from({length:5},(_,i)=>({vehicleId:'car'+i,title:'合成车型',year:2024,plateNumber:'演示'+i,ownerName:i===4?null:'合作方甲',
     vehicleRevision:1,shared:true,excluded:i===2,associated:i===0,link:i===0?'ACTIVE':'MISSING',
     blockers:i===2?[{code:'EXCLUDED',message:'已人工排除',target:'supply'}]:i===4?[{code:'AUTHORITY',message:'合作授权未覆盖所选期间',target:'documents'}]:
       i===1&&startDate==='2090-01-01'?[{code:'OCCUPIED',message:'有预约、占用或维修',target:'schedule'}]:[]}));
    return route.fulfill({json:{productVersionId:'price',offerVersionId:'off',offerStatus:'DRAFT',items,total:5,page:1,pageSize:20,startDate,throughDate}});
   });
   await page.goto(origin+'/'+query);
   if(query==='?no'){
    await expect(page.getByText('当前账号无权查看车辆档案。')).toBeVisible();
    assert.deepEqual(reads,[]);continue;
   }
   const region=page.getByRole('region',{name:'车型履约车源'});
   await expect(region.getByText('符合条件 3 台')).toBeVisible();
   await expect(region.getByText('已关联 1 台')).toBeVisible();
   await expect(region.getByText('已人工排除',{exact:true})).toBeVisible();
   await expect(region.getByText('合作授权未覆盖所选期间')).toHaveAttribute('href','#vehicles?record=car4&view=documents');
   await expect(region.getByText('已人工排除',{exact:true})).toHaveAttribute('href','#luxury-inventory?record=car2&view=supply&versionId=price');
   await region.getByLabel('预计启用日期').fill('2090-01-01');
   await expect(region.getByText('符合条件 2 台')).toBeVisible();
   await expect(region.getByText('有预约、占用或维修')).toHaveAttribute('href','#luxury-inventory?vehicleId=car1&startDate=2090-01-01&days=30');
   await expect(region.getByRole('link',{name:'档期',exact:true}).first()).toHaveAttribute('href','#luxury-inventory?vehicleId=car0&startDate=2090-01-01&days=30');
   assert.ok(reads.every(x=>x.includes('offerVersionId=off')));
   await page.setViewportSize({width:390,height:844});
   const table=region.locator('.model-stock-table');
   assert.equal(await table.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
   assert.deepEqual(writes,[]);
   assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
});

test('换用权益与连续档期分开显示，切换日期重查，拒绝错配结果和低权限请求',async()=>{
 for(const args of ['?scene','?scene&no']){
  const page=await browser.newPage({viewport:{width:1140,height:760}});
  try{
   const requests:string[]=[];
   await page.route('**/api/**',route=>{
    const q=route.request(),url=new URL(q.url()),params=url.searchParams;
    requests.push(q.method()+' '+url.pathname);
    assert.equal(params.get('modelIds'),'a,b');
    const days=Number(params.get('days')),startDate=params.get('startDate');
    return route.fulfill({json:{days,startDate:days===14?'2001-01-01':startDate,items:[
     {modelId:'a',label:'海岸 GT 2024 款',registered:5,available:startDate==='2090-01-01'?0:days===3?4:1,dailyRates:[180000]},
     {modelId:'b',label:'山林 2022 款',registered:0,available:0,dailyRates:[]},
    ]}});
   });
   await page.goto(origin+'/'+args);
   if(args.includes('no')){
    await expect(page.getByText('当前账号无权核对换用库存。')).toBeVisible();
    assert.deepEqual(requests,[]);continue;
   }
   const scene=page.getByRole('region',{name:'换用车型档期'});
   await expect(scene.getByText('4 台可用')).toBeVisible();
   await expect(scene.getByText('已登记 5 台')).toBeVisible();
   await expect(scene.getByText(/1,800/)).toBeVisible();
   await expect(scene.getByText('日价待核定')).toBeVisible();
   await expect(scene.getByText(/海岸 GT/)).toHaveAttribute('href',/^#luxury-inventory\?modelId=a&startDate=\d{4}-\d{2}-\d{2}&days=3$/);
   await scene.getByLabel('连续天数').selectOption('7');
   await expect(scene.getByText('1 台可用')).toBeVisible();
   await scene.getByLabel('换用开始日期').fill('2090-01-01');
   await expect(scene.getByText('0 台可用')).toHaveCount(2);
   await expect(scene.getByText(/海岸 GT/)).toHaveAttribute('href','#luxury-inventory?modelId=a&startDate=2090-01-01&days=7');
   await page.setViewportSize({width:390,height:844});
   assert.equal(await scene.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
   await scene.getByLabel('连续天数').selectOption('14');
   await expect(scene.getByText(/核对结果与所选换用车型或日期不一致/)).toBeVisible();
   await expect(scene.getByText(/海岸 GT/)).toHaveCount(0);
   assert.ok(requests.length>=4&&requests.every(r=>r==='GET /api/admin/luxury/scene-stock'));
  }finally{await page.close();}
 }
});
