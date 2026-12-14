import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('客户留用申请提前显示时间和试算，运营可核验并报价或退回，不能代签或提前收费',async()=>{
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import '/src/style.css';
 import {DrawStay} from '/src/luxury/draw-stay';
 api.setSession({user:{id:'staff',username:'测试',role:'OPERATIONS',permissions:['luxury.read','luxury.write']},csrfToken:'test'});
 createRoot(document.getElementById('root')).render(<DrawStay orderId="demo" custodyId="car" write={!location.search}/>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'usage',resolveId:id=>id==='virtual:ledger.tsx'?id:undefined,load:id=>id==='virtual:ledger.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:ledger.tsx'}}});
 const output:any[]=(Array.isArray(built)?built[0]:built as any).output;
 const b=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
 const dir='.artifacts/draw-stay';await mkdir(dir,{recursive:true});
 const at=(date:string)=>Date.parse(date+'T09:00:00+08:00');
 const sent:any[]=[],errors:string[]=[];
 let state='REQUESTED',flaky=true;
 const data=()=>({orderId:state==='FOREIGN'?'wrong':'demo',state,sourceHash:'f'.repeat(64),custodyId:'car',
  vin:'测试车辆号',startsAt:at('2027-03-10'),endsAt:at('2027-03-10')+7200000,
  revision:state==='REQUESTED'?1:2,dailyFen:99900,estimatedFen:8325,enabled:true,
  actions:state==='REQUESTED'?['OFFER','DECLINE']:[]});
 try{
  const page=await b.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),{pathname:p}=new URL(req.url());
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px}#root{max-width:1120px;margin:0 auto}</style><div id="root"></div>'+
    output.filter(a=>a.fileName.endsWith('.css')).map(a=>'<link rel="stylesheet" href="/'+a.fileName+'">').join('')+
    '<script type="module" src="/'+output.find(a=>a.isEntry).fileName+'"></script>'});
   const a=output.find(a=>'/'+a.fileName===p);
   if(a)return route.fulfill({contentType:a.code?'text/javascript':'text/css',body:a.code??a.source});
   if(p==='/api/admin/luxury/blind-box/orders/demo/flex-stay'){
    if(req.method()==='POST'){
     sent.push(req.postDataJSON());
     if(flaky){flaky=false;return route.abort();}
     state=sent.at(-1).action==='OFFER'?'OFFERED':'DECLINED';
    }
    return route.fulfill({json:data()});
   }
   errors.push(p);return route.abort();
  });
  const go=(q='')=>page.goto('https://segment.test/'+q);
  const btn=(name:string)=>page.getByRole('button',{name,exact:true});
  await go('?read');
  await expect(page.locator('body')).toContainText('待处理');
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await go();
  await expect(btn('核验并发送报价')).toBeDisabled();
  await expect(page.locator('body')).toContainText('83.25');
  await page.getByLabel('期满交还地点').fill('上海交接点');
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:840});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.locator('.draw-stay').screenshot({path:dir+'/request-'+width+'.png'});
  }
  await btn('核验并发送报价').click();
  await btn('核对上次操作').click();
  await expect(page.locator('body')).toContainText('已发送报价');
  assert.deepEqual(sent[0],sent[1]);
  assert.equal(sent[0].handoverLocation,'上海交接点');
  assert.equal(sent[0].action,'OFFER');
  assert.deepEqual(Object.keys(sent[0]).sort(),['action','handoverLocation','idempotencyKey','revision','sourceHash']);
  state='REQUESTED';await go();
  await page.getByText('无法安排留用',{exact:true}).click();
  await expect(btn('退回申请')).toBeDisabled();
  await page.getByLabel('向客户说明原因').fill('该车已安排保养');
  await btn('退回申请').click();
  await expect(page.locator('body')).toContainText('已退回');
  assert.equal(sent[2].action,'DECLINE');assert.equal(sent[2].reason,'该车已安排保养');
  state='FOREIGN';await go();
  await expect(page.locator('body')).toContainText('与当前订单不一致');
  await expect(page.getByRole('textbox')).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await b.close();}
});
