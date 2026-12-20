import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';
import {fields} from './maincar-order-model.ts';

test('运营后台 • 订单列表、预留、审核、指派交接及按实交起租在同一编号办理',async t=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  build:{write:false,minify:false,target:'es2022'}});
 const bundle=(Array.isArray(result)?result[0]:result) as {output:{fileName:string;code?:string;source?:string}[]};
 const browser=await chromium.launch({headless:true}).catch((e:Error)=>{if(!e.message.includes("Executable doesn't exist"))throw e;return chromium.launch({channel:'chrome',headless:true});});
 t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:1470,height:1000},serviceWorkers:'block'});p.setDefaultTimeout(5500);
 const base='/api/admin/luxury/maincar-orders',id='MC20261217AABBCC0011223344';
 const row:any={id,number:id,phase:'PENDING_REVIEW',revision:4,label:'待审核',next:'运营核对资料、车辆及保险',customer:{id:'person',name:'测试客户',mobile:'合成号码'},
  vehicle:{id:'car',brand:'法拉利',model:'488 Spider',year:2018,city:'上海',mileageKm:12500},fees:{monthlyFen:3899900,depositFen:7799800,totalFen:11699700},
  subscriptionMonths:3,createdAt:'2026-12-18T02:00:00Z',expiresAt:'2026-12-19T02:00:00Z',requestedStartDate:'2026-12-20',
  checks:{profileHash:'b'.repeat(64),realName:true,transactions:false,noticeValid:true,qualified:true,documents:{},contactAddress:'合成测试地址',
   drivingYears:6,credit:{authorized:true,version:2},insurance:{covered:true,disclosureHash:'6'.repeat(64),policies:[{id:'test',version:3,fileCount:1,policyType:'COMPULSORY_TRAFFIC',insurerSnapshot:'测试承保机构',policyNumberSnapshot:'测试交强险',startAt:'2026-09-01T00:00:00+08:00',endAt:'2027-09-01T00:00:00+08:00'},
    {id:'test-commercial',version:1,fileCount:1,policyType:'COMMERCIAL',insurerSnapshot:'测试承保机构',policyNumberSnapshot:'测试商业险',startAt:'2026-09-01T00:00:00+08:00',endAt:'2027-09-01T00:00:00+08:00'}]},
   stock:{ownerName:'合成出租人',plateNumber:'测试车牌',available:true,issues:[],city:'上海',year:2018,mileageKm:12500}}};
 const posted:{path:string;body:any}[]=[],errors:string[]=[],queries:string[]=[];
 p.on('pageerror',e=>errors.push(e.message));
 const dialogs:string[]=[];
  p.on('dialog',d=>{dialogs.push(d.message());void d.accept();});
 await p.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  const json=(data:unknown)=>route.fulfill({json:data});
  if(url.origin!=='https://desk.invalid')return route.abort();
  const asset=bundle.output.find(item=>item.fileName===(path==='/'?'index.html':path.slice(1)));
  if(asset)return route.fulfill({body:asset.code||asset.source,contentType:path==='/'?'text/html':path.endsWith('.css')?'text/css':'application/javascript'});
  if(request.method()==='POST'){
   assert.equal(request.headers()['x-csrf-token'],'local-only');
   const body=request.postDataJSON();posted.push({path,body});
   if(path===base+'/'+id+'/review'){
    if(body.decision==='NEEDS_INFO')Object.assign(row,{phase:'NEEDS_INFO',revision:5,label:'待补充资料',reason:body.reason});
    else Object.assign(row,{phase:'PENDING_SIGNATURE',revision:7,label:'待签约',orderId:id,next:'合同准备中'});
   }else if(path==='/api/admin/handover-tasks/task/assign')Object.assign(row,{phase:'HANDOVER',label:'待交车',delivery:{assignee:'交接甲'}});
   else if(path==='/api/admin/handovers/handover/complete')Object.assign(row,{phase:'ACTIVE',label:'订阅中',next:'按实际交车时间起算'});
   else throw Error('意外请求 '+path);
   return json(row);
  }
  if(path==='/api/admin/auth/me')return json({user:{id:'operator',role:'ADMIN',permissions:['*'],username:'演练账号'},csrfToken:'local-only'});
  if(path===base+'/settings')return json({revision:0,reviewHours:24,signingHours:24,ready:false,compatible:false});
  queries.push(path+url.search);
  if(path===base)return json({items:url.searchParams.get('queue')==='open'&&!row.orderId?[row]:[],total:url.searchParams.get('queue')==='open'&&!row.orderId?1:0,page:1,pageSize:20});
  if(path==='/api/admin/orders'&&url.searchParams.get('line')==='maincar')return json({items:[{id,createdAt:row.createdAt,vehicle:{...row.vehicle,plateNumber:'合成车牌',vin:'TEST-VEHICLE-01'},vehicleContext:'CONFIRMED',customer:row.customer,status:'AWAITING_SIGNATURE',businessKind:'LUXURY_MAINCAR',directCheckout:true,months:3,productName:'488 Spider',monthlyFeeAmount:3899900}],total:1,page:1,pageSize:12});
  if(path===base+'/'+id)return json(row);
  if(path==='/api/admin/handover-tasks/assignees')return json({items:[{id:'staff',name:'交接甲',username:'test'}],total:1});
  if(path.endsWith('customer-profile'))return route.fulfill({status:409,json:{error:{code:'QA',message:'测试资料暂不可读'}}});
  return json({items:[],total:0,page:1,pageSize:20});
 });
 const btn=(name:string)=>p.getByRole('button',{name,exact:true});
 const screen=async(name:string)=>{
  // Wait for the responsive menu to finish collapsing before recording the page.
  if((p.viewportSize()?.width??0)<992){
   await expect.poll(()=>p.locator('.inherited-admin-sider').evaluate(el=>el.getBoundingClientRect().width)).toBeLessThan(1);
  }
  if(process.env.ND_QA_SCREENSHOTS==='1'){
   const dir=root+'/.runtime/maincar-screens';await mkdir(dir,{recursive:true});
   await p.screenshot({path:dir+'/'+name+'.png'});
  }
 };
 await p.goto('https://desk.invalid/#applications');
 const nav=p.locator('.page-function-tabs');
 const tab=(name:string)=>nav.getByRole('link',{name,exact:true});
 const line=(name:string)=>p.locator('.ant-menu-submenu').filter({has:p.locator('.ant-menu-submenu-title',{hasText:'订单管理中心'})}).getByRole('menuitem',{name,exact:true});
 await expect(tab('申请')).toHaveAttribute('aria-current','page');
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/applications?')&&q.includes('line=ev')&&q.includes('queue=open'))).toBe(true);
 await expect(p.getByText('电车订阅申请',{exact:true})).toBeVisible();
 await expect(p.getByText('暂无待办理的电车订阅申请')).toBeVisible();
 await expect(p.getByPlaceholder('搜索申请编号、客户名或申请车辆')).toBeVisible();
 await screen('ev-intake');
 await p.getByLabel('筛选业务状态').selectOption('ALL');
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/applications?')&&q.includes('line=ev')&&!q.includes('queue=')&&!q.includes('status='))).toBe(true);
 await tab('正式订单').click();
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/orders?')&&q.includes('line=ev'))).toBe(true);
 await expect(p.getByText('电车订阅订单',{exact:true})).toBeVisible();
 await screen('ev-orders');
 await p.getByLabel('历史与待分类').selectOption('orders?line=unclassified');
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/orders?')&&q.includes('line=unclassified'))).toBe(true);
 await expect(nav.getByRole('link')).toHaveText(['申请','正式订单']);
 await tab('申请').click();
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/applications?')&&q.includes('line=unclassified')&&!q.includes('queue='))).toBe(true);
 await line('豪车抽卡订阅').click();
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/luxury/blind-box/requests?')&&q.includes('queue=open'))).toBe(true);
 await expect(p.getByText('暂无待办理的抽卡申请')).toBeVisible();
 const drawFilter=p.getByLabel('申请状态',{exact:false});
 assert.ok((await drawFilter.boundingBox())!.height>=32);
 await screen('draw-intake');
 await p.getByLabel('申请状态',{exact:false}).selectOption('');
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/luxury/blind-box/requests?')&&!q.includes('queue=')&&!q.includes('status='))).toBe(true);
 await expect(tab('申请')).toHaveAttribute('aria-current','page');
 await tab('正式订单').click();
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/admin/orders?')&&q.includes('line=draw'))).toBe(true);
 await expect(p.getByText('豪车抽卡订阅订单',{exact:true})).toBeVisible();
 await screen('draw-orders');
 await line('豪车主驾订阅').click();
 await expect.poll(()=>queries.some(q=>q.startsWith(base+'?')&&q.includes('queue=open'))).toBe(true);
 await expect(nav.getByRole('link')).toHaveText(['申请','正式订单']);
 await expect(p.getByRole('link',{name:id})).toBeVisible();
 await p.getByLabel('申请进度').selectOption('closed');
 await expect.poll(()=>queries.some(q=>q.startsWith(base+'?')&&q.includes('queue=closed'))).toBe(true);
 await expect(p.getByText('暂无已结束的申请')).toBeVisible();
 await p.getByLabel('申请进度').selectOption('open');
 await expect(p.getByRole('link',{name:id})).toBeVisible();
 await btn('预留设置').click();await expect(btn('保存设置并关联当前须知')).toBeDisabled();
 await btn('收起预留设置').click();await screen('list');
 await p.getByRole('link',{name:'审核',exact:true}).click();
 const state=p.locator('.mc-status');
 await expect(state).toHaveText('待审核');
 await expect(btn('审核通过并发起签约')).toBeDisabled();
 assert.equal(posted.length,0);
 await p.getByPlaceholder(/通过时留空/).fill('请补充驾驶证副页');
 await btn('退回补充资料').click();
 await expect(state).toHaveText('待补充资料');
 assert.equal(posted[0].body.decision,'NEEDS_INFO');
 Object.assign(row,{phase:'PENDING_REVIEW',revision:6,label:'待审核',reason:'',supplement:'已补交副页'});
 row.checks.signingReview=true;
 await btn('重新核对').click();await expect(state).toHaveText('待审核');
 await expect(p.getByText(/仅本单可发起真实签约/)).toBeVisible();
 await expect(p.getByText(/交强险 · 测试承保机构/)).toBeVisible();
 await expect(p.getByText(/商业险 · 测试承保机构/)).toBeVisible();
 await expect(p.locator('.mc-policy').first()).toContainText('00:00:00');
 await expect(p.getByText(/保险责任与披露内容|保单凭证编号|说明与告知记录编号|已核对被保车辆/)).toHaveCount(0);
 await expect(p.getByText(/电子交接单/)).toBeVisible();
 await screen('review');
 for(const [width,height] of [[1280,800],[950,760],[390,844]]){
  await p.setViewportSize({width,height});
  assert.equal(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2),true,'订单详情横向溢出 '+width);
 }
 await p.setViewportSize({width:1470,height:1000});
 await p.locator('.mc-board select').selectOption('GE750');
 for(const check of await p.locator('.mc-check input').all())await check.check();
 for(const [,label] of fields)await p.getByLabel(label,{exact:true}).fill('合成'+label);
 await p.getByLabel('约定交付安排').fill('上海合成交付中心');
 await btn('审核通过并发起签约').click();await expect(state).toHaveText('待签约');
 assert.ok(dialogs.some(d=>d.includes('真实签约')&&d.includes(id)));
 assert.equal(posted[1].body.confirmSigningReview,true);
 assert.equal(posted[1].body.insuranceHash,'6'.repeat(64));
 assert.ok(!('insuranceChecked' in posted[1].body));
 assert.equal(posted[1].body.revision,6);assert.equal(posted[1].body.decision,'APPROVED');
 await expect(tab('正式订单')).toHaveAttribute('aria-current','page');
 await tab('正式订单').click();
 await expect(p.getByRole('button',{name:id,exact:true})).toBeVisible();
 const action=p.locator('.order-list-table tbody .action-cell').first();
 for(const width of [1470,1280,950,390]){
  await p.setViewportSize({width,height:900});
  assert.ok(await action.evaluate(cell=>cell.scrollWidth<=cell.clientWidth+1&&Array.from(cell.children).every(link=>
   link.getBoundingClientRect().right<=cell.getBoundingClientRect().right+1)),'正式订单操作列被截断 '+width);
 }
 await p.setViewportSize({width:1470,height:1000});
 if(await action.getByText('关闭办理').count()){
  const cancelLink=await action.getByText('关闭办理').getAttribute('href');
  assert.ok(cancelLink?.includes('line=maincar')&&cancelLink.includes('tab=orders')&&cancelLink.includes('view=cancellation'));
 }
 await screen('formal-list');
 await p.getByRole('button',{name:id,exact:true}).click();
 await expect(state).toHaveText('待签约');
 Object.assign(row,{phase:'PENDING_SIGNATURE',label:'待出租方签署',next:'客户已签署，等待出租方签署',signingReady:false,signingStep:'OWNER',canCancel:false});
 await btn('重新核对').click();await expect(state).toHaveText('待出租方签署');
 await expect(p.getByText('客户已签署，等待出租方签署',{exact:true})).toBeVisible();
 await expect(p.getByText(/审核通过并发起签约已提交/)).toHaveCount(0,{timeout:1200});
 await expect(p.getByText(/正在准备合同/)).toHaveCount(0);
 await expect(btn('审核通过并发起签约')).toHaveCount(0);
 await expect(btn('指派交接')).toHaveCount(0);
 for(const width of [1280,950,390]){
  await p.setViewportSize({width,height:844});
  assert.ok(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await screen('signing-'+width);
 }
 await p.setViewportSize({width:1470,height:1000});
 Object.assign(row,{label:'合同归档中',signingStep:'ARCHIVING',next:'各方已签署，等待归档核验'});
 await btn('重新核对').click();await expect(state).toHaveText('合同归档中');
 await expect(p.getByText(/正在准备合同/)).toHaveCount(0);assert.equal(posted.length,2);
 for(const key of ['signingReady','signingStep','canCancel'])delete row[key];
 Object.assign(row,{phase:'EXCEPTION',label:'首期待核对',next:'请在本单核对账单及收款记录',issue:'履约保证金账单已作废'});
 await btn('重新核对').click();await expect(state).toHaveText('首期待核对');
 await expect(p.getByText('履约保证金账单已作废',{exact:true})).toBeVisible();
 await expect(btn('指派交接')).toHaveCount(0);
 Object.assign(row,{label:'交付复核中',next:'请核对交付条件',
  issue:'首期已核清，商业险保障缺口，2026-12-20 00:00:01 至 2027-01-16 10:00:00（北京时间，截止时刻不含）',
  bills:[{type:'SUBSCRIPTION',amount:row.fees.monthlyFen,status:'PAID'},{type:'DEPOSIT',amount:row.fees.depositFen,status:'PAID'}]});
 await btn('重新核对').click();await expect(state).toHaveText('交付复核中');
 await expect(p.getByText(/商业险保障缺口.*00:00:01/)).toBeVisible();
 await expect(p.locator('.mc-line').filter({hasText:/已核清/})).toHaveCount(2);
 assert.equal(posted.length,2);
 for(const width of [1280,950,390]){
  await p.setViewportSize({width,height:844});
  assert.ok(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await screen('initial-'+width);
 }
 await p.setViewportSize({width:1470,height:1000});
 delete row.issue;
 Object.assign(row,{phase:'PENDING_ASSIGNMENT',label:'待安排交付',delivery:{taskId:'task',taskVersion:8}});
 await btn('重新核对').click();await expect(state).toHaveText('待安排交付');
 await p.getByLabel('交接人员',{exact:true}).selectOption('staff');await btn('指派交接').click();await expect(state).toHaveText('待交车');
 Object.assign(row,{phase:'HANDOVER',label:'交接异议处理中',next:'请现场人员核对异议、修订后重新发布',
  delivery:{taskId:'task',assignee:'交接员',handoverId:'old',revision:1,status:'OBJECTION_SUBMITTED'}});
 await btn('重新核对').click();await expect(state).toHaveText('交接异议处理中');
 await expect(btn('确认起租')).toHaveCount(0);
 const handover={taskId:'task',assignee:'交接员',handoverId:'handover',revision:3,status:'CUSTOMER_CONFIRMED',
  actualAt:'2026-12-20T06:35:08Z',customerConfirmedAt:'2026-12-20T06:46:10Z',readingKm:12506};
 Object.assign(row,{phase:'CONFIRM_START',label:'待起租确认',next:'请核对实际交付时间',delivery:{...handover,canStart:false}});
 await btn('重新核对').click();await expect(state).toHaveText('待起租确认');
 await expect(btn('确认起租')).toHaveCount(0,{timeout:1200});
 Object.assign(row,{phase:'EXCEPTION',label:'起租条件待核对',issue:'商业险保障缺口，14:35:07 至 14:35:08'});
 await btn('重新核对').click();await expect(state).toHaveText('起租条件待核对');
 await expect(btn('确认起租')).toHaveCount(0);
 assert.equal(posted.length,3);
 delete row.issue;
 Object.assign(row,{phase:'CONFIRM_START',label:'待起租确认',delivery:{...handover,canStart:true}});
 await btn('重新核对').click();await expect(state).toHaveText('待起租确认');
 await expect(p.locator('.mc-board')).toContainText('14:35:08');
 await expect(p.locator('.mc-board')).toContainText('14:46:10');
 await expect(p.locator('.mc-board')).toContainText('第 3 版');
 for(const width of [1280,950,390]){
  await p.setViewportSize({width,height:844});
  assert.ok(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  const start=btn('确认起租');
  await start.scrollIntoViewIfNeeded();
  await screen('delivery-'+width);
  assert.ok(await start.evaluate(el=>{
   const rect=el.getBoundingClientRect();
   return el.contains(document.elementFromPoint(rect.left+5,rect.top+rect.height/2));
  }),'导航不遮挡起租按钮');
 }
 await p.setViewportSize({width:1470,height:1000});
 await btn('确认起租').click();await expect(state).toHaveText('订阅中');
 Object.assign(row,{confirmedAt:'2026-12-20T07:01:20Z',activeSince:handover.actualAt,
  delivery:{...handover,status:'COMPLETED',canStart:false,assignee:undefined}});
 await btn('重新核对').click();await expect(p.locator('.mc-board')).toContainText('15:01:20');
 await expect(btn('确认起租')).toHaveCount(0);
 await expect(p.locator('.mc-board')).not.toContainText('待指派');
 const day=86400000;
 Object.assign(row,{phase:'PAUSED',label:'恢复预约待确认',next:'等待平台确认交付安排',usage:{
  status:'PAUSED',asOf:'2027-01-12T07:44:25Z',validUntil:'2027-12-20T06:35:08Z',requestedStartDate:'2027-01-16',
  remainingMs:80*day,prepaidRemainingMs:20*day,nextDueAt:null}});
 await btn('重新核对').click();await expect(state).toHaveText('恢复预约待确认');
 const use=p.locator('.mc-usage');
 for(const label of ['80 天','20 天','预约恢复','2027-01-16','2027-12-20'])await expect(use).toContainText(label);
 await expect(use).not.toContainText('下期付款');
 Object.assign(row.usage,{deliveryCar:{brand:'法拉利',model:'488 Spider',year:2019}});
 Object.assign(row,{phase:'PENDING_ASSIGNMENT',label:'恢复交车待安排',next:'等待指派交接人员',reservedPlate:'合成号牌',
  delivery:{resumed:true,taskId:'second',taskVersion:0,canStart:false}});
 await btn('重新核对').click();await expect(state).toHaveText('恢复交车待安排');
 await expect(use).toContainText('488 Spider 2019 款');
 await expect(use).toContainText('合成号牌');
 await expect(p.locator('.mc-board')).not.toContainText('首期账单');
 await expect(btn('指派交接')).toBeDisabled();
 await p.getByLabel('交接人员',{exact:true}).selectOption('staff');
 await expect(btn('指派交接')).toBeEnabled();
 for(const width of [1280,950,390]){
  await p.setViewportSize({width,height:844});
  await btn('指派交接').scrollIntoViewIfNeeded();
  await screen('resume-'+width);
  assert.ok(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await btn('指派交接').click({trial:true});
 }
 await p.setViewportSize({width:1470,height:1000});
 Object.assign(row,{phase:'CONFIRM_HANDOVER',label:'待客户确认',delivery:{...handover,resumed:true,canStart:false,
  handoverId:'next',status:'PUBLISHED',customerConfirmedAt:null,actualAt:'2027-01-16T07:44:25Z'}});
 await btn('重新核对').click();await expect(state).toHaveText('待客户确认');
 await expect(p.locator('.mc-board')).toContainText('本次恢复交接');
 await expect(p.locator('.mc-board')).not.toContainText('15:01:20');
 await expect(btn('确认起租')).toHaveCount(0);
 const refund={orderId:id,kind:'VOLUNTARY_TERMINATION',state:'PARTIAL',depositAppliedFen:3944900,
  rent:{dueFen:2599933,refundedFen:2599933},deposit:{dueFen:3854900,refundedFen:0},remainingFen:3854900};
 Object.assign(row,{phase:'SETTLING',label:'待结算',next:'部分款项已退，等待核对剩余退款',orderId:id,
  usage:undefined,delivery:undefined,refundProgress:refund});
 await btn('重新核对').click();await expect(state).toHaveText('待结算');
 const summary=p.locator('.mc-refund');
 for(const word of ['本次结算','部分已退','应退','已退','订阅费','25,999.33','保证金冲抵','39,449.00','待退合计','38,549.00'])
  await expect(summary).toContainText(word);
 await expect(summary).not.toContainText('116,997.00');
 await expect(p.locator('.mc-board a[href="#orders?record='+id+'"]')).toBeVisible();
 for(const width of [1280,950,390]){
  await p.setViewportSize({width,height:844});await summary.scrollIntoViewIfNeeded();
  await screen('refund-'+width);
  assert.ok(await p.locator('.mc-board').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
 }
 Object.assign(refund,{state:'REFUNDED',remainingFen:0,deposit:{dueFen:3854900,refundedFen:3854900}});
 row.next='退款已核实，等待结清核对';await btn('重新核对').click();
 await expect(summary).toContainText('退款已核实');await expect(state).toHaveText('待结算');
 Object.assign(refund,{orderId:'another'});
 await btn('重新核对').click();await expect(summary).not.toContainText('25,999.33');
 await expect(summary).toContainText('退款信息待核对');
 await expect(p.locator('.mc-board')).not.toContainText('退款已核实');
 Object.assign(refund,{orderId:id,remainingFen:1});
 await btn('重新核对').click();await expect(summary).not.toContainText('38,549.00');
 Object.assign(row,{phase:'COMPLETED',label:'已完成',next:'查看结清记录',refundProgress:undefined});
 await btn('重新核对').click();await expect(state).toHaveText('已完成');await expect(summary).toHaveCount(0);
 assert.equal(posted.length,4);assert.deepEqual(Object.keys(posted[3].body).sort(),['idempotencyKey','revision']);
 assert.equal(posted[3].body.revision,3);assert.deepEqual(errors,[]);
});
