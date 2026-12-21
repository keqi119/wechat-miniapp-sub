import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

// Synthetic fixture for the same compiled navigation, list, order and application views.
function examples(){
 const samples=[
  ['review','SUBMITTED','待受理'],['review','NEEDS_INFO','待补资料'],['sign','SIGN_OWNER','待出租方签署'],
  ['pay','PART_PAID','部分付款'],['delivery','HANDOVER','交接中'],['active','ACTIVE','正常用车'],
  ['active','PAUSED','暂停中'],['settle','REFUNDING','退款中'],['closed','REJECTED','已拒绝'],['closed','COMPLETED','已完成']
 ];
 const people=['苏晨','陈枫','罗晴','柳江','顾妍','沈奕','陆远','程露','曹雨','林海'];
 const brands=['蔚来 ES8','蔚来 ET5','小鹏 G9','极氪 001'];
 const main=['法拉利 488 Spider','宾利 欧陆 GT','兰博基尼 Urus','法拉利 Portofino'];
 return ['ev','maincar','draw','legacy','unclassified'].flatMap((line,i)=>Array.from({length:i>2?2:line==='ev'?47:12},(_,k)=>{
  const [stage,code]=samples[k%10],id=String(k+1).padStart(3,'0');
  const date=new Date(Date.UTC(2026,11,20,6,25)-k*3600000*9).toISOString();
  const draw=line==='draw',direct=line==='maincar',legacy=line==='legacy'||line==='unclassified';
  const number=direct?'MC20261220CABBCC0011223'+id:({ev:'EV',maincar:'MC',draw:'DC',legacy:'LS',unclassified:'HS'} as Record<string,string>)[line]+'20261220'+id;
  const formal=stage!=='review'&&code!=='REJECTED',term=direct?[3,6,12][k%3]:draw?[6,12,3][k%3]:[12,6,3][k%3];
  const source=draw?'draw':direct?'direct':line==='legacy'?'legacy':'application';
  const status=direct&&code==='SUBMITTED'?'PENDING_REVIEW':direct&&stage==='delivery'?'PENDING_ASSIGNMENT':draw&&stage==='delivery'?'DRAW':code;
  const vehicle=draw&&!['active','settle','closed'].includes(stage)?null:legacy?null:line==='ev'?brands[k%4]:main[k%4];
  const monthlyFeeAmount=(draw?[36999,34999][k%2]:line==='ev'?[6999,4599,5199,4899][k%4]:[38999,40999,34999,40999][k%4])*100;
  return {number,line,stage,status,source,applicationId:source==='application'?number:formal?'A'+number:null,orderId:formal?(direct?number:'O'+number):null,
   customer:people[k%people.length],vehicle,vehicleId:vehicle?'vehicle-'+number:null,plate:vehicle?'样车 '+(i+1)+id:null,phoneHint:'139****'+(i+1)+id,
   packageName:draw?(['性能超跑','顶奢商务'][k%2]):line==='legacy'?'历史订阅包':null,months:term,monthlyFeeAmount:legacy?null:monthlyFeeAmount,createdAt:date};
 }));
}

