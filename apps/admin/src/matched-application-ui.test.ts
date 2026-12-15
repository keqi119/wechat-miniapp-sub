import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
let browser:Browser,server:Server,origin:string;
before(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{MainCarApplicationsPage}from'/src/luxury/applications';import'/src/domain-ui.css';import{api}from'/src/core';import'/src/style.css';api.setSession({user:{id:'operator',username:'local',role:'OPERATIONS',permissions:location.search==='?no'?['goods.read']:['*']},csrfToken:'demo'});createRoot(document.getElementById('root')).render(React.createElement(MainCarApplicationsPage));`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'catalog-workspace',resolveId:id=>id==='virtual:catalog-workspace'?id:undefined,load:id=>id==='virtual:catalog-workspace'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:catalog-workspace'}}});
 const out=(Array.isArray(built)?built[0]:built) as {output:{type:string;fileName:string;code?:string;source?:string|Uint8Array}[]},assets=new Map(out.output.map(v=>['/'+v.fileName,v])),html=`<html><head>${out.output.filter(v=>v.fileName.endsWith('.css')).map(v=>`<link rel="stylesheet" href="/${v.fileName}">`).join('')}</head><body style="margin:0"><div id="root"></div><script type="module" src="/${out.output.find(v=>v.type==='chunk')!.fileName}"></script></body></html>`;
 server=createServer((req,res)=>{const a=assets.get(req.url!);res.setHeader('Content-Type',a?a.fileName.endsWith('.css')?'text/css':'text/javascript':'text/html');res.end(a?a.code||a.source:html);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});

const request={
 stockMode:'MODEL',id:'request-a',customerId:'customer-a',revision:4,status:'IN_REVIEW',requestedStartDate:'2026-12-01',
 offerSnapshot:{offerVersionId:'offer-a',title:'合成主驾商品',models:[{id:'model-a',brand:'合成',name:'主驾车型',modelYear:2026}],yearMin:2025,yearMax:2026,conditionStandard:'合成车况',specialRestrictions:'合成限制',monthlyFeeAmount:2500000,depositAmount:6000000,months:3,excessMileagePriceAmount:1800,mileagePolicy:{quarterMonths:3,quarterAllowanceKm:4500}},
 orderReadiness:{ready:false,blockers:[{code:'MAINCAR_TRANSACTION_NOT_READY',message:'请先选定首车并审核逐单交易来源'}]},
};
const confirmed={
 ...request,revision:5,status:'FIRST_VEHICLE_CONFIRMED',applicationId:'application-created',
 application:{id:'application-created',status:'IN_REVIEW',statusText:'审核中'},
};
test('model fulfilment asks for a real eligible VIN once and rejects stale snapshots without plan selection',async()=>{
 const page=await browser.newPage(),writes:{path:string;body:Record<string,unknown>}[]=[],errors:string[]=[];
 const detail='/api/admin/luxury/maincar-requests/request-a';
 const stock={requestId:request.id,revision:request.revision,requestedStartDate:request.requestedStartDate,
  offerVersionId:'offer-a',items:[{vehicleId:'v11',title:'合成主驾',year:2026,plateNumber:'演示 11',vehicleRevision:3,needsPlan:true,stockHash:'a'.repeat(64)}]};
 let valid=false;
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.route('**/api/**',route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   if(req.method()==='POST'){
    writes.push({path,body:req.postDataJSON()});
    return route.fulfill({json:confirmed});
   }
   if(path===detail+'/eligible-stock')return route.fulfill({json:valid?stock:{...stock,revision:6}});
   if(path===detail)return route.fulfill({json:writes.length?confirmed:request});
   if(path==='/api/admin/luxury/maincar-requests')return route.fulfill({json:{items:[request],total:1,page:1,pageSize:20}});
   return route.fulfill({status:404,json:{error:{message:'非预期读取'}}});
  });
  await page.goto(origin+'/#luxury-maincar-requests?record=request-a');
  await page.getByLabel('办理事项').selectOption('CONFIRM');
  await expect(page.getByText('申请或商品版本已变化，请重新读取车源。')).toBeVisible();
  assert.equal(writes.length,0);
  valid=true;
  await page.getByRole('button',{name:'重新核对车源'}).click();
  const picker=page.getByLabel('实际首车');
  await picker.selectOption('v11');
  await expect(page.getByLabel('对应已上架套餐')).toHaveCount(0);
  await expect(page.getByText('确认后按本申请的定价建立履约方案并锁定实车。')).toBeVisible();
  await page.getByRole('button',{name:'确认首车并转入申请'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  assert.equal(writes[0].path,detail+'/confirm-first-vehicle');
  const {idempotencyKey,...body}=writes[0].body;
  assert.ok(idempotencyKey);
  assert.deepEqual(body,{revision:4,vehicleId:'v11',vehicleRevision:3,stockHash:'a'.repeat(64)});
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
