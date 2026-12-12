import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';
let browser:Browser,output:any[];
before(async()=>{
 const entry=`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import {FinalPlanForm} from '/src/final-plan-form';
 import {MainCarApplicationsPage} from '/src/luxury/applications';
 import {resources} from '/src/resources';
 import {InventorySceneBooking} from '/src/luxury/scene-bookings';
 api.setSession({user:{id:'staff',username:'测试运营',role:'OPERATIONS',permissions:['*']},csrfToken:'synthetic'});
 const fields=resources.find(r=>r.key==='applications').actions.find(a=>a.path==='final-plan').fields;
 const plan=<FinalPlanForm entity={{id:'a',revision:1}} review={{verification:{id:'verified',band:'A'},creditRevision:1}} fields={fields} onSubmit={async body=>{window.plan=body;}} onCancel={()=>{}}/>;
 createRoot(document.getElementById('root')).render(location.search==='?requests'?<MainCarApplicationsPage/>:location.search==='?plan'?plan:<InventorySceneBooking id="booking" vehicleId="car-a" onChanged={()=>{}}/>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'r4-ui',resolveId:id=>id==='virtual:r4.tsx'?id:undefined,load:id=>id==='virtual:r4.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:r4.tsx'}}});
 output=((Array.isArray(built)?built[0]:built) as any).output;
 browser=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
});
after(async()=>{await browser?.close();});
const disclosure={insuranceDetails:'保险详情',insuranceReference:'披露编号',explanationReference:'接收编号'};
async function fixture(plan=false,prepaid?:'requests'|'quote'|'invalid'){
 const page=await browser.newPage(),writes:any[]=[],errors:string[]=[];
 page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
 const origin='https://disclosure.test',hash='a'.repeat(64);
 const booking={id:'booking',orderId:'order',documentRelease:'R4',revision:4,reason:'CUSTOMER_SCENE',status:'DRAFT',sceneOfferVersionId:'offer',
  startAt:'2031-02-01T00:00:00Z',endAt:'2031-02-05T00:00:00Z',serviceEndAt:'2031-02-05T00:00:00Z',
  quote:{id:'prior',status:'PUBLISHED',expiresAt:'2031-01-31T00:00:00Z',vehicles:[{vehicleId:'car-a',role:'OUTBOUND'}],r4Disclosure:disclosure}};
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  assert.equal(url.origin,origin);
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div><script type="module" src="/'+output.find(v=>v.isEntry).fileName+'"></script>'});
  const asset=output.find(v=>'/'+v.fileName===path);
  if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source});
  const monthly={schema:'LUXURY_MAINCAR_SEGMENTED_V1',billingPolicy:'MAINCAR_30D_PREPAID_V1',firstMonthRentFen:prepaid==='invalid'?undefined:3000000,monthlyFeeAmount:3000000,months:6,minimumSegmentMonths:0,minimumTermMonths:3,depositKind:'TWO_MONTHS',depositAmount:6000000,termMonthlyFees:{3:3600000,6:3000000,12:2900000},monthlyTermsText:'本单按签约时确认的补充约定办理。'};
  if(path.includes('/admin/luxury/maincar-requests')){
   const row={id:'new',revision:1,requestedMonths:6,status:'SUBMITTED',customerId:'c',requestedStartDate:'2031-01-01',orderReadiness:{ready:false,blockers:[]},
    offerSnapshot:{...monthly,title:'测试主驾商品',models:[],mileagePolicy:{monthlyAllowanceKm:1500}}};
   return route.fulfill({json:path.endsWith('/new')?row:{items:[row],total:1,page:1,pageSize:20}});
  }
  if(path.endsWith('/final-plan-defaults'))return route.fulfill({json:{
   applicationId:'a',revision:1,contractMode:'ELECTRONIC',source:{productId:'p',productVersionId:'pv',version:1,name:'主驾测试',hash},
   luxuryPackage:prepaid?{...monthly,requestedMonths:6}:{schema:'LUXURY_MAINCAR_SEGMENTED_V1',documentRelease:'R4',monthlyFeeAmount:3000000,months:3,minimumTermMonths:3,requestedMonths:1,depositKind:'TWO_MONTHS',depositAmount:6000000},
   values:{monthlyFeeAmount:3000000,months:prepaid?6:1,depositKind:'TWO_MONTHS',depositAmount:6000000,mileagePerMonthKm:1500,excessMileagePriceAmount:1500,energyDescription:'自费',conditions:'已核定',benefits:[],productSourceHash:hash,
    commercialTerms:{vehicleIdentification:'测试实车',customerAddress:'测试地址',handoverArrangement:'现场联系人',mainCarR4:{...disclosure,platformContact:'测试平台联系人',collectionChannel:'约定渠道'}}},missingFields:[],
  }});
  if(path.endsWith('/booking'))return route.fulfill({json:booking});
  if(path.endsWith('/maincar-offers/offer'))return route.fulfill({json:{id:'offer',vehicleIds:['car-a','car-b']}});
  if(path.endsWith('/vehicles'))return route.fulfill({json:{total:2,items:['car-a','car-b'].map(id=>({id,vin:'VIN-'+id,title:id,status:'PUBLISHED',catalogPublished:true}))}});
  if(path==='/api/admin/files')return route.fulfill({json:{id:'proof',mimeType:'application/pdf'}});
  if(path.endsWith('/booking/quote')){writes.push(request.postDataJSON());return route.fulfill({json:{id:'booking'}});}
  assert.equal(request.method(),'GET');
  return route.fulfill({json:{items:[],total:0}});
 });
 await page.goto(origin+'/'+(prepaid==='requests'?'?requests#luxury-maincar-requests':plan?'?plan':''));
 return {page,writes,errors};
}
test('main-car prepayment separates selected time, first rent, pause and minimum on request details',async()=>{
 const {page,errors}=await fixture(false,'requests');try{
  await page.getByRole('button',{name:'查看申请'}).click();
  const terms=page.getByLabel('按月预付规则');
  for(const t of ['6 个月','180 天','首月租金','30,000.00','实际收车','剩余','12 个月','最低付费 3 个月'])await expect(terms).toContainText(t);
  await expect(page.getByText('本次用车月数')).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('monthly proposal submits the contract length while first rent stays read-only and excludes old R4 fields',async()=>{
 const {page,errors}=await fixture(true,'quote');try{
  await expect(page.getByLabel('按月预付规则')).toContainText('首月租金');
  await page.getByText('查看本单月付特别约定').click();
  await expect(page.getByText('本单按签约时确认的补充约定办理。')).toBeVisible();
  await expect(page.getByLabel('订阅周期（月）')).toHaveValue('6');
  await expect(page.getByLabel('订阅周期（月）')).not.toBeEditable();
  await expect(page.getByLabel(/平台联系人及联系渠道/)).toHaveCount(0);
  await page.getByLabel(/计划交付日期/).fill('2031-01-01');
  await page.getByRole('button',{name:'生成待审方案'}).click();
  const body=await page.evaluate(()=>(window as any).plan);
  assert.equal(body.months,6);assert.equal(body.monthlyFeeAmount,3000000);assert.equal(body.depositAmount,6000000);
  assert.equal('mainCarR4' in body.commercialTerms,false);assert.equal('firstMonthRentFen' in body,false);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('monthly quote cannot proceed without an authoritative first month amount',async()=>{
 const {page,errors}=await fixture(true,'invalid');try{
  await expect(page.getByText(/首月租金/)).toBeVisible();
  await expect(page.getByRole('button',{name:'生成待审方案'})).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('R4 electronic final plan uses the actual application form and skips EV fee inputs',async()=>{
 const {page,errors}=await fixture(true);try{
  await expect(page.getByLabel(/平台联系人及联系渠道/)).toHaveValue('测试平台联系人');
  await expect(page.getByLabel(/约定基础使用费/)).toHaveCount(0);
  await page.getByLabel(/约定退款主体/).fill('测试退款主体');
  await page.getByLabel(/计划交付日期/).fill('2031-01-01');
  await page.getByRole('button',{name:'生成待审方案'}).click();
  const body=await page.evaluate(()=>(window as any).plan);
  assert.deepEqual(body.commercialTerms.mainCarR4,{...disclosure,platformContact:'测试平台联系人',collectionChannel:'约定渠道',refundPayer:'测试退款主体'});
  assert.equal(body.depositAmount,6000000);assert.equal(body.months,1);assert.equal('agreedFeeComponents' in body,false);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('R4 scene quote reuses the outbound vehicle facts and never carries them to a different VIN',async()=>{
 const {page,writes,errors}=await fixture();try{
  const insurance=page.getByLabel('实际保险保障与限制');
  await expect(insurance).toHaveValue('保险详情');
  await page.getByLabel('场景实车与 VIN').selectOption('car-b');
  await expect(insurance).toHaveValue('');
  await insurance.fill('第二台车保险');
  await page.getByLabel('保险披露材料编号').fill('新披露编号');
  await page.getByLabel('重点条款说明及接收记录编号').fill('新接收编号');
  await page.getByLabel('交接区域').selectOption('INSIDE_OUTER_RING');
  await page.getByLabel('核定运距（米）').fill('0');
  await page.getByLabel('报价截止').fill('2031-01-28T08:00');
  await page.getByLabel('本次运距依据').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await expect(page.getByText('fixture.pdf')).toBeVisible();
  await page.getByRole('button',{name:'发布完整报价'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  assert.equal(writes[0].sceneVehicleId,'car-b');
  assert.deepEqual(writes[0].r4Disclosure,{insuranceDetails:'第二台车保险',insuranceReference:'新披露编号',explanationReference:'新接收编号'});
  assert.ok(writes[0].idempotencyKey);assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
