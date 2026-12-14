import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('轮换核算分列送达、收车、供方除外时段及一次宽限，已核定结果不能重开',async()=>{
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import '/src/style.css';
 import {RotationSettlement} from '/src/luxury/blind-box-rotation-settlement';
 api.setSession({user:{id:'staff',username:'演示',role:'OPERATIONS',permissions:['luxury.read','luxury.write','bills.write','files.write']},csrfToken:'test'});
 const row={id:'demo',vin:'TESTLAB0000000001',rotationDueAt:'2027-01-01T00:00:00.000Z',returnedAt:'2027-01-01T03:00:00.000Z'};
 createRoot(document.getElementById('root')).render(<div className="blind-custody-panel"><RotationSettlement row={row} path="/admin/luxury/blind-box/orders/demo" write close={()=>{}}/></div>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'usage',resolveId:id=>id==='virtual:ledger.tsx'?id:undefined,load:id=>id==='virtual:ledger.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:ledger.tsx'}}});
 const output:any[]=(Array.isArray(built)?built[0]:built as any).output;
 const b=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
 const dir='.artifacts/draw-overdue';await mkdir(dir,{recursive:true});

 const errors:string[]=[];
 const at=(n:number)=>new Date(Date.UTC(2027,0,1)+n*60000).toISOString();
 const data={
  settled:true,custodyId:'demo',vin:'TESTLAB0000000001',returnedAt:at(180),dailyFen:99900,amountFen:4163,billId:'local',sourceHash:'f'.repeat(64),
  notices:[{deadlineAt:at(0),receivedAt:at(-72*60),timely:true,exchangeAt:at(0),endsAt:at(1440)}],
  exclusions:[{startsAt:at(30),endsAt:at(90),kind:'CANNOT_RECEIVE'}],
  events:[{dueAt:Date.parse(at(0)),endAt:Date.parse(at(180)),excludedMinutes:60,attributableMinutes:120,graceMinutes:60,billableMinutes:60,amountFen:4163}]};
 let wrong=false;
 try{
  const page=await b.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),{pathname:p}=new URL(req.url());
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px}#root{max-width:1120px;margin:0 auto}</style><div id="root"></div>'+
    output.filter(a=>a.fileName.endsWith('.css')).map(a=>'<link rel="stylesheet" href="/'+a.fileName+'">').join('')+
    '<script type="module" src="/'+output.find(a=>a.isEntry).fileName+'"></script>'});
   const a=output.find(a=>'/'+a.fileName===p);
   if(a)return route.fulfill({contentType:a.code?'text/javascript':'text/css',body:a.code??a.source});
   if(p==='/api/admin/luxury/blind-box/orders/demo/custodies/demo/rotation-settlement'&&req.method()==='GET')
    return route.fulfill({json:wrong?{...data,exclusions:[{...data.exclusions[0],endsAt:at(181)}]}:data});
   errors.push(p);return route.abort();
  });
  await page.goto('https://segment.test/');
  const sheet=page.getByRole('region',{name:'轮换超期核算'});
  for(const t of ['41.63','供方无法接车','2027-01-01 11:00:00','2027-01-01 08:30:00','2026-12-29 08:00:00','宽限 60 分钟','计费 60 分钟']){
   await expect(sheet).toContainText(t);
  }
  await expect(sheet.getByRole('button')).toHaveCount(1);
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:840});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await sheet.screenshot({path:dir+'/review-'+width+'.png'});
  }
  wrong=true;await page.reload();
  await expect(sheet).toContainText('请刷新实车记录');
  await expect(sheet).not.toContainText('41.63');
  assert.deepEqual(errors,[]);
 }finally{await b.close();}
});
