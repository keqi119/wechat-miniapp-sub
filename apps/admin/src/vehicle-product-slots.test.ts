import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {mkdir} from 'node:fs/promises';
import {chromium,expect,type Browser,type Page} from '@playwright/test';
import {publicationReadyFixture,publicationGalleryFixture,publicationPhoto} from './vehicle-publication.test-support.ts';
let browser:Browser,server:Server,origin:string;
before(async()=>{
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {VehicleProductSlots} from '/src/vehicle-product-slots';import {api} from '/src/core';import {CommandBoundary} from '/src/domain-ui';import '/src/style.css';api.setSession({user:{id:'staff',username:'test',role:'OPERATIONS',permissions:['*']},csrfToken:'synthetic'});function Fixture(){const[id,setId]=useState('car'),[tick,setTick]=useState(0),[blocked,setBlocked]=useState(false);return <><button onClick={()=>setBlocked(!blocked)}>切换父详情只读</button><button onClick={()=>setId('other')}>切换测试车辆</button><button onClick={()=>{api.setSession({user:{id:'other-staff',username:'test',role:'FINANCE',permissions:['*']},csrfToken:'other'});setTick(tick+1)}}>撤回测试权限</button><CommandBoundary disabled={blocked}><VehicleProductSlots vehicleId={id}/></CommandBoundary></>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`;
 const result=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development'),'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'slots-fixture',resolveId:id=>id==='virtual:slots.tsx'?id:undefined,load:id=>id==='virtual:slots.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:slots.tsx'}}});
 const output=(Array.isArray(result)?result[0]:result) as {output:{type:string;code?:string;source?:string;fileName:string}[]},script=output.output.find(o=>o.type==='chunk')!.code!,css=output.output.filter(o=>o.fileName.endsWith('.css')).map(o=>o.source).join('\n');
 server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/entry.js'?'text/javascript':'text/html');res.end(req.url==='/entry.js'?script:`<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><style>${css}</style><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});
function goods(n:number,vehicleId='car'){return{id:'good-'+n,vehicleId,productVersionId:'version-'+n,subscriptionPlanId:'plan-'+n,revision:1,status:'DRAFT',visible:true,recommended:false,sortOrder:n,vehicle:{id:vehicleId,title:'本地车辆 '+vehicleId},productVersion:{businessKind:'STANDARD_SUBSCRIPTION',id:'version-'+n,version:1,name:'订阅产品 '+n,status:'PUBLISHED'},plan:{id:'plan-'+n,months:12,monthlyFeeAmount:250000+n,mileagePerMonthKm:1500,excessMileagePriceAmount:150,conditions:'合成条件',benefits:['合成权益'],energyDescription:'自付'}};}
async function setup(options:{total?:number;wrongVehicle?:boolean;unknownCreate?:boolean;mixed?:boolean;dual?:boolean;unmatched?:boolean;hash?:string}={}){
 const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6000);const requests:string[]=[],writes:{path:string;body:any}[]=[],errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const rows=Array.from({length:options.total??21},(_,i)=>goods(i+1));if(options.mixed){rows[1].productVersion.businessKind='LUXURY_MAINCAR';rows[1].plan.months=3;rows[2].productVersion.businessKind='UNCLASSIFIED';}if(options.dual)rows[2].productVersion.businessKind='LUXURY_MAINCAR';
 const price={id:'version-2',productId:'family',businessKind:'LUXURY_MAINCAR',configurationVersion:3,version:1,status:'PUBLISHED',name:'合成定价',modelDefinitionIds:['model'],vehicleIds:['car'],months:3,monthlyFeeAmount:310003,termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:129999,6:120001,12:110009},mileagePerMonthKm:1500};
 let dropped=false;
 await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());assert.equal(u.origin,origin);if(!u.pathname.startsWith('/api/'))return route.continue();const path=u.pathname.slice(4);requests.push(path+u.search);let json:any,status=200;
  if(req.method()!=='GET'){const body=req.postDataJSON();writes.push({path,body});assert.ok(body.idempotencyKey);assert.equal(req.headers()['x-csrf-token'],'synthetic');if(path==='/admin/goods'){json={...goods(99),visible:body.visible,recommended:body.recommended,sortOrder:body.sortOrder,productVersionId:body.productVersionId,productVersion:{businessKind:'STANDARD_SUBSCRIPTION',id:body.productVersionId,version:1,name:'第101个产品',status:'PUBLISHED'},revision:1};if(!rows.some(r=>r.id===json.id))rows.push(json);if(options.unknownCreate&&!dropped){dropped=true;return route.abort('failed');}}else{const row=rows.find(r=>path.includes('/'+r.id))!;assert.equal(body.revision,row.revision);row.revision++;row.status=path.endsWith('/publish')?'PUBLISHED':path.endsWith('/withdraw')?'WITHDRAWN':row.status;json=row;}}
  else if(path==='/admin/goods'){assert.ok(u.searchParams.get('vehicleId'),'never fetch a global page and call it this vehicle');const id=u.searchParams.get('vehicleId'),p=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('pageSize'));const source=id==='car'?rows:[];json={items:source.slice((p-1)*size,p*size).map(r=>options.wrongVehicle?{...r,vehicleId:'foreign'}:r),total:source.length,page:p,pageSize:size};}
  else if(/^\/admin\/goods\/[^/]+\/publish-readiness$/.test(path)){const row=rows.find(row=>row.id===path.split('/')[3])!;json=publicationReadyFixture(row.vehicleId,0,row);}
  else if(/^\/admin\/vehicles\/[^/]+\/photos\/publication-photo$/.test(path))return route.fulfill({contentType:'image/png',body:publicationPhoto});
  else if(/^\/admin\/vehicles\/[^/]+\/photos$/.test(path))json=publicationGalleryFixture(path.split('/')[3],0);
  else if(/^\/admin\/vehicles\/[^/]+\/inspections$/.test(path))json={vehicleId:path.split('/')[3],items:[]};
  else if(path==='/admin/luxury/maincar-offers'){
   const live={id:'maincar',offerId:'offer',productVersionId:'version-2',version:1,status:'PUBLISHED',title:'合成豪车主驾',vehicleIds:['car'],modelDefinitionIds:['model'],category:'PERFORMANCE',yearMin:2018,yearMax:2020,conditionStandard:'已核定车况',specialRestrictions:'无',monthlyFeeAmount:2000000,canApply:false};
   const offers=options.dual?[{...live,productVersionId:'version-3',title:'另一份商品'}, {...live,id:'draft',version:2,status:'DRAFT',title:'所选三档草稿'}]:[live];
   json={items:offers,page:1,pageSize:100,total:offers.length};
  }
  else if(/^\/admin\/luxury\/product-versions\/version-[23]\/album$/.test(path))json={};
  else if(path==='/admin/products'&&(u.searchParams.get('businessKind')==='LUXURY_MAINCAR'||options.dual)){
   const versions=options.unmatched?[]:[price];
   if(options.dual)versions.push({...price,id:'version-3',monthlyFeeAmount:480000,termMonthlyFees:{3:480000,6:460000,12:450000}});
   json={items:[{id:'family',versions}],page:1,pageSize:100,total:1};
  }
  else if(path==='/admin/luxury/scene-offers')json={items:[{id:'maincar',title:'合成场景车型',monthlyFeeAmount:2000000,specialRestrictions:'无',leadTime:{days:3,unit:'WORKING_DAYS'},availableActions:[],blockers:[{code:'SCENE_RULE_REQUIRED',message:'场景规则待核定'}]}],page:1,pageSize:100,total:1};
  else if(path==='/admin/vehicles/car')json={id:'car',title:'本地车辆 car'};
  else if(path==='/admin/products'){const p=Number(u.searchParams.get('page'));json={items:p===1?Array.from({length:100},(_,i)=>({id:'product-'+i,versions:[]})):[{id:'product-101',versions:[{id:'version-101',businessKind:'STANDARD_SUBSCRIPTION',vehicleIds:['car'],modelDefinitionIds:[],version:1,name:'第101个产品',status:'PUBLISHED'},{id:'draft',version:2,name:'不应选择草稿',status:'DRAFT'}]}],total:101,page:p,pageSize:100};}
  else throw new Error('Unexpected route '+path);
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(json)});
 });await page.goto(origin+(options.hash||''));return{page,requests,writes,errors};
}
test('all vehicle slots paginate independently and fixed-vehicle draft uses products beyond the first 100',async()=>{
 const f=await setup();try{await expect(f.page.getByRole('article')).toHaveCount(21);assert.ok(f.requests.some(p=>p.includes('page=2')));await f.page.getByRole('button',{name:'新增产品卡槽',exact:true}).click();await expect(f.page.getByLabel('车辆',{exact:true})).toHaveCount(0);await f.page.getByLabel('产品版本',{exact:true}).selectOption('version-101');await expect(f.page.getByLabel('产品版本',{exact:true}).getByText('不应选择草稿')).toHaveCount(0);await f.page.getByRole('button',{name:'保存草稿',exact:true}).click();await expect(f.page.getByRole('article')).toHaveCount(22);assert.equal(f.writes.length,1);assert.equal(f.writes[0].body.vehicleId,'car');assert.equal(f.writes[0].body.productVersionId,'version-101');assert.equal(f.writes[0].body.status,undefined);assert.equal(f.writes[0].body.monthlyFeeAmount,undefined);assert.equal(f.requests.some(r=>r.startsWith('/admin/vehicles?')),false);assert.deepEqual(f.errors,[]);}finally{await f.page.close();}
});
test('each product slot publishes and withdraws its own revision; unknown draft retry retains the original key',async()=>{
 const f=await setup({total:2,unknownCreate:true});try{await expect(f.page.getByRole('article')).toHaveCount(2);const card=f.page.getByRole('article').filter({hasText:'订阅产品 2'});await card.getByRole('button',{name:'上架产品方案',exact:true}).click();await f.page.getByRole('button',{name:'确认上架产品方案',exact:true}).click();await expect(card.getByRole('button',{name:'下架产品方案',exact:true})).toBeVisible();await card.getByRole('button',{name:'下架产品方案',exact:true}).click();await f.page.getByRole('button',{name:'确认下架产品方案',exact:true}).click();await expect(card.getByText('方案已下架',{exact:true})).toBeVisible();assert.deepEqual(f.writes.map(w=>[w.path,w.body.revision]),[['/admin/goods/good-2/publish',1],['/admin/goods/good-2/withdraw',2]]);await f.page.getByRole('button',{name:'新增产品卡槽',exact:true}).click();await f.page.getByLabel('产品版本',{exact:true}).selectOption('version-101');await f.page.getByRole('button',{name:'保存草稿',exact:true}).click();await expect(f.page.getByRole('button',{name:'重试原请求',exact:true})).toBeEnabled();await f.page.getByRole('button',{name:'重试原请求',exact:true}).click();await expect(f.page.getByRole('article')).toHaveCount(3);assert.deepEqual(f.writes[2],f.writes[3]);}finally{await f.page.close();}
});
test('wrong-vehicle results fail closed and current session revocation clears all slots without further reads',async()=>{
 const bad=await setup({wrongVehicle:true,total:1});try{await expect(bad.page.getByRole('alert')).toBeVisible();await expect(bad.page.getByRole('article')).toHaveCount(0);}finally{await bad.page.close();}
 const f=await setup({total:2});try{await expect(f.page.getByRole('article')).toHaveCount(2);await f.page.getByRole('button',{name:'切换测试车辆'}).click();await expect(f.page.getByRole('article')).toHaveCount(0);await expect(f.page.getByText('本车尚未配置产品卡槽')).toBeVisible();const reads=f.requests.length;await f.page.getByRole('button',{name:'撤回测试权限'}).click();await expect(f.page.getByRole('button',{name:'新增产品卡槽'})).toHaveCount(0);await expect(f.page.getByText('当前账号无权查看商品。')).toBeVisible();assert.equal(f.requests.length,reads);}finally{await f.page.close();}
});