function response(url:URL,rows:ReturnType<typeof examples>,role='ADMIN'){
 const path=url.pathname.replace(/^\/api/,'');
 const q=url.searchParams;
 const read=role==='SUPPORT';
 const user={id:'sample-'+role,role,username:'演示账号',permissions:read?['orders.read','customers.read','vehicles.read','contracts.read','handovers.read','services.read']:['*']};
 if(path==='/admin/auth/me')return {user,csrfToken:'test'};
 if(path==='/admin/orders/desk/records'){
  const line=q.get('line'),lookup=q.get('lookup'),keyword=q.get('keyword')?.toLowerCase();
  const pool=rows.filter(r=>(!read||r.orderId)&&(lookup?[r.number,r.applicationId,r.orderId].includes(lookup):line===r.line)).filter(r=>{
   if(keyword&&![r.number,r.orderId,r.applicationId,r.plate,r.customer,r.packageName,r.vehicle,r.phoneHint].some(f=>f?.toLowerCase().includes(keyword)))return false;
   if(q.get('source')&&q.get('source')!==r.source||q.get('months')&&q.get('months')!==String(r.months))return false;
   const day=new Date(Date.parse(r.createdAt)+8*3600000).toISOString().slice(0,10);
   return (!q.get('from')||q.get('from')!<=day)&&(!q.get('to')||q.get('to')!>=day);
  });
  const stage=q.get('stage'),counts:Record<string,number>={all:pool.length,review:0,sign:0,pay:0,delivery:0,active:0,settle:0,closed:0};
  for(const item of pool)counts[item.stage]++;
  const page=Number(q.get('page')||1),pageSize=20;
  const list=pool.filter(r=>!stage||stage==='all'||stage===r.stage);
  if(q.get('sort')==='oldest')list.reverse();
  return {items:list.slice((page-1)*pageSize,page*pageSize),total:list.length,page,pageSize,counts};
 }
 const record=rows.find(r=>[r.number,r.orderId,r.applicationId].includes(path.split('/').pop()!));
 if(path==='/admin/luxury/maincar-orders/settings')return {revision:0,reviewHours:24,signingHours:24,ready:false,compatible:false};
 if(record){
  const r=record,customer={id:'person',name:r.customer,mobile:r.phoneHint};
  const vehicle={id:r.vehicleId,brand:r.vehicle?.split(' ')[0],model:r.vehicle?.slice(4),title:r.vehicle,plateNumber:r.plate,year:2018,city:'上海',mileageKm:15700};
  const common={customer,customerId:customer.id,vehicle,vehicleId:r.vehicleId,createdAt:r.createdAt,revision:1,businessKind:({ev:'STANDARD_SUBSCRIPTION',maincar:'LUXURY_MAINCAR',draw:'LUXURY_BLIND_BOX',legacy:'LUXURY_LEGACY'} as Record<string,string>)[r.line]};
  if(path.includes('luxury/maincar-requests/'))return {...common,id:r.number,status:'FIRST_VEHICLE_CONFIRMED',requestedStartDate:'2026-12-24',
   applicationId:r.applicationId,requestedMonths:3,orderReadiness:{ready:false,blockers:[]},
   offerSnapshot:{title:'原主驾申请',months:3,yearMin:2018,yearMax:2018,models:[{brand:'法拉利',name:'488 Spider',modelYear:2018}],
    monthlyFeeAmount:r.monthlyFeeAmount,depositAmount:7799800,mileagePolicy:{quarterMonths:3,quarterAllowanceKm:6000},excessMileagePriceAmount:1500}};
  if(path.includes('luxury/maincar-orders/')){
   const phase=({SIGN_OWNER:'PENDING_SIGNATURE',PART_PAID:'PENDING_PAYMENT',REFUNDING:'SETTLING'} as Record<string,string>)[r.status]||r.status;
   return {...common,id:r.number,number:r.number,orderId:r.orderId,phase,label:({PENDING_REVIEW:'待审核',NEEDS_INFO:'待补充资料',SIGN_OWNER:'待出租方签署',PART_PAID:'部分付款',PENDING_ASSIGNMENT:'待指派交接',ACTIVE:'订阅中',PAUSED:'暂停中',REFUNDING:'退款核对中',REJECTED:'已拒绝',COMPLETED:'已完成'} as Record<string,string>)[r.status],
    next:phase==='PENDING_REVIEW'?'核对客户资料、履约车辆与保险保障':'查阅本单实际进度',requestedStartDate:'2026-12-24',expiresAt:'2026-12-21T06:25:00Z',
    subscriptionMonths:r.months,fees:{monthlyFen:r.monthlyFeeAmount,depositFen:7799800,totalFen:r.monthlyFeeAmount!+7799800},
    checks:{profileHash:'b'.repeat(64),realName:true,transactions:false,noticeValid:true,qualified:true,documents:{},contactAddress:'示例交付中心',
     drivingYears:6,credit:{authorized:true,version:2},stock:{ownerName:'示例出租方',plateNumber:r.plate,available:true,issues:[],city:'上海',year:2018,mileageKm:15700},insurance:{covered:true,disclosureHash:'6'.repeat(64),policies:[]}}};
  }
  if(path.includes('luxury/blind-box/requests/'))return {...common,id:r.number,status:r.status,poolVersionId:'pool',packageHash:'f'.repeat(64),packageName:r.packageName,requestedStartDate:'2026-12-24',segmentMonths:r.months};
  if(path.includes('luxury/applications/'))return {...common,id:r.number,status:r.status,packageSnapshot:{title:'历史套餐'},preferredVehicleIds:[]};
  if(path.includes('applications/'))return {...common,id:r.applicationId,status:r.status,creditRevision:0,profile:{},consents:[],allowedActions:[]};
  if(path.includes('orders/'))return {...common,id:r.orderId,status:({sign:'AWAITING_SIGNATURE',pay:'AWAITING_PAYMENT',active:'ACTIVE',delivery:'AWAITING_HANDOVER',settle:'SETTLING',closed:'COMPLETED'} as Record<string,string>)[r.stage],contractMode:'ELECTRONIC',finalPlanSnapshot:{months:r.months,monthlyFeeAmount:r.monthlyFeeAmount}};
 }
 const order=rows.find(r=>r.orderId&&path==='/admin/orders/'+r.orderId+'/workspace');
 if(order){
  const keys=['APPLICATION','CONTRACT','PAYMENT','DELIVERY','IN_USE','RETURN','SETTLEMENT'];
  const index=({sign:1,pay:2,delivery:3,active:4,settle:6,closed:6} as Record<string,number>)[order.stage],currentStep=keys[index];
  return {orderId:order.orderId,timeline:[{id:'origin',label:'已提交订阅申请',at:order.createdAt}],
   process:{version:1,orderId:order.orderId,orderRevision:1,currentStep,
    steps:keys.map((key,j)=>({key,state:j<index?'DONE':j===index?'CURRENT':'WAITING',label:['申请审核','合同签署','核对收款','准备交付','履约中','还车查验','订单结算'][j],summary:'核对本单进度与下一步操作',checks:[],actions:[]})),
    blockers:[],attention:[],related:{archives:[],bills:[],tasks:[],handovers:[],settlements:[]}}};
 }
 if(path.startsWith('/admin/electronic-documents/workspace/'))return {orderId:path.split('/').pop(),permissions:{prepare:false},readiness:[],related:{},sources:{}};
 if(path.endsWith('/credit-review'))return {applicationId:path.split('/').at(-2),creditRevision:0,verificationCurrent:false,consentRequirementsMet:true,ruleVersion:'EV',status:'AWAITING_VERIFICATION',records:[]};
 if(path.endsWith('/qualifications'))return {id:'person',customerId:'person',revision:1,current:{status:'PENDING'},items:[]};
 return {items:[],total:0,page:1,pageSize:20};
}

