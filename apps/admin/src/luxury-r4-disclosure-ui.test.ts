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
 import {BlindBoxCustodyPanel} from '/src/luxury/blind-box-custody';
 api.setSession({user:{id:'staff',username:'测试运营',role:'OPERATIONS',permissions:['*']},csrfToken:'synthetic'});
 const fields=resources.find(r=>r.key==='applications').actions.find(a=>a.path==='final-plan').fields;
 const plan=<FinalPlanForm entity={{id:'a',revision:1}} review={{verification:{id:'verified',band:'A'},creditRevision:1}} fields={fields} onSubmit={async body=>{window.plan=body;}} onCancel={()=>{}}/>;
 const custody=<BlindBoxCustodyPanel orderId="box" disabled={false} write={['?rotation','?designation'].includes(location.search)} refreshKey={0}/>;
 createRoot(document.getElementById('root')).render(location.search==='?requests'?<MainCarApplicationsPage/>:['?box','?rotation','?designation'].includes(location.search)?custody:location.search==='?plan'?plan:<InventorySceneBooking id="booking" vehicleId="car-a" onChanged={()=>{}}/>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'r4-ui',resolveId:id=>id==='virtual:r4.tsx'?id:undefined,load:id=>id==='virtual:r4.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:r4.tsx'}}});
 output=((Array.isArray(built)?built[0]:built) as any).output;
 browser=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
});
after(async()=>{await browser?.close();});
const disclosure={insuranceDetails:'保险详情',insuranceReference:'披露编号',explanationReference:'接收编号'};
async function fixture(plan=false,box=false,prepaid?:'requests'|'quote'|'fixed'|'invalid'|'rotation'|'designation'|'viewDesignation'|'transfer'|'recovery'|'pausedReturn'|'retention'|'missingOwner'){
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
  if(prepaid==='fixed')Object.assign(monthly,{documentRelease:'R4',depositKind:'FIXED',depositAmount:3912356,termDepositAmounts:{3:7900023,6:3912356,12:1234488}});
  if(path.includes('/admin/luxury/maincar-requests')){
   const row={id:'new',revision:1,requestedMonths:6,status:'SUBMITTED',customerId:'c',requestedStartDate:'2031-01-01',orderReadiness:{ready:false,blockers:[]},
    offerSnapshot:{...monthly,title:'测试主驾商品',models:[],mileagePolicy:{monthlyAllowanceKm:1500}}};
   return route.fulfill({json:path.endsWith('/new')?row:{items:[row],total:1,page:1,pageSize:20}});
  }
  if(path.endsWith('/final-plan-defaults'))return route.fulfill({json:{
   applicationId:'a',revision:1,contractMode:'ELECTRONIC',source:{productId:'p',productVersionId:'pv',version:1,name:'主驾测试',hash},
   luxuryPackage:prepaid?{...monthly,requestedMonths:6}:{schema:'LUXURY_MAINCAR_SEGMENTED_V1',documentRelease:'R4',monthlyFeeAmount:3000000,months:3,minimumTermMonths:3,requestedMonths:1,depositKind:'TWO_MONTHS',depositAmount:6000000},
   values:{monthlyFeeAmount:3000000,months:prepaid?6:1,depositKind:monthly.depositKind,depositAmount:monthly.depositAmount,mileagePerMonthKm:1500,excessMileagePriceAmount:1500,energyDescription:'自费',conditions:'已核定',benefits:[],productSourceHash:hash,
    commercialTerms:{vehicleIdentification:'测试实车',customerAddress:'测试地址',handoverArrangement:'现场联系人',mainCarR4:{...disclosure,platformContact:'测试平台联系人',collectionChannel:'约定渠道'}}},missingFields:[],
  }});
  if(path.endsWith('/booking'))return route.fulfill({json:booking});
  const scope={orderId:'box',custodyId:'active',startsAt:'2031-02-01T00:00:00.000Z',endsAt:'2031-02-04T00:00:00.000Z',checkedAt:'2031-01-30T00:00:00Z',locked:false,canPay:false};
  const returning=prepaid==='designation',back={code:'B05',startsAt:scope.endsAt,endsAt:'2031-02-08T00:00:00.000Z'};
  const choice={modelId:'chosen',year:2018,label:'跨包车型',availabilityHash:'a'.repeat(64)};
  if(prepaid==='recovery'&&path.endsWith('/d1/return-allocation')){
   assert.equal(request.method(),'POST');
   writes.push(request.postDataJSON());
   return route.fulfill({json:{id:'return-one',status:'READY',revision:0}});
  }
  if((prepaid==='recovery'||prepaid==='pausedReturn')&&path.endsWith('/d1/transfers')){
   return route.fulfill({json:{...scope,designationId:'d1',version:'e'.repeat(64),nextLeg:null,nextVehicle:null,returnKind:'ORIGINAL_MODEL',
    pausedAt:prepaid==='pausedReturn'?Date.parse(scope.endsAt):undefined,
    canPrepareReturn:prepaid==='recovery'&&!writes.length,recovery:writes.length?{id:'return-one',status:'READY',startsAt:scope.endsAt,endsAt:back.endsAt}:undefined,
    steps:['ORIGINAL_RETURN','DESIGNATED_DELIVERY','DESIGNATED_RETURN'].map((leg,i)=>({leg,revision:1,plate:'沪测试'+i,
     status:'COMPLETED',handoverId:'record-'+i,actualAt:i===2?scope.endsAt:scope.startsAt}))}});
  }
  if(prepaid==='transfer'&&path.endsWith('/d1/transfers')){
   if(request.method()==='POST'){writes.push(request.postDataJSON());return route.fulfill({json:{id:'rechecked',status:'PUBLISHED'}});}
   const sent=writes.length>0;
   return route.fulfill({json:{...scope,designationId:'d1',version:'e'.repeat(64),nextLeg:sent?null:'DESIGNATED_DELIVERY',
    nextVehicle:sent?null:{model:'跨包车型',year:2018,plate:'沪测试A',vin:'SYNTHETIC-B',lessorName:'另一出租方'},
    steps:[{leg:'ORIGINAL_RETURN',handoverId:'old-car',revision:1,status:'COMPLETED',actualAt:scope.startsAt,plate:'沪测试原'},
     {leg:'DESIGNATED_DELIVERY',handoverId:'new-car',revision:sent?2:1,status:sent?'PUBLISHED':'OBJECTION_SUBMITTED',
      actualAt:scope.startsAt,plate:'沪测试A',objection:sent?null:'请更正能源记录'}],location:'合成换出点'}});}
  if(path.endsWith('/designations/d1/offers/o1/signing')){
   const signing=writes.find(w=>w.fees);
   if(request.method()==='POST')writes.push(request.postDataJSON());
   const parties=[{role:'OWNER',name:'原出租方'},{role:'ACTUAL_OWNER',name:'另一出租方'},{role:'PLATFORM',name:'测试平台'}];
   const docs=[{code:'B04',kind:'BLIND_BOX_CROSS_DESIGNATED'},{code:'B03',kind:'BLIND_BOX_DESIGNATED_LESSOR'}];
   if(returning)docs.push({code:'B05',kind:'BLIND_BOX_DESIGNATED_RETURN'});
   const saved={id:'sign-id',revision:0,ready:false,canPay:false,lines:[{key:'rent',label:'指定费',amountFen:299700},{key:'service',label:'整次服务费',amountFen:80000}].map(x=>({...x,creditor:'另一出租方',issuer:'另一出租方',refundPayer:'另一出租方',collectionAgent:'无',refundAgent:'无'})),channel:'原渠道',documents:docs.map(d=>({...d,id:null,revision:0,status:'PENDING'}))};
   return route.fulfill({json:{orderId:'box',designationId:'d1',offerId:'o1',fingerprint:'a'.repeat(64),offerRevision:0,
    receiptAt:'2031-01-30T01:02:00Z',parties,signing:signing||request.method()==='POST'?saved:null}});
  }
  if(path.endsWith('/designations/d1/offers/o1/disclosure')){
   assert.equal(request.method(),'GET');
   return route.fulfill({json:{...scope,designationId:'d1',offerId:'o1',offerHash:'c'.repeat(64),offerRevision:0,totalFen:379700,
    model:choice.label,year:choice.year,plate:'合成车牌',vin:'TEST-VEHICLE-001',condition:'合成车况',
    lessorName:'另一出租方',requiresB03:true,returnKind:returning?'PACKAGE_REDRAW':'END_SEGMENT',returnWindow:returning?back:undefined,policies:[{insurer:'测试保险',files:[{name:'本车附件'}]}],
    expiresAt:writes[0].expiresAt,receiptAt:'2031-01-30T01:02:00Z',presentedAt:'2031-01-30T01:00:00Z',
    checkedAt:'2031-01-30T01:05:00Z',fingerprint:'a'.repeat(64)}});
  }
  if(path.endsWith('/designations/d1/decline')||path.endsWith('/designations')||path.endsWith('/d1/offer')||path.endsWith('/o1/release')){
   const decline=path.endsWith('/decline');
   if(decline||!path.endsWith('/designations')){assert.equal(request.method(),'POST');writes.push(request.postDataJSON());}
   const offered=writes[0]?.previewHash,released=!!offered&&writes.some(w=>w.sourceHash);
   const offer=offered?{id:'o1',sourceHash:'c'.repeat(64),revision:released?1:0,status:released?'RELEASED':'HELD',
    expiresAt:writes[0].expiresAt,createdAt:new Date().toISOString(),returnKind:returning?'PACKAGE_REDRAW':'END_SEGMENT',returnDocument:returning?'B05':undefined,lessorName:'另一出租方',
    reason:released?writes.at(-1).reason:null,requiresB03:true,region:'INSIDE_OUTER_RING',distanceMeters:0,
    transportFen:0,totalFen:379700,canPay:false}:undefined;
   const listed=prepaid==='designation'||prepaid==='viewDesignation';
   const row={...scope,...choice,id:'d1',revision:offered?0:writes.length,status:!offered&&writes.length?'DECLINED':'REQUESTED',days:3,
    locked:!!offered&&!released,offer,
    createdAt:'2031-01-29T12:00:00Z',outboundLocation:'合成换出点',returnLocation:'合成返程点',
    fromOriginalPool:false,returnKind:returning?'PACKAGE_REDRAW':'END_SEGMENT',serviceFeeFen:80000,dailyFen:99900,designatedFeeFen:299700,subtotalFen:379700,
    reason:writes.at(-1)?.reason};
   if(prepaid==='transfer'||prepaid==='recovery'||prepaid==='pausedReturn')return route.fulfill({json:{orderId:'box',items:[{...row,locked:true,status:'CONFIRMED',revision:1,
    offer:{id:'o1',sourceHash:'c'.repeat(64),revision:1,status:'CONFIRMED',createdAt:scope.checkedAt,expiresAt:'2031-01-31T04:00:00Z',
     returnKind:prepaid!=='transfer'?'ORIGINAL_MODEL':'END_SEGMENT',lessorName:'另一出租方',requiresB03:true,region:'INSIDE_OUTER_RING',distanceMeters:0,
     transportFen:0,totalFen:379700,canPay:false}}]}});
   return route.fulfill({json:request.method()==='POST'?row:{orderId:'box',items:listed?[row]:[]}});
  }
  if((prepaid==='retention'||prepaid==='missingOwner')&&path.endsWith('/retentions')){
   const row={...scope,vin:'TEST',status:'AWAITING_SIGNATURE',revision:2,estimatedFen:8325,taskId:null,billId:null,settled:false};
   return route.fulfill({json:{items:[
    {...row,id:'b04_other',ownerName:'本次合成车辆公司',signingKind:'BLIND_BOX_CROSS_RETENTION',subscriptionOwnerName:prepaid==='retention'?'原订阅公司':''},
    {...row,id:'b04_original',ownerName:'原订阅公司'}
   ]}});
  }
  if(path.endsWith('/admin/electronic-documents/prepare')){
   assert.equal(request.method(),'POST');writes.push(request.postDataJSON());return route.fulfill({json:{taskId:'prepared'}});
  }
  if(prepaid==='rotation'&&path.endsWith('/custody'))return route.fulfill({json:{confirmed:[],items:[
   {id:'late',orderId:'box',vin:'SYNTHETIC-A',deliveredAt:'2030-12-28T00:00:00.000Z',returnedAt:'2031-01-27T03:00:00.000Z',
    segmentEndAt:scope.endsAt,rotationDueAt:'2031-01-27T00:00:00.000Z',noticeDueAt:'2031-01-24T00:00:00.000Z',rotation:null}
  ]}});
  if(path.includes('/late/rotation-settlement')){
   const result={custodyId:'late',vin:'SYNTHETIC-A',returnedAt:'2031-01-27T03:00:00.000Z',dailyFen:99900,amountFen:0,
    events:[{dueAt:Date.parse('2031-01-27T00:00:00Z'),endAt:Date.parse('2031-01-27T03:00:00Z'),
     attributableMinutes:0,excludedMinutes:180,graceMinutes:0,billableMinutes:0,amountFen:0}],
    notices:[{receivedAt:'2031-01-21T00:00:00.000Z',deadlineAt:'2031-01-27T00:00:00.000Z',exchangeAt:'2031-01-27T00:00:00.000Z',timely:true}],
    sourceHash:hash,billId:null as string|null,settled:false};
   if(request.method()==='POST'){
    const payload=request.postDataJSON();writes.push(payload);
    Object.assign(result.events[0],{attributableMinutes:180,excludedMinutes:0,graceMinutes:60,billableMinutes:120,amountFen:8325});
    result.amountFen=8325;
    if(path.endsWith('/settle')){result.settled=true;result.billId='b08';}
   }
   return route.fulfill({json:result});
  }
  if(path.endsWith('/custody'))return route.fulfill({json:{confirmed:[],items:[{id:'active',orderId:'box',vin:'TEST',deliveredAt:'2031-01-28T00:00:00Z',returnedAt:null,segmentEndAt:returning?back.endsAt:scope.endsAt,rotationDueAt:'2031-02-27T00:00:00Z',noticeDueAt:null,rotation:null}]}});
  if(path.endsWith('/active/designated-options')){
   assert.equal(request.method(),'GET');assert.equal(url.searchParams.get('days'),'3');assert.equal(url.searchParams.get('startsAt'),scope.startsAt);
   return route.fulfill({json:{...scope,items:[choice]}});
  }
  if(path.endsWith('/active/designated-preview')){
   assert.equal(request.method(),'GET');assert.equal(url.searchParams.get('modelId'),'chosen');
   assert.equal(url.searchParams.get('availabilityHash'),choice.availabilityHash);assert.equal(url.searchParams.get('distanceEvidenceId'),'proof');
   return route.fulfill({json:{...scope,kind:'R4_DESIGNATED_PREVIEW',sourceHash:'b'.repeat(64),target:{...choice,vehicleId:'next',lessorId:'other',lessorName:'另一出租方',requiresB03:true},returnPlan:returning?{kind:'PACKAGE_REDRAW',modelCount:2,startsAt:back.startsAt,endsAt:back.endsAt}:{kind:'END_SEGMENT'},
    quote:{chargeDays:3,dailyDesignatedFen:99900,designatedFeeFen:299700,serviceFeeFen:80000,transportFen:0,totalFen:379700}}});
  }
  if(path.endsWith('/maincar-offers/offer'))return route.fulfill({json:{id:'offer',vehicleIds:['car-a','car-b']}});
  if(path.endsWith('/vehicles'))return route.fulfill({json:{total:2,items:['car-a','car-b'].map(id=>({id,vin:'VIN-'+id,title:id,status:'PUBLISHED',catalogPublished:true}))}});
  if(path==='/api/admin/files')return route.fulfill({json:{id:'proof',mimeType:'application/pdf'}});
  if(path.endsWith('/booking/quote')){writes.push(request.postDataJSON());return route.fulfill({json:{id:'booking'}});}
  assert.equal(request.method(),'GET');
  return route.fulfill({json:{items:[],total:0}});
 });
 if(box)await page.clock.setFixedTime(new Date('2031-01-30T00:00:00Z'));
 await page.goto(origin+'/'+(prepaid==='requests'?'?requests#luxury-maincar-requests':(prepaid==='rotation'||prepaid==='retention'||prepaid==='missingOwner')?'?rotation':prepaid==='designation'||prepaid==='transfer'||prepaid==='recovery'||prepaid==='pausedReturn'?'?designation':box?'?box':plan?'?plan':''));
 return {page,writes,errors};
}
test('main-car prepayment separates selected time, first rent, pause and minimum on request details',async()=>{
 const {page,errors}=await fixture(false,false,'requests');try{
  await page.getByRole('button',{name:'查看申请'}).click();
  const terms=page.getByLabel('按月预付规则');
  for(const t of ['6 个月','180 天','首月租金','30,000.00','实际收车','剩余','12 个月','最低付费 3 个月'])await expect(terms).toContainText(t);
  await expect(page.getByText('本次用车月数')).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('monthly proposal submits the contract length while first rent stays read-only and excludes old R4 fields',async()=>{
 const {page,errors}=await fixture(true,false,'quote');try{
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
test('electronic main-car form keeps the selected fixed deposit through an operator refresh and proposal',async()=>{
 const {page,errors}=await fixture(true,false,'fixed');try{
  await expect(page.getByLabel('按月预付规则')).toContainText('39,123.56');
  await expect(page.getByText('履约保证金按申请时所选周期锁定，暂停期间保留。')).toBeVisible();
  await expect(page.getByLabel('按月预付规则')).toContainText(/首期合计.*69,123\.56/);
  await expect(page.getByLabel('信用核验规则版本')).toHaveCount(1);
  await expect(page.getByLabel('押金规则版本')).toHaveCount(0);
  const deposit=page.getByLabel('履约保证金（元）');
  await expect(deposit).toHaveValue('39123.56');await expect(deposit).not.toBeEditable();
  const labels=await page.locator('.form-grid .field label').allTextContents();
  const fee=labels.findIndex(v=>v.includes('每月订阅费'));
  assert.ok(fee>=0);assert.match(labels[fee+1],/履约保证金/);
  await expect(page.getByText(/两个锁定主驾月费/)).toHaveCount(0);
  await page.getByLabel(/约定退款主体/).fill('测试退款主体');
  await page.getByLabel(/计划交付日期/).fill('2031-01-01');
  await Promise.all([
   page.waitForResponse(r=>r.url().endsWith('/final-plan-defaults')),
   page.getByRole('button',{name:/重新读取产品/}).click(),
  ]);
  await expect(deposit).toHaveValue('39123.56');
  await page.getByRole('button',{name:'生成待审方案'}).click();
  const body=await page.evaluate(()=>(window as any).plan);
  assert.equal(body.months,6);assert.equal(body.monthlyFeeAmount,3000000);assert.equal(body.depositAmount,3912356);
  assert.equal(body.commercialTerms.mainCarR4.refundPayer,'测试退款主体');assert.equal('agreedFeeComponents' in body,false);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('monthly quote cannot proceed without an authoritative first month amount',async()=>{
 const {page,errors}=await fixture(true,false,'invalid');try{
  await expect(page.getByText(/首月租金/)).toBeVisible();
  await expect(page.getByRole('button',{name:'生成待审方案'})).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('retention uses the archived supplier, selects the correct task kind and blocks incomplete cross-lessor quotes',async()=>{
 for(const variant of ['retention','missingOwner'] as const){
  const {page,writes,errors}=await fixture(false,true,variant);
  try{
   if(variant==='missingOwner'){
    await expect(page.getByText('本单留用资料待重新读取')).toBeVisible();
    await expect(page.getByRole('button',{name:'准备四方签署'})).toHaveCount(0);
    assert.deepEqual(writes,[]);
   }else{
    const table=page.getByRole('table',{name:'原车留用确认单（B04）'});
    await expect(table).toContainText('订阅出租方 · 原订阅公司');
    await expect(table).toContainText('实际出租方 · 本次合成车辆公司');
    assert.deepEqual(writes,[]);
    for(const [i,label] of ['准备四方签署','准备三方签署'].entries()){
     await table.getByRole('button',{name:label}).click();
     await expect.poll(()=>writes.length).toBe(i+1);
     const id=i?'b04_original':'b04_other';
     assert.deepEqual(writes[i],{kind:i?'VEHICLE_SWAP':'BLIND_BOX_CROSS_RETENTION',resourceId:id,revision:2,idempotencyKey:'b04-prepare:'+id+':2'});
    }
   }
   assert.deepEqual(errors,[]);
  }finally{await page.close();}
 }
});
test('B08 shows on returned VINs and only submits the current reviewed evidence after an explicit preview',async()=>{
 const {page,writes,errors}=await fixture(false,true,'rotation');try{
  await page.getByRole('button',{name:'核算轮换超期'}).click();
  const panel=page.getByRole('region',{name:'轮换超期核算'});
  await expect(panel).toContainText('SYNTHETIC-A');
  await expect(panel).toContainText('通知已提前送达（至少 72 小时）');
  await expect(panel.getByRole('button',{name:'确认出账'})).toHaveCount(0);
  await panel.getByRole('button',{name:'添加时段'}).click();
  await panel.getByLabel('时段性质').selectOption('CUSTOMER');
  await panel.getByLabel('核验说明').fill('测试归责');
  await panel.getByLabel('时段凭据').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await panel.getByRole('button',{name:'试算超期费'}).click();
  await expect(panel).toContainText('83.25');
  await panel.getByLabel('核验说明').fill('补充归责证据');
  await expect(panel.getByRole('button',{name:'确认出账'})).toHaveCount(0);
  await panel.getByRole('button',{name:'试算超期费'}).click();
  const submit=panel.getByRole('button',{name:'确认出账'});
  await expect(submit).toBeDisabled();
  await panel.getByRole('checkbox',{name:/已核对/}).check();
  await submit.click();
  await expect(panel).toContainText('已出账');
  assert.equal(writes.length,3);
  assert.deepEqual(writes[2],{intervals:[{kind:'CUSTOMER',reason:'补充归责证据',evidenceFileId:'proof',startsAt:'2031-01-27T00:00:00.000Z',
   endsAt:'2031-01-27T03:00:00.000Z'}],confirmed:true,sourceHash:'a'.repeat(64)});
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('R4 B04 precheck works before the 30-day rotation and does not lock, sign or charge',async()=>{
 const {page,errors,writes}=await fixture(false,true);try{
  await page.getByRole('button',{name:'指定换用预核验'}).click();
  await page.getByLabel('换出时间（北京时间）').fill('2031-02-01T08:00');
  await page.getByLabel('换用天数').fill('3');
  await page.getByRole('button',{name:'核对往返车源'}).click();
  await page.getByLabel('可指定车型').selectOption({index:1});
  await page.getByLabel('本次运距依据').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await page.getByRole('button',{name:'核验费用与返程'}).click();
  const result=page.getByRole('region',{name:'指定换用试算结果'});
  await expect(result).toContainText('3,797.00');
  await expect(result).toContainText('B03');
  await expect(result).toContainText('本段结束');
  await expect(result).toContainText('未锁车');
  await page.getByLabel('换用天数').fill('4');
  await expect(result).toHaveCount(0);
  await expect(page.getByLabel('可指定车型')).toHaveCount(0);
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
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
test('R4 designated request opens its exact order, period and model. A decline requires a customer-visible reason',async()=>{
 const {page,errors,writes}=await fixture(false,true,'designation');try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await expect(panel).toContainText('合成换出点');await expect(panel).toContainText('合成返程点');
  await expect(panel).toContainText('跨套餐');await expect(panel).toContainText('跨包车型');
  await panel.getByRole('button',{name:'办理申请'}).click();
  await expect(panel.getByLabel('换出时间（北京时间）')).toHaveValue('2031-02-01T08:00');
  await expect(panel.getByLabel('换出时间（北京时间）')).toHaveAttribute('readonly','');
  await expect(panel.getByLabel('换用天数')).toHaveValue('3');
  await expect(panel.getByLabel('可指定车型')).toHaveValue('a'.repeat(64));
  await expect(panel.getByLabel('可指定车型')).toBeDisabled();
  await panel.getByRole('button',{name:'无法安排'}).click();
  await expect(panel.getByRole('button',{name:'确认退回'})).toBeDisabled();
  await panel.getByLabel('告知客户的原因').fill('交接时段无法安排，请调整时间');
  await panel.getByRole('button',{name:'确认退回'}).click();
  await expect(panel).toContainText('已退回');
  assert.deepEqual(writes,[{revision:0,reason:'交接时段无法安排，请调整时间'}]);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('a reviewed request holds only after explicit staff action and can be released without a decline or bill',async()=>{
 const {page,errors,writes}=await fixture(false,true,'designation');try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await panel.getByRole('button',{name:'办理申请'}).click();
  await panel.getByLabel('本次运距依据').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await panel.getByRole('button',{name:'核验费用与返程'}).click();
  const time=panel.getByLabel('预留截止（北京时间）'),submit=panel.getByRole('button',{name:'预留车源并展示费用'});
  await time.fill('2031-02-01T08:01');await expect(submit).toBeDisabled();
  await time.fill('2031-02-01T07:55');assert.equal(writes.length,0);
  await submit.click();
  await expect(panel).toContainText('车源已预留');await expect(panel).toContainText('另一出租方');
  await expect(panel).toContainText('2031-02-01 07:55');await expect(panel).toContainText('跨出租方');
  assert.equal(writes[0].previewHash,'b'.repeat(64));assert.equal(writes[0].expiresAt,'2031-01-31T23:55:00.000Z');
  assert.equal(writes[0].distanceEvidenceId,'proof');assert.ok(writes[0].idempotencyKey);assert.ok(!('totalFen' in writes[0]));
  await panel.getByRole('button',{name:'核对签前资料'}).click();
  await expect(panel).toContainText('TEST-VEHICLE-001',{timeout:2500});await expect(panel).toContainText('合成车况');
  await expect(panel).toContainText('客户已查收');await expect(panel).toContainText('2031-01-30 09:02');
  await expect(panel).toContainText('保单 1 份');assert.equal(writes.length,1);
  const save=panel.getByRole('button',{name:'确认签署条件'});
  await expect(save).toBeDisabled();await expect(panel.getByLabel('运输费债权人')).toHaveCount(0);
  for(const label of ['指定费','服务费']){
   await panel.getByLabel(label+'债权人').selectOption('ACTUAL_OWNER');
   await panel.getByLabel(label+'开票方').selectOption('ACTUAL_OWNER');
   await panel.getByLabel(label+'退款方').selectOption('ACTUAL_OWNER');
  }
  await panel.getByLabel('指定费代收').selectOption('PLATFORM');
  await expect(panel.getByLabel('授权截止（北京时间）')).toBeVisible();await expect(save).toBeDisabled();
  await panel.getByLabel('指定费代收').selectOption('DIRECT');
  await panel.getByLabel('已核对收退及开票安排').check();
  await save.click();
  await expect(panel.getByRole('button',{name:'生成 B04 指定换用确认单'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'生成 B03 指定换用跨出租方确认单'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'生成 B05 返程与恢复保障'})).toBeVisible();
  await expect(panel).toContainText('2031-02-08 08:00');
  assert.equal(writes[1].fees.rent.creditor,'ACTUAL_OWNER');assert.equal(writes[1].fees.transport,null);
  assert.equal(writes[1].authorizationEndsAt,null);assert.ok(!('totalFen' in writes[1]));
  await panel.getByRole('button',{name:'释放预留'}).click();
  await expect(panel).not.toContainText('TEST-VEHICLE-001');
  await expect(panel.getByRole('button',{name:'确认释放'})).toBeDisabled();
  await panel.getByLabel('告知客户的原因').fill('车辆整备，稍后重新核对');
  await panel.getByRole('button',{name:'确认释放'}).click();
  await expect(panel).toContainText('预留已释放');await expect(panel.getByRole('button',{name:'办理申请'})).toBeVisible();
  assert.deepEqual(writes[2],{revision:0,sourceHash:'c'.repeat(64),reason:'车辆整备，稍后重新核对'});
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('a confirmed direct pause shows the receipt, never prompts staff to arrange another car',async()=>{
 const {page,writes,errors}=await fixture(false,true,'pausedReturn');
 try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await expect(panel).toContainText('指定车已收回 · 暂停已生效');
  await expect(panel).not.toContainText('待办理返程');
  await expect(panel.getByRole('button',{name:'安排返程配车'})).toHaveCount(0);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('return allocation uses the live exchange version and disappears on a successful refresh',async()=>{
 const {page,writes,errors}=await fixture(false,true,'recovery');
 try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await panel.getByRole('button',{name:'安排返程配车'}).click();
  await expect(page.getByText(/原套餐内优先安排原车型/)).toBeVisible();
  assert.equal(writes.length,0);
  await page.getByRole('button',{name:'确认安排返程'}).click();
  await expect(panel).toContainText('返程待客户办理');
  assert.equal(writes.length,1);
  assert.equal(writes[0].version,'e'.repeat(64));
  assert.ok(writes[0].idempotencyKey);
  assert.deepEqual(Object.keys(writes[0]).sort(),['idempotencyKey','version']);
  await expect(panel.getByRole('button',{name:'安排返程配车'})).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('staff see actual handoffs in place, resolve an objection against its own revision, and do not mark it delivered',async()=>{
 const {page,writes,errors}=await fixture(false,true,'transfer');try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await expect(panel).toContainText('请更正能源记录');
  await expect(panel).not.toContainText('原车仍在用');
  await expect(panel).toContainText('沪测试A');
  await expect(panel.getByRole('link',{name:/原车收回/})).toHaveAttribute('href','#handovers?record=old-car');
  await panel.getByRole('button',{name:'更正指定车交付'}).click();
  await expect(page.getByLabel('现场交接地点')).toHaveValue('合成换出点');
  await page.getByLabel('实际交接时间（北京时间）').fill('2031-02-01T08:05');
  await page.getByLabel('实际仪表里程（公里）').fill('651');
  await page.getByLabel('交接人及所属单位').fill('现场交接人 · 另一出租方');
  await page.getByLabel('能源读数').fill('70%');
  await page.getByLabel('内外观、功能与损伤').fill('旧伤见照片');
  await page.getByLabel('钥匙、证件与附件').fill('已逐项核验');
  await page.getByLabel('交接意见及待查事项').fill('当面更正');
  await page.getByLabel('现场照片或交接凭证').setInputFiles({name:'record.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic')});
  await expect(page.getByText('record.pdf')).toBeVisible();
  await expect(page.getByLabel('能源读数')).toHaveValue('70%');
  await page.getByLabel('已核实本次交接权限').check();
  await page.getByLabel('已核实驾驶资格及保险披露').check();
  await page.getByRole('button',{name:'提交更正凭据'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  assert.equal(writes[0].actualAt,'2031-02-01T00:05:00.000Z');
  assert.equal(writes[0].previousRevision,1);
  assert.equal(writes[0].version,'e'.repeat(64));
  assert.equal(writes[0].leg,'DESIGNATED_DELIVERY');
  assert.equal(writes[0].energy,'70%');
  assert.ok(writes[0].idempotencyKey&&!('vehicleId' in writes[0]));
  await expect(panel).toContainText('待客户核对');
  await expect(panel.getByRole('button',{name:'完成指定车交付'})).toHaveCount(0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('customer designation cannot be processed with only order read access',async()=>{
 const {page,errors,writes}=await fixture(false,true,'viewDesignation');try{
  const panel=page.getByRole('region',{name:'客户指定换车申请'});
  await expect(panel).toContainText('合成换出点');
  await expect(panel.getByRole('button',{name:'无法安排'})).toHaveCount(0);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
