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
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{VehicleSchedule}from'/src/vehicle-schedule';import{api}from'/src/core';import'/src/style.css';api.setSession({user:{id:'operator',username:'local',role:'OPERATIONS',permissions:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(React.createElement(VehicleSchedule,{vehicleId:'car',vehicleRevision:3,active:true,refreshKey:0,powertrainType:'FUEL',modelId:'m',compact:location.search==='?summary'}));`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'catalog-workspace',resolveId:id=>id==='virtual:catalog-workspace'?id:undefined,load:id=>id==='virtual:catalog-workspace'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:catalog-workspace'}}});
 const out=(Array.isArray(built)?built[0]:built) as {output:{type:string;fileName:string;code?:string;source?:string|Uint8Array}[]},assets=new Map(out.output.map(v=>['/'+v.fileName,v])),html=`<html><head>${out.output.filter(v=>v.fileName.endsWith('.css')).map(v=>`<link rel="stylesheet" href="/${v.fileName}">`).join('')}</head><body style="margin:0"><div id="root"></div><script type="module" src="/${out.output.find(v=>v.type==='chunk')!.fileName}"></script></body></html>`;
 server=createServer((req,res)=>{const a=assets.get(req.url!);res.setHeader('Content-Type',a?a.fileName.endsWith('.css')?'text/css':'text/javascript':'text/html');res.end(a?a.code||a.source:html);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});
test('vehicle schedule is read-only, keeps overlapping source labels and never reuses another year after failure',async()=>{
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:870}}),writes:string[]=[],errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-15T01:00:00Z'));
  const result={vehicleId:'car',revision:3,year:2026,asOf:'2026-12-15T01:00:00.000Z',shared:true,
 current:['SCENE'],membership:{main:true,mainPlan:true,electric:false,scene:true,pools:[{name:'测试包',random:false,designated:true}],unverified:false},
 intervals:[{startAt:'2026-12-14T16:00:00.000Z',endAt:'2026-12-15T16:00:00.000Z',kind:'SCENE'},
 {startAt:'2026-12-15T02:00:00.000Z',endAt:'2026-12-15T03:00:00.000Z',kind:'MAINTENANCE'}]};
  await page.route('**/api/**',route=>{
   const url=new URL(route.request().url());
   if(route.request().method()!=='GET')writes.push(url.pathname);
   if(url.pathname==='/api/admin/vehicles/car/schedule'&&url.searchParams.get('year')==='2026')return route.fulfill({json:result});
   return route.fulfill({status:503,json:{error:{message:'模拟下一年度暂不可用'}}});
  });
  try{
   await page.goto(origin+'/?summary');await expect(page.getByText('场景用车',{exact:true})).toBeVisible();
   await expect(page.locator('body')).toContainText('测试包 · 付费指定');
   await page.goto(origin+'/');
   await expect(page.locator('.schedule-date')).toHaveCount(31);
   await expect(page.locator('.schedule-events')).toContainText('维修保养');
   await expect(page.locator('.schedule-events')).toContainText('场景用车');
   await expect(page.locator('a[href*="view=supply"]')).toHaveCount(1);
   await expect(page.locator('a[href*="view=vehicle"]')).toHaveCount(0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.getByRole('button',{name:/2026-12-16/}).click();
   await expect(page.locator('.schedule-events')).toContainText('空闲');
   await page.getByRole('button',{name:'下个月'}).click();
   await expect(page.locator('body')).toContainText('模拟下一年度暂不可用');
   await expect(page.locator('.schedule-date')).toHaveCount(0);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
});
