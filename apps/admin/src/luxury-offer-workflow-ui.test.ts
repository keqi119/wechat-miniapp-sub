import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';

let browser:Browser;
let output:{fileName:string;isEntry?:boolean;code?:string;source?:string}[];
const source={id:'v1',productId:'p1',version:3,configurationVersion:3,name:'合成豪车定价',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',publishedBy:'price-reviewer',publishedAt:'2026-12-01',monthlyFeeAmount:3000000,excessMileagePriceAmount:1500,months:3,mileagePerMonthKm:1500,modelDefinitionIds:['m1'],vehicleIds:[],scarceVehicle:true};
const draft={id:'o1',offerId:'o1-family',version:2,revision:4,title:'合成主驾商品',status:'DRAFT',description:'合成主驾商品说明',category:'BUSINESS',yearMin:2026,yearMax:2026,conditionStandard:'合成车况承诺',productVersionId:source.id,modelDefinitionIds:['m1'],vehicleIds:['c1','c2'],policyDraft:{commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false},specialRestrictions:'无',monthlyPolicyDocumentId:'monthly',scenePolicyDocumentId:'scene'}};
const documents=[{id:'monthly',type:'usage-policy-luxury-maincar-monthly-v2',title:'月度里程合成规则'},{id:'scene',type:'luxury-scene-policy-v2',title:'场景服务合成规则'}].map(row=>({...row,status:'PUBLISHED',version:1,confirmedBy:'rule-reviewer',confirmedAt:'2026-12-01'}));
const cars=[{id:'c1',title:'合成实车甲',modelDefinitionId:'m1',revision:1},{id:'c2',title:'合成实车乙',modelDefinitionId:'m1',revision:1}];
const model={id:'m1',brand:'合成品牌',name:'合成车型',modelYear:2026};
const sceneModel={id:'m2',brand:'场景品牌',name:'备用车型',modelYear:2025};
type Check={offerVersionId:string;revision:number;latest:boolean;canPublish:boolean;independentReviewer:boolean;sourceBlockers:{code:string;message:string}[];vehicles:{id:string;blockers:{code:string;message:string}[]}[]};