test('合并订单 • 申请转单与旧入口，筛选分页和返回位置，档期与资质入口按岗位显示',async t=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},build:{write:false,minify:false,target:'es2022'}});
 const bundle=(Array.isArray(result)?result[0]:result) as {output:{fileName:string;code?:string;source?:string}[]};
 const browser=await chromium.launch({headless:true}).catch((e:Error)=>{if(!e.message.includes("Executable doesn't exist"))throw e;return chromium.launch({channel:'chrome',headless:true});});
 t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:1450,height:900},serviceWorkers:'block'});
 const rows=examples(),requests:string[]=[],errors:string[]=[];
 let role='ADMIN';
 p.on('pageerror',error=>errors.push(error.message));
 await p.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  assert.equal(req.method(),'GET');
  if(url.origin!=='https://desk.invalid')return route.abort();
  const path=url.pathname,asset=bundle.output.find(item=>item.fileName===(path==='/'?'index.html':path.slice(1)));
  if(asset)return route.fulfill({body:asset.code||asset.source,contentType:path==='/'?'text/html':path.endsWith('.css')?'text/css':'application/javascript'});
  requests.push(path+url.search);return route.fulfill({json:response(url,rows,role)});
 });
 const screen=async(name:string)=>{
  if(process.env.ND_QA_SCREENSHOTS==='1'){
   const dir=root+'/.runtime/unified-screens';await mkdir(dir,{recursive:true});await p.mouse.move(2,2);await p.evaluate(async()=>{await Promise.allSettled(document.getAnimations().map(animation=>{animation.finish();return animation.finished;}));});await p.screenshot({path:dir+'/'+name+'.png'});
  }
 };
 const goto=async(hash:string)=>{await p.goto('https://desk.invalid/'+hash);};
 const btn=(name:string)=>p.getByRole('button',{name,exact:true});
 const link=(name:string)=>p.getByRole('link',{name,exact:true});
 const stage=(key:string)=>p.getByRole('group',{name:'订单阶段'}).getByRole('button',{name:new RegExp('^'+key)});
 await goto('#applications');
 await expect(stage('全部订单')).toContainText('47');
 await screen('ev');
 await btn('更多条件').click();await p.getByLabel('日期排序').selectOption('oldest');await btn('查询').click();
 await expect(p.locator('.od-table tbody tr:first-child')).toContainText('EV20261220047');
 await btn('下一页').click();
 const number='EV20261220010';
 await expect(link(number)).toBeAttached();
 await link(number).scrollIntoViewIfNeeded();
 const scroll=()=>p.locator('.od-scroll').evaluate(el=>el.scrollTop);
 const original=await scroll();assert.ok(original>0);
 await link(number).click();
 await expect(p.locator('.od-key')).toContainText(number);
 await expect(p.locator('.od-key')).toContainText('O'+number);
 await expect(p.getByRole('tab',{name:'车辆与档期',exact:true})).toBeVisible();
 await p.getByRole('tab',{name:'车辆与档期'}).click();
 await expect.poll(()=>requests.some(r=>r.includes('/vehicles/vehicle-'+number+'/schedule?year='))).toBe(true);
 await p.getByRole('tab',{name:'操作记录'}).click();
 await expect(p.getByText('已提交订阅申请',{exact:true})).toBeVisible();
 await expect(p.getByRole('tab',{name:'关闭订单',exact:true})).toHaveCount(0);
 await expect(p.locator('.od-formal .order-identity-actions')).not.toContainText('已完成');
 await screen('timeline');
 await link('返回订单列表').click();
 await expect(link(number)).toBeVisible();
 await expect(p.getByLabel('日期排序')).toHaveValue('oldest');
 await expect(p.locator('.od-scroll tr[data-return-row]')).toContainText(number);
 assert.ok(Math.abs(original-await scroll())<3);
 await btn('重置').click();
 await p.getByLabel('订单搜索').fill('苏晨');await p.getByLabel('订单开始日期').fill('2026-12-20');await btn('查询').click();
 await expect(stage('全部订单')).toContainText('1');
 assert.ok(!decodeURIComponent(p.url()).includes('苏晨'));
 const current=rows[0];
 await link(current.number).click();
 await expect.poll(()=>requests.includes('/api/admin/applications/'+current.number)).toBe(true);
 await expect(p.getByText('处理概览',{exact:true}).first()).toBeVisible();await expect(p.locator('.od-body')).not.toContainText('申请进度待核对');await screen('application');
 Object.assign(current,{orderId:'O'+current.number,status:'SIGN_CUSTOMER',stage:'sign'});
 await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(p.locator('.od-key')).toContainText(current.orderId!);
 await expect(p.getByRole('tab',{name:'合同与签署',exact:true})).toBeVisible();
 await expect.poll(()=>requests.some(r=>r.includes('/electronic-documents/workspace/'))).toBe(true);
 await expect(p.locator('.od-body')).not.toContainText('合同来源与本单不一致');
 await link('返回订单列表').click();
 await expect(p.getByLabel('订单搜索')).toHaveValue('苏晨');
 await expect(stage('待审核')).toContainText('0');
 await expect(stage('待签约')).toContainText('1');
 await goto('#applications?record='+current.number);
 await expect(p.locator('.od-key')).toContainText(current.orderId!);
 await expect.poll(()=>new URLSearchParams(p.url().split('?')[1]).get('record')).toBe(current.orderId);
 await goto('#orders?line=ev&record=ODC20261220005&view=services');
 await expect(p.locator('.od-detail[data-line="draw"] .od-key')).toContainText('DC20261220005');
 await expect(p.getByRole('tab',{name:'用车与换车',exact:true})).toHaveAttribute('aria-selected','true');
 await goto('#luxury-applications?line=draw&boxRequest=DC20261220001');
 await expect.poll(()=>requests.includes('/api/admin/luxury/blind-box/requests/DC20261220001')).toBe(true);
 await expect(p.locator('.od-body')).toContainText('性能超跑');await screen('draw-detail');
 const drawn=rows.find(r=>r.number==='DC20261220001')!;
 Object.assign(drawn,{applicationId:'DRAW-ASSOC',status:'IN_REVIEW'});
 await goto('#applications?record=DRAW-ASSOC&view=credit');
 await expect(p.locator('.od-detail[data-line="draw"] .od-key')).toContainText(drawn.number);
 await expect(p.getByText('本申请信用核验',{exact:true})).toBeVisible();
 await expect.poll(()=>requests.includes('/api/admin/applications/DRAW-ASSOC/credit-review')).toBe(true);
 await link('原申请资料').click();await expect(p.locator('.od-body')).toContainText('性能超跑');
 await link('返回订单列表').click();
 await expect(stage('全部订单')).toContainText('12');await screen('draw');
 await goto('#orders?line=maincar&tab=orders');
 await expect(p.getByRole('heading',{name:'豪车主驾订阅订单'})).toBeVisible();
 await expect(stage('全部订单')).toContainText('12');await screen('maincar');
 await stage('已结束').click();await expect(p.locator('.od-table tbody tr')).toHaveCount(2);
 await screen('closed');
 await goto('#orders?line=maincar&order=MC20261220CABBCC0011223001');
 await expect(p.locator('.mc-status')).toHaveText('待审核');
 const legacy=rows.find(r=>r.line==='maincar'&&r.status==='NEEDS_INFO')!;
 Object.assign(legacy,{number:'MR-DEMO-OLD',source:'maincar',applicationId:'APP-DEMO-OLD',status:'IN_REVIEW'});
 requests.length=0;
 await goto('#luxury-maincar-requests?record=MR-DEMO-OLD');
 await expect(p.locator('.od-detail[data-line="maincar"] .od-key')).toContainText('MR-DEMO-OLD');
 await expect(p.locator('.od-body')).toContainText('申请信息');
 assert.ok(!requests.some(r=>r.includes('/maincar-requests?')),'no unrelated application list under a detail');
 await link('办理报价').click();
 await expect(p.getByText('处理概览',{exact:true}).first()).toBeVisible();
 await expect.poll(()=>requests.includes('/api/admin/applications/APP-DEMO-OLD')).toBe(true);
 await link('原申请资料').click();await expect(p.locator('.od-body')).toContainText('申请信息');
 await goto('#applications?record=APP-DEMO-OLD');
 await expect(p.getByText('处理概览',{exact:true}).first()).toBeVisible();
 Object.assign(legacy,{orderId:'ORDER-DEMO-OLD',status:'SIGN_CUSTOMER',stage:'sign'});
 await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(p.locator('.od-key')).toContainText('ORDER-DEMO-OLD');
 await expect(p.locator('.od-key')).toContainText('MR-DEMO-OLD');
 await link('返回订单列表').click();
 await expect(p.getByRole('heading',{name:'豪车主驾订阅订单'})).toBeVisible();
 await goto('#orders?line=maincar&stage=delivery');
 await expect(stage('待交付')).toHaveAttribute('aria-pressed','true');
 await expect(p.locator('.od-table tbody tr')).toHaveCount(1);
 await btn('重置').click();await expect(p.locator('.od-table tbody tr')).toHaveCount(12);
 await p.getByLabel('订单搜索').fill('苏晨');await stage('待审核').click();
 await expect(stage('全部订单')).toContainText('2');
 await expect(p.getByLabel('订单搜索')).toHaveValue('苏晨');
 await goto('#luxury-applications?record=LS20261220001');
 await expect(p.locator('.od-body')).toContainText('历史套餐');
 role='SUPPORT';requests.length=0;await goto('#orders?line=ev&record='+current.orderId+'&view=overview');await p.reload();
 await expect(p.getByRole('tab',{name:'订单概览',exact:true})).toBeVisible();
 await expect(p.getByRole('tab',{name:'客户与资质'})).toHaveCount(0);
 await expect(p.getByRole('tab',{name:'账单与支付'})).toHaveCount(0);
 await expect(p.getByRole('tab',{name:'结算与退款'})).toHaveCount(0);
 assert.ok(!requests.some(k=>k.includes('/credit-review')||k.includes('/qualifications')||k.includes('/bills')));
 assert.deepEqual(errors,[]);
});
