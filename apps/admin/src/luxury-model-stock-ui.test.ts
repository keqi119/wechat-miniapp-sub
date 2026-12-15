import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
let browser:Browser,server:Server,origin:string;
before(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{ProductStockStep}from'/src/luxury/product-stock-step';import{api}from'/src/core';import'/src/style.css';api.setSession({user:{id:'operator',username:'local',role:'OPERATIONS',permissions:location.search==='?no'?['goods.read']:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(React.createElement(ProductStockStep,{source:{id:'price',businessKind:'LUXURY_MAINCAR',status:location.search==='?draft'?'DRAFT':'PUBLISHED',configurationVersion:3,vehicleIds:[],modelDefinitionIds:['model']},offerVersionId:'off',refreshVersion:1}));`;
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
   await expect(region.getByText('有预约、占用或维修')).toHaveAttribute('href','#vehicles?record=car1&view=schedule');
   assert.ok(reads.every(x=>x.includes('offerVersionId=off')));
   await page.setViewportSize({width:390,height:844});
   const table=region.locator('.model-stock-table');
   assert.equal(await table.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
   assert.deepEqual(writes,[]);
   assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
});
