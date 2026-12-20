import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
import {orderLocation} from './order-line-navigation.ts';

let browser:Browser,bundle:string;
before(async()=>{
 const entry=`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import {LuxurySceneRules} from '/src/luxury-product-framework';
 import {SceneBookingsPage} from '/src/luxury/scene-bookings';
 import {WorkbenchAdmission} from '/src/luxury/workbench-admission';
 const params=new URLSearchParams(location.search);
 const role='OPERATIONS',permissions=params.has('readonly')?['luxury.read']:['*'];
 api.setSession({user:{id:'synthetic',username:'operator',role,permissions},csrfToken:'mock'});
 const offers=params.has('direct')?[{id:'test',status:'PUBLISHED',checkoutMode:'MAINCAR_ORDER_V1'}]:[];
 createRoot(document.getElementById('root')).render(<>
  <WorkbenchAdmission offers={offers} refreshVersion={1}/>
  <LuxurySceneRules/><SceneBookingsPage/>
 </>);
 `;
 const result=await build({root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',configFile:false,
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'line-test',resolveId:key=>key==='virtual:order-links.tsx'?key:undefined,load:key=>key==='virtual:order-links.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:order-links.tsx',output:{codeSplitting:false}}}});
 const built=Array.isArray(result)?result[0]:result;
 assert.ok('output' in built);
 const page=built.output.find(item=>item.type==='chunk'&&item.isEntry);
 assert.ok(page?.type==='chunk');
 bundle=page.code;
 browser=await chromium.launch({headless:true}).catch((e:Error)=>{
  if(!e.message.includes("Executable doesn't exist"))throw e;
  return chromium.launch({channel:'chrome',headless:true});
 });
});
after(async()=>{await browser?.close();});
async function view(query:string){
 const page=await browser.newPage(),orders:URL[]=[];
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  assert.equal(url.origin,'https://orders.test');assert.equal(req.method(),'GET');
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/view.js"></script>'});
  if(url.pathname==='/view.js')return route.fulfill({contentType:'text/javascript',body:bundle});
  if(url.pathname==='/api/admin/luxury/maincar-readiness')return route.fulfill({json:{
   scope:'GLOBAL_CONFIGURATION',orderVerificationRequired:true,
   catalog:{ready:true,publishedVersions:0,usableVersions:0,blockers:[],offers:[]},
   maincarTransactions:{enabled:true,ready:true,blockers:[]},scenarioTransactions:{enabled:false,ready:false,blockers:[]}
  }});
  if(url.pathname==='/api/admin/orders')orders.push(url);
  return route.fulfill({json:{items:[],total:0,page:1,pageSize:100}});
 });
 await page.goto('https://orders.test/?'+query+'#luxury-product-workbench');
 await expect(page.getByRole('region',{name:'主驾开放状态'})).toContainText('平台已就绪');
 return {page,orders};
}

test('主驾开放状态直达全阶段订单表',async()=>{
 const {page}=await view('direct');
 try{
  const desk=page.getByRole('region',{name:'主驾开放状态'});
  const formal=desk.getByRole('link',{name:'查看主驾订单'});
  await formal.click();
  assert.equal(orderLocation(new URL(page.url()).hash)?.route,'orders');
  assert.equal(orderLocation(new URL(page.url()).hash)?.line,'maincar');
  await expect(desk.getByRole('link',{name:'受理主驾申请'})).toHaveCount(0);
 }finally{await page.close();}
});

test('原报价办理入口打开旧版主驾队列，不进入电车申请',async()=>{
 const {page}=await view('legacy');
 try{
  await page.getByRole('link',{name:'办理旧版主驾报价'}).click();
  const route=orderLocation(new URL(page.url()).hash);
  assert.equal(route?.line,'maincar');assert.equal(route?.route,'applications');
 }finally{await page.close();}
});

test('场景规则与维修替换入口定位主驾订单，查车也仅限在租主驾',async()=>{
 const {page,orders}=await view('direct');
 try{
  await page.getByRole('button',{name:'故障／保养替换'}).click();
  for(const name of ['核对订单来源','打开主驾订单']){
   const link=page.getByRole('link',{name});
   await expect(link).toBeVisible();
   await link.click();const route=orderLocation(new URL(page.url()).hash);
   assert.equal(route?.line,'maincar');assert.equal(route?.route,'orders');
  }
  assert.ok(orders.length);
  assert.ok(orders.every(url=>url.searchParams.get('line')==='maincar'&&url.searchParams.get('status')==='ACTIVE'));
 }finally{await page.close();}
});

test('仅有豪车读取权限时，不生成无权办理的订单和申请链接',async()=>{
 const {page}=await view('direct&readonly');
 try{await expect(page.locator('a[href^="#orders"],a[href^="#applications"]')).toHaveCount(0);}
 finally{await page.close();}
});
