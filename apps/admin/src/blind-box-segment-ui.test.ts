import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('抽卡服务月从实际交车起算，整月与提前还车分列，无权限和待核不泄露前次结果',async()=>{
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import '/src/style.css';
 import {SegmentCalendar} from '/src/luxury/segment-calendar';
 api.setSession({user:{id:'staff',username:'测试',role:'OPERATIONS',permissions:['luxury.read']},csrfToken:'test'});
 createRoot(document.getElementById('root')).render(<SegmentCalendar orderId="demo" refreshKey={0}/>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'usage',resolveId:id=>id==='virtual:ledger.tsx'?id:undefined,load:id=>id==='virtual:ledger.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:ledger.tsx'}}});
 const output:any[]=(Array.isArray(built)?built[0]:built as any).output;
 const b=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
 const dir='.artifacts/draw-segments';await mkdir(dir,{recursive:true});
 const at=(date:string)=>Date.parse(date+'T09:00:00+08:00');
 const month=[at('2027-01-31'),at('2027-02-28'),at('2027-03-31'),at('2027-04-30')];
 let scenario='early',reads=0;
 const errors:string[]=[];
 function fixture(){
  const gap=scenario==='review',empty=scenario==='empty',using=scenario==='using';
  return {orderId:scenario==='wrong'?'foreign':'demo',total:6,minimum:3,kilometers:1500,
   effective:at('2027-01-28'),expiresAt:at('2028-01-28'),expired:false,
   segments:[{id:'s01',reservedFrom:month[0],reservedMonths:3,limit:month[3],
    first:empty?null:month[0],returned:using||empty?null:at('2027-03-10'),
    state:empty?'NOT_DELIVERED':using?'IN_USE':'EARLY_RETURN',flags:gap?['GAP']:[],full:empty?0:1,
    voluntary:gap||empty||using?null:{used:2,balance:4},
    months:empty?[]:['FULL',gap?'REVIEW':using?'ACTIVE':'PARTIAL',using?'FUTURE':'UNUSED'].map((state,i)=>({
     month:i+1,state,from:month[i],to:month[i+1],days:[28,31,30][i],serviceDays:[28,gap?null:10,null][i],
     allowance:[1500,gap?null:using?1500:484,null][i],drives:[1,2,0][i],
    }))}]};
 }
 try{
  const page=await b.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),{pathname:p}=new URL(req.url());
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px}#root{max-width:1120px;margin:0 auto}</style><div id="root"></div>'+
    output.filter(a=>a.fileName.endsWith('.css')).map(a=>'<link rel="stylesheet" href="/'+a.fileName+'">').join('')+
    '<script type="module" src="/'+output.find(a=>a.isEntry).fileName+'"></script>'});
   const a=output.find(a=>'/'+a.fileName===p);
   if(a)return route.fulfill({contentType:a.code?'text/javascript':'text/css',body:a.code??a.source});
   if(p==='/api/admin/luxury/blind-box/orders/demo/segments'&&req.method()==='GET'){
    reads++;return route.fulfill({json:fixture()});
   }
   errors.push(p);return route.abort();
  });
  await page.goto('https://segment.test/');
  assert.equal(reads,0);
  const opener=page.getByRole('button',{name:'核对服务月'});
  await opener.click();
  for(const [key,label] of [['early','预计剩余 4 个月'],['review','交接之间存在空档'],['using','使用中'],['empty','尚未实际交车'],['wrong','与当前订单不一致']]){
   scenario=key;
   if(key!=='early')await page.getByRole('button',{name:'刷新服务月'}).click();
   const panel=page.locator('.draw-ledger');
   await expect(panel).toContainText(label);
   if(key==='early'){
    await expect(panel).toContainText('484 公里');
    await expect(panel).toContainText('2027-02-28');
   }else await expect(panel).not.toContainText('484 公里');
   if(key==='wrong')continue;
   for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await panel.screenshot({path:dir+'/'+key+'-'+width+'.png'});
   }
  }
  assert.equal(reads,5);assert.deepEqual(errors,[]);
  await page.getByRole('button',{name:'收起服务月'}).click();await expect(opener).toBeVisible();
 }finally{await b.close();}
});