before(async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import * as productPages from '/src/luxury/products';api.setSession({user:{id:'staff',username:'synthetic',role:'OPERATIONS',permissions:location.hash==='#read-only'?['luxury.read','products.read','model-definitions.read','vehicles.read','legal-documents.read']:['*']},csrfToken:'synthetic'});const scope=location.hash==='#scoped';const Scoped=productPages.Products;const Page=productPages.MainCarProductsPage;createRoot(document.getElementById('root')).render(scope&&Scoped?<Scoped embedded productId="p1" sourceVersionId="v1" create={true}/>:<Page/>);`;
 const result=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'offer-workflow-test',resolveId:id=>id==='virtual:offer-workflow.tsx'?id:undefined,load:id=>id==='virtual:offer-workflow.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:offer-workflow.tsx'}}});
 output=((Array.isArray(result)?result[0]:result) as {output:typeof output}).output;
 browser=await chromium.launch({headless:true}).catch((error:Error)=>{if(!error.message.includes("Executable doesn't exist"))throw error;return chromium.launch({channel:'chrome',headless:true});});
});
after(async()=>{await browser?.close();});

async function fixture(scoped=false,{tiered=false,readOnly=false,status='DRAFT',delayVoidReadback=false}={}){
 const page=await browser.newPage(),posts:{path:string;body:Record<string,unknown>}[]=[];
 page.setDefaultTimeout(4000);
 let checks:Check={offerVersionId:draft.id,revision:draft.revision,latest:true,canPublish:true,independentReviewer:false,sourceBlockers:[],vehicles:cars.map(({id})=>({id,blockers:[]}))};
 const price={...source,revision:7,termMonthlyFees:{3:3000000,6:2900000,12:2800000},termDepositAmounts:{3:6000000,6:5800000,12:5600000}};
 const plan={productId:'p1',productVersionId:'v1',priceVersion:3,priceStatus:'PUBLISHED',revision:price.revision,
  baseId:'o1',baseVersion:2,baseRevision:draft.revision,baseStatus:'DRAFT',title:draft.title,visible:true,append:false,
  stockMode:'SELECTED',skipped:[],termMonthlyFees:price.termMonthlyFees,termDepositAmounts:price.termDepositAmounts,
  vehicles:cars.map(c=>({...c,action:'CREATE',blockers:[] as {code:string;message:string}[]})),blockers:[],
  sceneModels:[],allowedModels:null,documents:['合成规则'],conditionStandard:draft.conditionStandard,canPublish:true,planHash:'e'.repeat(64)};
 let current={...draft,status};
 let publishCheckReads=0;
 let deferVoid=delayVoidReadback;
 const patchChecks=(patch:Partial<Check>)=>{checks={...checks,...patch};};
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  assert.equal(url.origin,'https://luxury-offer-workflow.test');
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/'+output.find(row=>row.isEntry)!.fileName+'"></script>'});
  const asset=output.find(row=>'/'+row.fileName===path);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source||''});
  if(req.method()==='POST'){
   const body=req.postDataJSON();posts.push({path,body});
   if(tiered&&path==='/api/admin/luxury/maincar-releases/v1'){
    current={...current,status:'PUBLISHED',revision:5};
    return route.fulfill({json:{id:current.id,productId:'p1',productVersionId:'v1',version:2,stockMode:'SELECTED',stockCount:2,planHash:plan.planHash}});
   }
   if(path==='/api/admin/luxury/maincar-offers'){
    current={...draft,...body,id:'o1',revision:0,version:1};
    checks={...checks,revision:0,independentReviewer:false};
   }else if(path==='/api/admin/luxury/maincar-offers/o1/publish')current={...current,revision:5,status:'PUBLISHED'};
   else if(path==='/api/admin/luxury/maincar-offers/o1/void'){
    if(deferVoid)return route.fulfill({json:{...current,revision:5,status:'VOIDED'}});
    current={...current,revision:5,status:'VOIDED'};
   }
   else throw Error('Unexpected test POST '+path);
   return route.fulfill({json:current});
  }
  assert.equal(req.method(),'GET');
  const list=(items:unknown[])=>route.fulfill({json:{items,total:items.length,page:1,pageSize:Number(url.searchParams.get('pageSize')||20)}});
  if(path==='/api/admin/luxury/maincar-offers'){
   const requested=url.searchParams.get('status');
   return list((requested?requested===current.status:current.status!=='VOIDED')?[current]:[]);
  }
  if(path==='/api/admin/luxury/maincar-offers/o1')return route.fulfill({json:current});
  if(path==='/api/admin/luxury/maincar-offers/o1/publish-checks'){
   publishCheckReads++;
   return route.fulfill({json:checks});
  }
  if(tiered&&path==='/api/admin/luxury/maincar-releases/v1'){
   assert.equal(url.searchParams.get('stockMode'),'SELECTED');
   return route.fulfill({json:plan});
  }
  if(tiered&&path==='/api/admin/products/p1')return route.fulfill({json:{id:'p1',versions:[price]}});
  if(path==='/api/admin/products')return list([{id:'p1',currentPricingVersionId:'v1',luxuryPricingModelId:'m1',versions:[tiered?price:source,{...source,id:'v0',version:2}]},{id:'p2',versions:[{...source,id:'v2',productId:'p2',name:'其他车型定价'}]}]);
  if(path==='/api/admin/model-definitions')return list([model,sceneModel]);
  if(path==='/api/admin/vehicles')return list(cars);
  if(path==='/api/admin/legal-documents')return list(documents);
  throw Error('Unexpected test request '+path);
 });
 await page.goto('https://luxury-offer-workflow.test/'+(scoped?'#scoped':readOnly?'#read-only':''));
 return {page,posts,plan,patchChecks,publishCheckReads:()=>publishCheckReads,finishVoid:()=>{
  deferVoid=false;
  current={...current,revision:5,status:'VOIDED'};
 }};
}

test('selected release binds the reviewed draft and cars without per-car listing writes, then rereads the offer',async()=>{
 const {page,posts,patchChecks,plan}=await fixture(false,{tiered:true});
 try{
  patchChecks({vehicles:cars.map(({id})=>({id,blockers:[{code:'PLAN_UNAVAILABLE',message:'旧版逐车上架'}]}))});
  await page.getByRole('button',{name:'核对版本',exact:true}).click();
  const publish=page.getByRole('button',{name:'发布主驾商品',exact:true});
  await expect(publish).toBeEnabled();
  await expect(page.getByText('旧版逐车上架')).toHaveCount(0);
  await expect(page.getByText('发布时自动关联',{exact:true})).toHaveCount(2);
  await expect(page.getByRole('link',{name:'核对履约方案'})).toHaveCount(0);
  await publish.click();
  const modal=page.getByRole('dialog',{name:'确认发布新版'});
  await expect(modal).toContainText('仅使用已勾选的 2 台实车');
  await expect(modal.getByRole('combobox')).toHaveCount(0);
  await expect(modal.getByRole('button',{name:'确认发布新版'})).toBeEnabled();
  await modal.getByRole('button',{name:'取消'}).click();
  assert.equal(posts.length,0);
  plan.baseId='other';
  await publish.click();
  await expect(modal).toContainText('草稿或履约车辆已变化');
  await expect(modal.getByRole('button',{name:'确认发布新版'})).toBeDisabled();
  await modal.getByRole('button',{name:'取消'}).click();
  assert.equal(posts.length,0);
  plan.baseId='o1';
  await publish.click();
  await modal.getByRole('button',{name:'确认发布新版'}).click();
  await expect(page.getByText('定价、履约车辆和主驾商品已发布并核对。')).toBeVisible();
  await expect(page.getByRole('region',{name:'当前商品核对'})).toBeVisible();
  assert.equal(posts.length,1);
  assert.equal(posts[0].path,'/api/admin/luxury/maincar-releases/v1');
  assert.deepEqual(Object.keys(posts[0].body).sort(),['idempotencyKey','planHash','revision','stockMode']);
  assert.equal(posts[0].body.stockMode,'SELECTED');
  assert.equal(posts[0].body.planHash,plan.planHash);
  assert.equal(posts[0].body.revision,plan.revision);
 }finally{await page.close();}
});
test('selected release blocks another draft, changed vehicle sets and unresolved stock without legacy fallback',async()=>{
 const {page,posts,plan}=await fixture(false,{tiered:true});
 try{
  const vehicles=plan.vehicles;
  const open=page.getByRole('button',{name:'核对版本',exact:true});
  for(const patch of [{baseId:'wrong'},{baseRevision:888},{stockMode:'MODEL'},{vehicles:[vehicles[0],vehicles[0]]},{vehicles:[vehicles[1]]}]){
   const initial={...plan};Object.assign(plan,patch);
   await open.click();
   await expect(page.getByText(/草稿或履约车辆已变化/)).toBeVisible();
   await expect(page.getByRole('button',{name:'发布主驾商品',exact:true})).toBeDisabled();
   await page.getByRole('button',{name:'关闭当前面板'}).click();
   Object.assign(plan,initial);
  }
  plan.canPublish=false;
  plan.vehicles[0].blockers.push({code:'INSURANCE',message:'保险未覆盖所选日期'});
  await open.click();
  await expect(page.getByRole('link',{name:'核对保险'})).toHaveAttribute('href',/#vehicles.*record=c1.*view=insurance/);
  await expect(page.getByText('保险未覆盖所选日期')).toBeVisible();
  await expect(page.getByRole('button',{name:'发布主驾商品',exact:true})).toBeDisabled();
  assert.equal(posts.length,0);
 }finally{await page.close();}
});

test('authorized publishing needs no independent attestation and enforces current permissions, version and blockers',async()=>{
 const {page,posts,patchChecks}=await fixture();
 try{
  const open=page.getByRole('button',{name:'核对版本',exact:true});
  const close=page.getByRole('button',{name:'关闭当前面板',exact:true});
  const box=page.getByRole('checkbox',{name:/本人为独立复核人/});
  const publish=page.getByRole('button',{name:'发布主驾商品',exact:true});
  patchChecks({vehicles:[{id:'c1',blockers:[{code:'PLAN_UNAVAILABLE',message:'合成单车履约方案尚未上架'},{code:'PHOTOS',message:'合成实车照片待补'},{code:'PARTNER_INFO',message:'合成合作方资料待补'}]},{id:'c2',blockers:[{code:'MAINCAR_VEHICLE_MISMATCH',message:'合成车况核验待补'}]}]});
  await open.click();
  await expect(page.getByText('合成单车履约方案尚未上架',{exact:true})).toBeVisible();
  await expect(page.getByText('合成车况核验待补',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'核对履约方案',exact:true})).toHaveAttribute('href',/#luxury-inventory\?.*record=c1.*view=supply.*versionId=v1/);
  await expect(page.getByRole('link',{name:'核对车况',exact:true})).toHaveAttribute('href',/#vehicles\?.*record=c2.*view=inspection/);
  await expect(page.getByRole('link',{name:'补车辆照片',exact:true})).toHaveAttribute('href',/#vehicles\?.*record=c1.*view=photos/);
  await expect(page.getByRole('link',{name:'核对合作方资料',exact:true})).toHaveAttribute('href',/#vehicles\?.*record=c1.*view=documents/);
  await expect(box).toHaveCount(0);
  await expect(publish).toBeDisabled();
  await close.click();
  patchChecks({latest:false,vehicles:cars.map(({id})=>({id,blockers:[]}))});
  await open.click();
  await expect(page.getByText('此版本已有更新版本，请核对最新商品草稿。',{exact:true})).toBeVisible();
  await expect(publish).toBeDisabled();
  await expect(page.getByRole('button',{name:'基于此版追加草稿',exact:true})).toBeDisabled();
  await close.click();
  patchChecks({latest:true,revision:3});
  await open.click();
  await expect(page.getByText('商品版本已变化，请刷新后重新核对。',{exact:true})).toBeVisible();
  await expect(publish).toBeDisabled();
  await close.click();
  patchChecks({revision:4,canPublish:false,independentReviewer:true});
  await open.click();
  await expect(page.getByText('当前账号无权发布主驾商品。',{exact:true})).toBeVisible();
  await expect(publish).toBeDisabled();
  await close.click();
  patchChecks({canPublish:true,independentReviewer:false});
  await open.click();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText('操作已保存并回读。')).toBeVisible();
  assert.equal(posts.length,1);
  assert.equal(posts[0].path,'/api/admin/luxury/maincar-offers/o1/publish');
  assert.equal(posts[0].body.revision,4);
 }finally{await page.close();}
});

test('new scoped product draft inherits its published price and activated policies',async()=>{
 const {page,posts}=await fixture(true);
 try{
  const sourceSelect=page.getByRole('combobox',{name:'关联定价方案',exact:true});
  await expect(sourceSelect).toHaveValue('v1');
  await expect(sourceSelect.locator('option[value="v2"]')).toHaveCount(0);
  await expect(sourceSelect.locator('option[value="v0"]')).toHaveCount(0);
  await expect(page.getByRole('checkbox',{name:'合成品牌 合成车型 2026款'})).toBeChecked();
  await expect(page.getByRole('checkbox',{name:'合成品牌 合成车型 2026款'})).toBeDisabled();
  await expect(page.getByText('首次启用时，所选车型在起租日及履约期间有合格档期且可安排交付，可选今天或之后的日期。预约分类随定价 · 稀缺车型，恢复或换用至少提前 7 个自然日',{exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:/稀缺车型/})).toHaveCount(0);
  await expect(page.getByLabel('最低年款',{exact:true})).toHaveValue('2026');
  await expect(page.getByLabel('最高年款',{exact:true})).toHaveValue('2026');
  await expect(page.getByRole('combobox',{name:'月度里程政策',exact:true})).toHaveValue('monthly');
  await expect(page.getByRole('combobox',{name:'场景服务政策',exact:true})).toHaveValue('scene');
  await page.getByLabel('对客商品名',{exact:true}).fill('合成待审新商品');
  await page.getByLabel('商品说明',{exact:true}).fill('合成对客说明');
  await page.getByLabel('分类',{exact:true}).selectOption('BUSINESS');
  await page.getByRole('checkbox',{name:'合成实车甲',exact:true}).check();
  await page.getByLabel('车况承诺',{exact:true}).fill('合成车况');
  await page.getByLabel('特殊限制说明',{exact:true}).fill('无');
  const save=page.getByRole('button',{name:'保存商品草稿',exact:true});
  await expect(save).toBeDisabled();
  await page.getByRole('radio',{name:'仅主驾',exact:true}).check();
  await expect(save).toBeEnabled();
  await page.getByRole('radio',{name:'指定换用车型',exact:true}).check();
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox',{name:/场景品牌 备用车型 2025款/}).check();
  await page.getByRole('button',{name:'保存商品草稿',exact:true}).click();
  await expect(page.getByRole('heading',{name:'合成待审新商品 · 第 1 版',exact:true})).toBeVisible();
  const info=page.locator('article').filter({has:page.getByRole('heading',{name:'合成待审新商品 · 第 1 版',exact:true})});
  await expect(info).toContainText('对客商品名');
  await expect(info).toContainText('内部定价方案');
  await expect(info).toContainText('定价第 3 版');
  await expect(info).not.toContainText('2026–2026');
  assert.equal(posts[0].body.title,'合成待审新商品');
  assert.equal(posts.length,1);
  assert.equal(posts[0].body.productVersionId,'v1');
  assert.deepEqual(posts[0].body.vehicleIds,['c1']);
  assert.deepEqual(posts[0].body.modelDefinitionIds,['m1']);
  assert.deepEqual((posts[0].body.policyDraft as Record<string,unknown>).sceneModelDefinitionIds,['m2']);
  assert.equal('scarce' in (posts[0].body.policyDraft as object),false);
 }finally{await page.close();}
});

test('voids the selected draft after confirmation, and retains a read-only history',async()=>{
 const {page,posts,patchChecks,publishCheckReads}=await fixture();
 try{
  patchChecks({latest:false,independentReviewer:false});
  await page.getByRole('button',{name:'核对版本',exact:true}).click();
  await expect(page.getByText('此版本已有更新版本，请核对最新商品草稿。',{exact:true})).toBeVisible();
  const draftAction=page.getByRole('button',{name:'作废草稿',exact:true});
  await draftAction.click();
  const confirm=page.getByRole('alertdialog');
  await expect(confirm).toContainText('合成主驾商品 · 第 2 版');
  await confirm.getByRole('button',{name:'取消',exact:true}).click();
  await expect(confirm).toHaveCount(0);
  assert.equal(posts.length,0);
  await draftAction.click();
  await confirm.getByRole('button',{name:'确认作废',exact:true}).click();
  await expect(page.getByText('操作已保存并回读。')).toBeVisible();
  await expect(page.getByText('当前状态下暂无主驾商品。')).toBeVisible();
  await expect(page.getByText('商务 · 2026 款 · 已作废',{exact:true})).toBeVisible();
  assert.equal(posts.length,1);
  assert.equal(posts[0].path,'/api/admin/luxury/maincar-offers/o1/void');
  assert.equal(posts[0].body.revision,4);
  assert.equal(typeof posts[0].body.idempotencyKey,'string');
  const reviewReads=publishCheckReads();
  await page.getByRole('combobox',{name:'状态'}).selectOption('VOIDED');
  await page.getByRole('button',{name:'查看版本',exact:true}).click();
  await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 2 版',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/作废草稿|发布此版|追加草稿/})).toHaveCount(0);
  assert.equal(publishCheckReads(),reviewReads);
 }finally{await page.close();}
});

test('only writable drafts offer the void action',async()=>{
 for(const options of [{readOnly:true},{status:'PUBLISHED'}]){
  const {page}=await fixture(false,options);
  try{
   await page.getByRole('button',{name:'核对版本',exact:true}).click();
   await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 2 版',exact:true})).toBeVisible();
   await expect(page.getByRole('button',{name:'作废草稿',exact:true})).toHaveCount(0);
  }finally{await page.close();}
 }
});

test('checks the voided version on readback before reporting success',async()=>{
 const {page,posts,finishVoid}=await fixture(false,{delayVoidReadback:true});
 try{
  await page.getByRole('button',{name:'核对版本',exact:true}).click();
  await page.getByRole('button',{name:'作废草稿',exact:true}).click();
  await page.getByRole('button',{name:'确认作废',exact:true}).click();
  const retry=page.getByRole('button',{name:'重新读取结果',exact:true});
  await expect(retry).toBeVisible();
  await expect(page.getByText('操作已保存并回读。')).toHaveCount(0);
  finishVoid();
  await retry.click();
  await expect(page.getByText('操作已保存并回读。')).toBeVisible();
  assert.equal(posts.length,1);
 }finally{await page.close();}
});