test('product cards and draft controls remain reachable on desktop and narrow screens',async()=>{
 const f=await setup({total:2});try{await expect(f.page.getByRole('article')).toHaveCount(2);const directory=fileURLToPath(new URL('../../../../reports/ui/',import.meta.url));await mkdir(directory,{recursive:true});for(const width of [1440,390]){await f.page.setViewportSize({width,height:900});await expect(f.page.getByRole('button',{name:'新增产品卡槽',exact:true})).toBeVisible();assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await f.page.screenshot({path:directory+`slots-${width}.png`,fullPage:true});}await f.page.getByRole('button',{name:'新增产品卡槽',exact:true}).click();await f.page.getByLabel('产品版本',{exact:true}).selectOption('version-101');await expect(f.page.getByRole('button',{name:'保存草稿',exact:true})).toBeVisible();assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}finally{await f.page.close();}
});

test('vehicle detail read guard also disables slot commands and preserves the draft inputs',async()=>{
 const f=await setup({total:1});try{await expect(f.page.getByRole('article')).toHaveCount(1);await f.page.getByRole('button',{name:'新增产品卡槽',exact:true}).click();await f.page.getByLabel('产品版本',{exact:true}).selectOption('version-101');await f.page.getByRole('button',{name:'切换父详情只读'}).evaluate(button=>(button as HTMLButtonElement).click());await expect(f.page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();await expect(f.page.getByLabel('产品版本',{exact:true})).toHaveValue('version-101');assert.equal(f.writes.length,0);await f.page.getByRole('button',{name:'切换父详情只读'}).evaluate(button=>(button as HTMLButtonElement).click());await f.page.getByRole('button',{name:'取消',exact:true}).click();await f.page.getByRole('button',{name:'切换父详情只读'}).evaluate(button=>(button as HTMLButtonElement).click());await expect(f.page.getByRole('button',{name:'新增产品卡槽',exact:true})).toBeDisabled();await expect(f.page.getByRole('button',{name:'上架产品方案',exact:true})).toBeDisabled();await expect(f.page.getByRole('button',{name:'刷新卡槽',exact:true})).toBeEnabled();}finally{await f.page.close();}
});

test('vehicle products split both lines and preview luxury maincar and scenes without ordinary app preview',async()=>{
 const f=await setup({total:3,mixed:true});try{
  await expect(f.page.getByRole('article',{name:'订阅产品 1',exact:true})).toBeVisible();await expect(f.page.getByRole('article',{name:'订阅产品 2',exact:true})).toHaveCount(0);
  await f.page.getByRole('button',{name:'豪车订阅',exact:true}).click();await expect(f.page.getByRole('heading',{name:'主驾履约方案'})).toBeVisible();await expect(f.page.getByRole('article',{name:'订阅产品 1',exact:true})).toHaveCount(0);await expect(f.page.getByRole('article',{name:'订阅产品 2',exact:true})).toBeVisible();
  await expect(f.page.getByRole('heading',{name:/合成豪车主驾.*2018–2020/})).toBeVisible();await expect(f.page.getByRole('heading',{name:'合成场景车型',exact:true})).toBeVisible();await expect(f.page.getByText('场景规则待核定',{exact:true})).toBeVisible();assert.equal(f.requests.some(path=>path.includes('/good-2/app-preview')),false);
  await f.page.getByRole('button',{name:'历史待归类',exact:true}).click();await expect(f.page.getByRole('article',{name:'订阅产品 3',exact:true})).toBeVisible();await expect(f.page.getByRole('button',{name:'新增产品卡槽',exact:true})).toHaveCount(0);
 }finally{await f.page.close();}
});

test('luxury pricing uses all three exact fees and deposits and never previews another version on the same car',async()=>{
 const f=await setup({total:3,mixed:true,dual:true,hash:'/#vehicles?record=car&view=listing&productLine=LUXURY_MAINCAR&g_productVersionId=version-2'});
 try{
  const card=f.page.getByRole('article',{name:'订阅产品 2',exact:true});
  const table=card.getByRole('table',{name:'定价第 1 版月费与履约保证金'});
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table).toContainText('3,100.03');await expect(table).toContainText('2,700.02');await expect(table).toContainText('2,300.01');
  await expect(table).toContainText('1,200.01');
  await expect(card).toContainText('每月里程');await expect(card).not.toContainText('季度共用里程');
  const panel=f.page.locator('.vehicle-luxury-preview');
  await expect(panel).toContainText('所选三档草稿');await expect(panel).not.toContainText('另一份商品');
  await expect(panel).not.toContainText('分别发布的历史商品');
  await expect(panel).not.toContainText('合成场景车型');
  await panel.getByRole('button',{name:'订阅详情',exact:true}).click();
  await panel.getByRole('button',{name:/^6 个月/}).click();
  await expect(panel.locator('.lt-screen-plans dl')).toContainText('1,200.01');
  await f.page.getByRole('article',{name:'订阅产品 3',exact:true}).getByRole('radio').check();
  await expect(panel).toContainText('另一份商品');await expect(panel).not.toContainText('所选三档草稿');
  await expect(panel).toContainText('合成场景车型');
  assert.equal(f.writes.length,0);
 }finally{await f.page.close();}
});
test('a missing named price cannot silently display the three-month compatibility projection',async()=>{
 const f=await setup({total:3,mixed:true,dual:true,unmatched:true,hash:'/#vehicles?record=car&view=listing&productLine=LUXURY_MAINCAR&g_productVersionId=version-2'});
 try{
  const card=f.page.getByRole('article',{name:'订阅产品 2',exact:true});
  await expect(card).toContainText('未能核对本版定价');await expect(card).not.toContainText('2,500.02');
  await expect(f.page.locator('.vehicle-luxury-preview')).not.toContainText('另一份商品');
  assert.equal(f.writes.length,0);
 }finally{await f.page.close();}
});
test('a new luxury slot previews terms immediately when its version is chosen',async()=>{
 const f=await setup({total:3,mixed:true,dual:true,hash:'/#vehicles?record=car&view=listing&productLine=LUXURY_MAINCAR'});
 try{
  await f.page.getByRole('button',{name:'新增产品卡槽',exact:true}).click();
  const select=f.page.getByLabel('产品版本',{exact:true});
  await select.selectOption('version-2');
  const table=f.page.locator('form').getByRole('table',{name:'定价第 1 版月费与履约保证金'});
  await expect(table.locator('tbody tr')).toHaveCount(3);await expect(table).toContainText('1,200.01');
  await select.selectOption('version-3');await expect(table).toContainText('4,800.00');await expect(table).not.toContainText('2,300.01');
  assert.equal(f.writes.length,0);
 }finally{await f.page.close();}
});
test('a luxury workflow deep link opens the stock line for the current vehicle only',async()=>{
 const stock=await setup({total:3,mixed:true,hash:'/#vehicles?record=car&view=listing&productLine=LUXURY_MAINCAR&g_productVersionId=version-2'});
 try{
  await expect(stock.page.getByRole('button',{name:'豪车订阅',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(stock.page.getByRole('article',{name:'订阅产品 2',exact:true})).toBeVisible();
  await stock.page.getByRole('button',{name:'电车订阅',exact:true}).click();
  await expect(stock.page.getByRole('article',{name:'订阅产品 1',exact:true})).toBeVisible();
  assert.equal(stock.writes.length,0);
 }finally{await stock.page.close();}
 const different=await setup({total:3,mixed:true,hash:'/#vehicles?record=another-car&view=listing&productLine=LUXURY_MAINCAR'});
 try{
  await expect(different.page.getByRole('button',{name:'电车订阅',exact:true})).toHaveAttribute('aria-pressed','true');
 }finally{await different.page.close();}
});
