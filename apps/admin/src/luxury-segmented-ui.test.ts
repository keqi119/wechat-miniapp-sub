import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
let browser:Browser,output:any[];
const annual={id:'annual',orderId:'o',revision:1,status:'PAUSED',contractEffectiveAt:'2026-12-01T00:00:00Z',validUntil:'2027-12-01T00:00:00Z',monthlyFeeAmount:2000000,minimumPaidMonths:3,availableMonths:5,depositRequiredAmount:4000000,usedMonths:1,paidMonths:1,remainingMonths:3,minimumUnpaidMonths:2,monthlyAllowanceKm:2300,excessMileagePriceAmount:1500,currentSegment:null,segments:[{id:'s',revision:2,sequence:2,status:'CANCEL_REQUESTED',requestedStartDate:'2027-02-01',months:1,chargedMonths:0,bills:[],fundingReady:false,canCancel:true}],canRequestSegment:false,blockers:['已有待办理的启用预约']};
before(async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import {SegmentedOrder} from '/src/luxury/segmented-order';import {SegmentedFinance} from '/src/luxury/segmented-finance';import {SceneEarlyFinance} from '/src/luxury/scene-early-finance';import {SegmentResponsibility} from '/src/luxury/segment-responsibility';import {ElectronicExitPanel} from '/src/electronic-exit-ui';
 import {MaincarMonthlyMileage} from '/src/order-business-monthly';
 api.setSession({user:{id:'staff',role:location.search==='?monthly'?'OPERATIONS':'FINANCE',username:'synthetic',permissions:['*']},csrfToken:'synthetic'});
 const meter=<MaincarMonthlyMileage account={{periods:[],billingPolicy:location.search?'MAINCAR_30D_PREPAID_V1':undefined,monthlyAllowanceKm:1500,excessPriceAmount:1500}}/>;
 createRoot(document.getElementById('root')).render(location.search?<><SegmentedOrder orderId="o" refreshKey={0}/>{meter}</>:<><SegmentedOrder orderId="o" refreshKey={0}/>{meter}<SegmentedFinance orderId="o" refreshKey={0} disabled={false}/><SceneEarlyFinance orderId="o" bookingId="scene" disabled={false}/><SegmentResponsibility orderId="o" segmentId="returned" disabled={false}/><ElectronicExitPanel orderId="o" kind="termination" segmented after={async()=>{}}/></>);`;
 const result=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'segmented-ui',resolveId:id=>id==='virtual:segmented.tsx'?id:undefined,load:id=>id==='virtual:segmented.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:segmented.tsx'}}});output=((Array.isArray(result)?result[0]:result) as any).output;
 browser=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
});
after(async()=>{await browser?.close();});
test('monthly approval rereads actual custody and only the completed handover shows paused',async()=>{
 const page=await browser.newPage(),writes:any[]=[],errors:string[]=[];
 let approved=false,returned=false;
 page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
 const day=86400000;
 try{
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());assert.equal(url.origin,'https://monthly.test');
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/'+output.find(v=>v.isEntry).fileName+'"></script>'});
   const asset=output.find(v=>'/'+v.fileName===url.pathname);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source});
   if(req.method()==='POST'){
    assert.equal(url.pathname,'/api/admin/luxury/subscriptions/o/segments/s/approve-pause');
    writes.push(req.postDataJSON());approved=true;return route.fulfill({json:{id:'s'}});
   }
   assert.equal(url.pathname,'/api/admin/luxury/subscriptions/o');
   const segment={...annual.segments[0],revision:approved?3:2,status:returned?'RETURNED':'ACTIVE',canCancel:false,canApprovePause:!approved,availableActions:approved?[]:['APPROVE_PAUSE'],
    deliveryHandoverId:'delivery',actualDeliveryAt:annual.contractEffectiveAt,returnRequestedAt:'2026-12-09T00:00:00Z',requestedReturnDate:'2026-12-11',pauseApprovedAt:approved?'2026-12-10T00:00:00Z':null,actualReturnAt:returned?'2026-12-11T00:00:00Z':null};
   return route.fulfill({json:{...annual,status:returned?'PAUSED':'ACTIVE',billingPolicy:'MAINCAR_30D_PREPAID_V1',availableMonths:6,remainingMonths:170/30,usedMonths:10/30,
    monthlyUse:{status:returned?'PAUSED':'ACTIVE',startedAt:annual.contractEffectiveAt,validUntil:annual.validUntil,startedMonths:1,usedMs:day*10,remainingMs:day*170,currentMonthRemainingMs:day*20,expiredMs:0},
    monthlyPayment:{requiredSequence:null,requiredAmount:0,nextDueAt:null,prepaidRemainingMs:day*20},canRequestSegment:returned,currentSegment:returned?null:segment,segments:[segment],blockers:[]}});
  });
  await page.goto('https://monthly.test/?monthly');
  await expect(page.getByText('170 天',{exact:true})).toBeVisible();
  await expect(page.getByText('20 天',{exact:true}).first()).toBeVisible();
  await expect(page.getByText(/本段租金须全部/)).toHaveCount(0);
  await expect(page.getByText(/不足月归还仍计/)).toHaveCount(0);
  await expect(page.getByText(/暂停和恢复不重置/)).toBeVisible();
  await page.getByRole('button',{name:'同意暂停申请',exact:true}).click();
  await page.getByRole('button',{name:'确认同意暂停申请'}).click();
  await expect(page.getByText(/已同意，待实际收车/)).toBeVisible();
  await expect(page.getByText('已暂停',{exact:true})).toHaveCount(0);
  assert.equal(writes.length,1);assert.equal(writes[0].revision,2);assert.ok(writes[0].idempotencyKey);
  assert.deepEqual(Object.keys(writes[0]).sort(),['idempotencyKey','revision']);
  returned=true;await page.getByRole('button',{name:'刷新本单'}).click();
  await expect(page.getByText('已暂停',{exact:true})).toBeVisible();
  await expect(page.getByText(/已同意，待实际收车/)).toHaveCount(0);
  await expect(page.getByText('170 天',{exact:true})).toBeVisible();
  approved=false;returned=false;await page.goto('https://monthly.test/?read');
  await expect(page.getByText(/申请待审批/)).toBeVisible();
  await expect(page.getByRole('button',{name:'同意暂停申请',exact:true})).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('annual and early-return work remain scoped to the current order with visible locked amounts',async()=>{
 const page=await browser.newPage();try{await page.route('**/*',route=>{const req=route.request(),url=new URL(req.url());assert.equal(url.origin,'http://segmented.test');assert.equal(req.method(),'GET');if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/'+output.find(v=>v.isEntry).fileName+'"></script>'});const asset=output.find(v=>'/'+v.fileName===url.pathname);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source});
  if(url.pathname==='/api/admin/luxury/subscriptions/o')return route.fulfill({json:annual});
  if(url.pathname.endsWith('/finance'))return route.fulfill({json:{orderId:'o',revision:1,financials:{paidRentAmount:2000000,paidMonths:1,minimumUnpaidMonths:2,minimumShortfallAmount:4000000,depositAvailableAmount:4000000},settlements:[],previewBlockers:[],closure:{terminal:true,orderStatus:'SETTLING',blockers:['COMPENSATION_PENDING']}}});
  if(url.pathname.endsWith('/early-return-finance'))return route.fulfill({json:{orderId:'o',bookingId:'scene',revision:2,sourceHash:'a'.repeat(64),confirmed:{confirmedDays:5,dailyUpgradeFen:20000,confirmedTransportFen:10000,confirmedTotalFen:190000,actualStartAt:1796054400000,actualReturnAt:1796140800000},settlement:null,canPropose:true}});
  if(url.pathname.endsWith('/responsibility'))return route.fulfill({json:{id:'returned',orderId:'o',segmentId:'returned',revision:3,sourceHash:'b'.repeat(64),reason:'PROVIDER_FAULT',actualDeliveryAt:'2027-01-01T00:00:00Z',actualReturnAt:'2027-01-15T00:00:00Z',startedMonths:1,bills:[{id:'bill',amount:2000000,sequence:1}],settlement:null,canPropose:true}});
  if(url.pathname.endsWith('/termination'))return route.fulfill({json:{orderId:'o',orderRevision:1,sourceHash:'c'.repeat(64),canPropose:true,blockers:[],case:null,settlementSource:null}});
  throw Error('unexpected '+url.pathname);
 });await page.goto('http://segmented.test');await expect(page.getByRole('heading',{name:'年度资格与分段用车'})).toBeVisible();await expect(page.getByText('第 2 段 · 取消待核实成本')).toBeVisible();await expect(page.getByRole('heading',{name:'年度订阅结算与保证金'})).toBeVisible();await expect(page.getByText('冲抵前最低承诺差额',{exact:true})).toBeVisible();await expect(page.getByText('补偿尚未全部到账或核验',{exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'场景提前归还费用核定'})).toBeVisible();await expect(page.getByRole('button',{name:'读取结算预览'})).toBeVisible();assert.ok(!(await page.locator('body').innerText()).includes('季度'));await expect(page.getByRole('button',{name:'核对车辆并确认预约'})).toHaveCount(0);await page.getByRole('button',{name:'拟定本段责任退补',exact:true}).click();await expect(page.getByLabel('核定计费月数',{exact:true})).toHaveValue('');await expect(page.getByLabel('第 1 期减免中计入最低付费承诺（元）',{exact:true})).toHaveValue('');await expect(page.getByLabel('应付客户补偿（元）',{exact:true})).toHaveValue('');await expect(page.getByRole('link',{name:'前往年度结算、押金冲抵与退补'})).toHaveAttribute('href','#orders?record=o&view=funds');await expect(page.getByText(/包含首段尚未交付的情形/)).toBeVisible();
 }finally{await page.close();}
});
