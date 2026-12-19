import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('annual fleet narrows by model and opens real appointment details and an intent for forecast days',async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import {LuxuryInventoryPage} from '/src/luxury/inventory';import '/src/style.css';api.setSession({user:{id:'staff',username:'synthetic',role:'OPERATIONS',permissions:['*']},csrfToken:'synthetic'});createRoot(document.getElementById('root')).render(<main><LuxuryInventoryPage/></main>);`;
 const compiled=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'inventory-test',resolveId:id=>id==='virtual:inventory.tsx'?id:undefined,load:id=>id==='virtual:inventory.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:inventory.tsx'}}});
 const output=((Array.isArray(compiled)?compiled[0]:compiled) as {output:{fileName:string;code?:string;source?:string;isEntry?:boolean}[]}).output;
 const browser=await chromium.launch({headless:true}).catch((error:Error)=>{if(!error.message.includes("Executable doesn't exist"))throw error;return chromium.launch({channel:'chrome',headless:true});});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.clock.setFixedTime(new Date('2026-12-08T01:00:00Z'));
  const active={scenarioId:'booking-a',startAt:'2026-12-08T06:00:00Z',endAt:'2026-12-11T06:00:00Z',title:'合成场景预约',status:'AWAITING_CONFIRMATION',modelDefinitionIds:['model-a']};
  const intent={...active,scenarioId:'intent-a',startAt:'2026-12-13T01:00:00.000Z',endAt:'2026-12-16T01:00:00.000Z',status:'DRAFT',title:'合成换用意向'};
  let submittedIntent:Record<string,unknown>|undefined;
  let bookingEnabled=true;
  const windows:string[]=[];
  const vehicles=[{vehicleId:'vehicle-a',plateNumber:'合成牌A',title:'合成车甲',modelDefinitionId:'model-a',modelLabel:'合成车型甲',intervals:[
   {startAt:'2026-12-08T00:00:00Z',endAt:'2026-12-11T06:00:00Z',status:'BOOKED',scenarioId:'booking-a'},
   {startAt:'2026-12-12T00:00:00Z',endAt:'2027-01-01T00:00:00Z',status:'PROJECTED_FREE'},
  ]},{vehicleId:'vehicle-b',plateNumber:'合成牌B',title:'合成车乙',modelDefinitionId:'model-b',modelLabel:'合成车型乙',
   blindBoxHold:{holdId:'hold-b',reservationId:'reserve-b',allocationId:'allocation-b',orderId:'blind-order',poolVersionId:'pool-b',
    stage:'AWAITING_DRAW',cycle:'RECOVERY',startsAt:'2026-12-10T01:00:00Z',endsAt:'2027-01-09T01:00:00Z',expiresAt:null,expiryReviewRequired:false,globallyBlocksAdmission:true},
   intervals:[{startAt:'2026-12-08T01:00:00Z',endAt:'2027-01-01T00:00:00Z',status:'HELD'}]}];
  await page.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   assert.equal(url.origin,'https://luxury-inventory.test');
   if(path==='/api/admin/luxury/scenarios/intents'){
    assert.equal(request.method(),'POST');
    submittedIntent=request.postDataJSON();
    return route.fulfill({json:{id:intent.scenarioId,orderId:'order-a',revision:0}});
   }
   assert.equal(request.method(),'GET');
   if(path==='/')return route.fulfill({contentType:'text/html',body:output.filter(row=>row.fileName.endsWith('.css')).map(row=>`<link rel="stylesheet" href="/${row.fileName}">`).join('')+`<div id="root"></div><script type="module" src="/${output.find(row=>row.isEntry)!.fileName}"></script>`});
   const asset=output.find(row=>'/'+row.fileName===path);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source||''});
   const list=(items:unknown[])=>route.fulfill({json:{items,total:items.length,page:1,pageSize:Number(url.searchParams.get('pageSize')||20)}});
   if(path==='/api/admin/luxury/blind-box/rotation-tasks')return list([
    {orderId:'blind-order',custodyId:'test-custody',plateNumber:'合成牌D',title:'合成跑车',vin:'SYNTHETICVIN',state:'AWAITING_RECEIPT',risk:'DUE_SOON',
     issuedAt:'2026-12-08T00:00:00Z',noticeDueAt:'2026-12-08T12:00:00Z',deadlineAt:'2026-12-11T12:00:00Z',exchangeAt:'2026-12-11T10:00:00Z',receivedAt:null}]);
   if(path==='/api/admin/luxury/blind-box/orders/blind-order/custody')return route.fulfill({json:{items:[],confirmed:[]}});
   if(/^\/api\/admin\/luxury\/inventory\/vehicles\/vehicle-[ab]\/first-month$/.test(path)){
    assert.match(url.searchParams.get('startDate')||'',/^202[67]-\d{2}-\d{2}$/);
    return route.fulfill({status:503,json:{error:{message:'合成保险核验暂不可用'}}});
   }
   if(path==='/api/admin/luxury/inventory'){
    windows.push(url.search);
    const throughDate=url.searchParams.get('throughDate')||undefined;
    const next={...active,scenarioId:'newyear',title:'次年预约',startAt:'2027-01-01T00:00:00Z',endAt:'2027-01-04T00:00:00Z'};
    return route.fulfill({json:{year:Number(url.searchParams.get('year')),throughDate,asOf:'2026-12-08T01:00:00Z',bookingEnabled,
     vehicles:throughDate?[{...vehicles[0],intervals:[...vehicles[0].intervals,{...next,status:'BOOKED'}]},vehicles[1]]:vehicles,
     pendingBookings:throughDate?[active,intent,next]:submittedIntent?[active,intent]:[active]}});
   }
   if(path==='/api/admin/luxury/scenarios/booking-a')return route.fulfill({json:{...active,id:'booking-a',orderId:'order-a',revision:1,reason:'CUSTOMER_SCENE',address:'合成联系地址',status:'DRAFT',sceneOfferVersionId:'mixed-offer',serviceEndAt:active.endAt,effectiveMainCarSnapshot:{models:[],sceneModelDefinitionIds:['model-a']}}});
   if(path==='/api/admin/luxury/maincar-offers/mixed-offer')return route.fulfill({json:{id:'mixed-offer',vehicleIds:['vehicle-a','vehicle-b'],modelDefinitionIds:['model-a','model-b']}});
   if(path==='/api/admin/luxury/maincar-offers')return list([{id:'target',offerId:'family',modelDefinitionIds:['model-a'],title:'合成车型甲',version:1,status:'PUBLISHED'}]);
   if(path==='/api/admin/orders')return list([{id:'order-a',revision:4,status:'ACTIVE',businessKind:'LUXURY_MAINCAR',vehicleContext:'CURRENT',customer:{name:'合成客户'},vehicle:{plateNumber:'合成牌C',model:'合成主驾'}}]);
   if(path==='/api/admin/luxury/scenarios/intent-a')return route.fulfill({json:{...intent,id:intent.scenarioId,orderId:'order-a'}});
   if(path==='/api/admin/vehicles')return list(vehicles.map(row=>({...row,id:row.vehicleId,vin:'synthetic-'+row.vehicleId,status:'PUBLISHED',catalogPublished:true})));
   if(path.startsWith('/api/admin/'))return list([]);
   throw Error('Unexpected request '+path);
  });
  await page.goto('https://luxury-inventory.test/');
  const rotation=page.getByRole('region',{name:'随机抽卡轮换待办'});
  const queue=page.getByRole('button',{name:/轮换待办 1/});
  await expect(queue).toHaveAttribute('aria-expanded','false');
  await queue.click();
  await expect(rotation.getByRole('row',{name:/合成牌D.*待客户签收/})).toBeVisible();
  await expect(rotation.getByText('2026-12-08 20:00',{exact:true})).toBeVisible();
  await expect(rotation.getByText(/通知时限将至/)).toBeVisible();
  await rotation.getByRole('button',{name:'办理轮换'}).click();
  await expect(rotation.getByText(/暂无已核实的实车交付/)).toBeVisible();
  await queue.click();
  await expect(rotation).toHaveCount(0);
  await expect(page.getByRole('region',{name:'全年库存'}).getByRole('button')).toHaveCount(12);
  await expect(page.getByRole('row',{name:/合成牌B/})).toBeVisible();
  await page.getByRole('button',{name:/合成牌B .*2026-12-10 · 待抽卡/}).click();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'指定换车 · 套餐返程'})).toBeVisible();
  const holdPanel=page.getByRole('dialog');
  await expect(holdPanel.getByText('待抽卡',{exact:true})).toHaveCount(1);
  await expect(holdPanel.getByText('2026-12-10 09:00',{exact:true})).toBeVisible();
  await expect(holdPanel.getByRole('region',{name:'主驾首月核验'})).toContainText('首月条件未核实');
  await expect(holdPanel.getByText('2027-01-09 09:00',{exact:true})).toBeVisible();
  await expect(holdPanel.getByText(/归还指定车后/)).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('link',{name:'查看关联订单'})).toHaveAttribute('href',/#orders\?record=blind-order/);
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:900});
   const box=await page.getByRole('dialog').evaluate(node=>[node.clientWidth,node.scrollWidth]);
   assert.ok(box[0]&&box[0]<=640&&box[1]<=box[0]+1,'可完整阅读返程档期 '+width);
   if(process.env.CAPTURE_DRAW_INVENTORY==='1')
    await page.screenshot({path:'.artifacts/draw-designation/return-'+width+'.png'});
  }
  await page.getByRole('dialog').getByRole('button',{name:'关闭面板'}).click();
  await page.getByRole('searchbox',{name:'车牌或车型'}).fill('牌a');
  await expect(page.getByRole('row',{name:/合成牌B/})).toHaveCount(0);
  await expect(page.getByRole('row',{name:/合成牌A/})).toBeVisible();
  await page.getByRole('searchbox',{name:'车牌或车型'}).fill('');
  await page.getByLabel('查看日期',{exact:true}).fill('2026-12-08');
  await expect(page.locator('thead th[data-chosen=true]')).toHaveCount(1);
  await expect(page.getByRole('button',{name:/合成牌A .*2026-12-08 · 已预约/})).toBeVisible();
  await page.getByRole('button',{name:'查看整月',exact:true}).click();
  await page.getByRole('combobox',{name:'车型'}).selectOption('model-a');
  await expect(page.getByRole('row',{name:/合成牌B/})).toHaveCount(0);
  await page.getByRole('button',{name:/合成牌A .*2026-12-08 · 已预约/}).click();
  let drawer=page.getByRole('dialog');
  await expect(drawer.getByRole('heading',{name:'实车档期'})).toBeVisible();
  await drawer.getByRole('button',{name:'查看预约',exact:true}).click();
  await expect(drawer.getByText('合成联系地址',{exact:true})).toBeVisible();
  const stock=drawer.getByRole('combobox',{name:'场景实车与 VIN',exact:true});
  await expect(stock.locator('option[value="vehicle-a"]')).toHaveCount(1);
  await expect(stock.locator('option[value="vehicle-b"]')).toHaveCount(0);
  await drawer.getByRole('button',{name:'关闭面板'}).click();
  await page.getByRole('button',{name:/合成牌A .*2026-12-13 · 预计空闲/}).click();
  await expect(drawer.getByText('预计可用时段随归还进度更新。实际释放后可发报价并锁车。',{exact:true})).toBeVisible();
  await drawer.getByRole('button',{name:'登记意向',exact:true}).click();
  await expect(drawer.getByRole('heading',{name:'登记预约意向'})).toBeVisible();
  await expect(drawer.getByRole('button',{name:/锁车|发布完整报价/})).toHaveCount(0);
  await drawer.getByLabel('在租主驾订单').selectOption('order-a');
  await drawer.getByLabel('交接地址').fill('合成交接地址');
  await drawer.getByRole('button',{name:'登记预约意向',exact:true}).click();
  await expect(drawer.getByText('已登记预约意向，可在客户预约待办中打开此单办理。',{exact:true})).toBeVisible();
  assert.ok(submittedIntent?.idempotencyKey);
  assert.deepEqual({...submittedIntent,idempotencyKey:undefined},{orderId:'order-a',revision:4,sceneOfferVersionId:'target',address:'合成交接地址',startAt:intent.startAt,endAt:intent.endAt,idempotencyKey:undefined});
  await drawer.getByRole('button',{name:'关闭面板'}).click();
  await expect(page.getByRole('region',{name:'客户预约待办'}).getByText('合成换用意向',{exact:true})).toBeVisible();
  bookingEnabled=false;
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await expect(page.getByText('新场景预约尚未开放',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'登记预约意向',exact:true})).toHaveCount(0);
  await page.goto('https://luxury-inventory.test/#luxury-inventory?modelId=model-a&startDate=2026-12-30&days=7');
  await page.reload();
  await expect(page.getByRole('heading',{name:'2026-12-30 至 2027-01-05 · 逐车排期'})).toBeVisible();
  await expect(page.getByLabel('查看日期',{exact:true})).toHaveValue('2026-12-30');
  await expect(page.getByLabel('查看天数',{exact:true})).toHaveValue('7');
  await expect(page.locator('thead th[data-chosen=true]')).toHaveCount(7);
  await expect(page.getByRole('row',{name:/合成牌B/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/合成牌A .*2027-01-01 · 已预约/})).toBeVisible();
  await expect(page.getByText('次年预约',{exact:true})).toBeVisible();
  await expect(page.getByText('所选时段 1 笔 · 全年 2 笔')).toBeVisible();
  assert.equal(windows.at(-1),'?year=2026&throughDate=2027-01-05');
  await page.getByRole('button',{name:'查看整月',exact:true}).click();
  await expect(page.getByText('本月 2 笔 · 全年 2 笔')).toBeVisible();
  await expect(page.locator('.luxury-inventory-chip[aria-label*="2027-"]')).toHaveCount(0);
  assert.equal(windows.at(-1),'?year=2026');
 }finally{await browser.close();}
});
