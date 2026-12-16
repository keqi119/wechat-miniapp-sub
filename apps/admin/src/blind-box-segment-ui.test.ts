import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect} from '@playwright/test';

test('抽卡服务月从实际交车起算，整月与提前还车分列，无权限和待核不泄露前次结果',async()=>{
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import '/src/style.css';
 import {SegmentCalendar} from '/src/luxury/segment-calendar';
 api.setSession({user:{id:'staff',username:'测试',role:'ADMIN',permissions:['luxury-settlements.read','luxury-settlements.write','luxury.read','luxury.write','files.write']},csrfToken:'test'});
 createRoot(document.getElementById('root')).render(<SegmentCalendar orderId="demo" refreshKey={0} write={!location.search}/>);`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'usage',resolveId:id=>id==='virtual:ledger.tsx'?id:undefined,load:id=>id==='virtual:ledger.tsx'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:ledger.tsx'}}});
 const output:any[]=(Array.isArray(built)?built[0]:built as any).output;
 const b=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
 const dir='.artifacts/draw-segments';await mkdir(dir,{recursive:true});
 const at=(date:string)=>Date.parse(date+'T09:00:00+08:00');
 const month=[at('2027-01-31'),at('2027-02-28'),at('2027-03-31'),at('2027-04-30')];
 function sampleMaturity(){
 const day=86400000,firstAt=Date.parse('2027-01-31T09:00:00+08:00'),expiresAt=Date.parse('2028-01-31T09:00:00+08:00');
 const amounts={months:3,paidMonths:2,monthlyFen:120003,usedMs:40*day,expiredMs:50*day,paidExpiredMs:20*day,
  minimumFen:360009,paidRentFen:240006,outstandingFen:120003,excludedFen:60001,chargeFen:60002,
  depositFen:200000,depositReceivedFen:200000,priorAppliedFen:5000,priorReservedFen:10000,priorReturnedFen:0,
  availableFen:185000,depositUseFen:60002,refundFen:124998,balanceDueFen:0};
 return {revision:2,sourceHash:'c'.repeat(64),state:'PRESENTED',termState:'EXPIRED',actions:['ACCEPT','OBJECT'],
  cause:'SUPPLIER',firstAt,expiresAt,receivedAt:firstAt+40*day,amounts,
  note:'已核实供车中断，按确认记录免计部分费用。',customerNote:''};
}
 let received=false,refunded=false;
 const closures:Record<string,unknown>[]=[];
 const maturityCommands:any[]=[];
 let scenario='early',reads=0;
 const errors:string[]=[];
 let readsPause=0,paused=false,flaky=true;
 const flexCommands:any[]=[];
 const resumes:any[]=[];
 const getResume=()=>({orderId:'demo',revision:1+resumes.length,enabled:true,sourceHash:'c'.repeat(64),
  state:resumes.length?'APPROVED':'REQUESTED',location:'本地交接点',requestedAt:at('2027-03-14'),plannedAt:at('2027-03-27'),
  asOf:at('2027-03-15'),earliestResumeAt:at('2027-03-19'),expiresAt:at('2028-01-31'),scarce:false,
  ...(resumes.length?{endsAt:at('2027-04-26'),returnLocation:resumes[0].returnLocation,receiver:resumes[0].receiver,allocationStatus:'READY',allocationId:'resume-car'}:
   {availableVehicles:2}),actions:resumes.length?['CANCEL']:['APPROVE','DECLINE']});
 const flexApproval=()=>({orderId:'demo',state:flexCommands.length?'APPROVED':'REQUESTED',
   asOf:at('2027-03-12'),enabled:true,revision:flexCommands.length+1,sourceHash:'e'.repeat(64),
   requestedAt:at('2027-03-11'),plannedAt:at('2027-03-14'),actions:flexCommands.length?[]:['APPROVE','DECLINE'],
   location:flexCommands[0]?.location??'',receiver:flexCommands[0]?.receiver??'',reason:'',
   effectiveAt:null,approvedAt:flexCommands.length?at('2027-03-12'):null,earliestResumeAt:null});
 const commands:Array<{action:string;reason:string;idempotencyKey:string;revision:number;sourceHash:string}>=[];
 function pause(){
  const blocked=scenario==='stale',custody=scenario==='arrange',closed=scenario==='closed';
  return {orderId:scenario==='confused'?'foreign':'demo',policy:'R4_B08_PAUSE_V1',revision:paused?3:2,sourceHash:'b'.repeat(64),
   state:paused?'APPROVED':custody?'REQUESTED':'SUBMITTED',enabled:!closed,hasReturned:!custody,
   actions:paused?[]:custody?['ARRANGE','DECLINE']:blocked?['DECLINE']:['APPROVE','DECLINE'],blocked:blocked?'CHANGED':null,
   effectiveAt:paused?at('2027-03-10'):null,expiresAt:at('2028-01-28'),total:6,depositFen:custody?null:8000000,
   consent:custody?null:'我自愿提前结束本段用车并保留剩余订阅资格。不足一个服务月按整月计算。',
   preview:custody?null:{used:2,balance:4,paidUnusedMonths:1,monthlyFen:4000000,paidFen:12000000,consumedRentFen:8000000,heldRentFen:4000000,
    depositReview:false,returnedAt:at('2027-03-10'),expiresAt:at('2028-01-28'),usedDays:10,monthDays:31,partial:true,allowance:484},
   history:[{action:'REQUEST',at:at('2027-03-03'),reason:''},...custody?[]:[{action:'CONFIRM',at:at('2027-03-11'),reason:''}],
    ...paused?[{action:'APPROVE',at:at('2027-03-12'),reason:'收车和预付款已核对。'}]:[]]};
 }
 function drawLedger(days=40,paid=2){
 const day=86_400_000,first=Date.parse('2027-01-31T09:00:00+08:00'),expiresAt=Date.parse('2028-01-31T09:00:00+08:00');
 const balance={subscriptionMonths:3,entitlementDays:90,validityMonths:12,daysPerMonth:30,minimumMonths:3,payment:'MONTHLY_ADVANCE',
  pauseNoticeHours:72,minimumPauseDays:7,firstAt:first,asOf:first+days*day,paidMonths:paid,usedMs:days*day,totalLeftMs:(90-days)*day,
  paidLeftMs:(paid*30-days)*day,expiredMs:0,unpaidUsedMs:0,continuousMs:days*day,expiresAt,minimumShortfallMonths:0,
  state:'ACTIVE',earliestPauseAt:first+days*day,earliestResumeAt:null,rotationAt:first+60*day,noticeBy:first+57*day};
 const months=Array.from({length:paid},(_,i)=>({month:i+1,from:first+i*30*day,to:first+(i+1)*30*day,
  usedMs:Math.min(30,days-i*30)*day,allowance:1500,verifiedKm:i?35:60,readingPending:i===paid-1,drives:1}));
 return {ruleVersionId:'BLIND_BOX_FLEX_30D_V1',total:3,minimum:3,kilometers:1500,effective:first,expiresAt,expired:false,
  balance,segments:[{state:balance.state,delivered:first,reservedFrom:first-60_000,months}]};
}
 function fixture(){
  if(scenario==='expired'){
   const row=drawLedger(),day=86400000,due=row.expiresAt;
   Object.assign(row.balance,{asOf:due,state:'EXPIRED',totalLeftMs:0,paidLeftMs:0,expiredMs:50*day,minimumShortfallMonths:1,
    earliestPauseAt:null,earliestResumeAt:null,rotationAt:null,noticeBy:null});
   row.segments[0].state='EXPIRED';
   const expiryNotices=[7,30].map(stage=>({notificationId:'note-'+stage,stage,
    title:stage===7?'抽卡订阅即将到期':'抽卡订阅有效期提醒',content:'到期前可预约恢复用车。请核对剩余时长。',
    expiresAt:due,totalLeftMs:50*day,paidLeftMs:20*day,sentAt:due-stage*day,readAt:stage===7?null:due-29*day}));
   return {...row,expired:true,orderId:'demo',expiryNotices};
  }
  if(scenario==='resume'){
   const row=drawLedger();
   Object.assign(row.balance,{asOf:at('2027-03-15'),state:'PAUSED',earliestPauseAt:null,earliestResumeAt:at('2027-03-19'),rotationAt:null,noticeBy:null});
   row.segments[0].state='PAUSED';
   return {...row,orderId:'demo'};
  }
  if(scenario==='excuse'){
   const row=drawLedger(4,1);
   Object.assign(row.balance,{state:'RETURNED',rotationAt:null,noticeBy:null,earliestPauseAt:null});
   row.segments[0].state='RETURNED';
   return {orderId:'demo',...row};
  }
  if(scenario==='exchange'){
   const row=drawLedger(30,1);
   return {orderId:'demo',...row,balance:{...row.balance,designatedDueAt:row.balance.asOf+86400000}};
  }
  if(scenario==='flex')return {orderId:'demo',...drawLedger()};
  const gap=scenario==='review',empty=scenario==='empty',using=scenario==='using';
  return {orderId:scenario==='wrong'?'foreign':'demo',total:6,minimum:3,kilometers:1500,
   effective:at('2027-01-28'),expiresAt:at('2028-01-28'),expired:false,
   segments:[{id:'s01',reservedFrom:month[0],reservedMonths:3,limit:month[3],
    first:empty?null:month[0],returned:using||empty?null:at('2027-03-10'),
    state:empty?'NOT_DELIVERED':using?'IN_USE':'EARLY_RETURN',flags:gap?['GAP']:[],full:empty?0:1,
    voluntary:gap||empty||using?null:{used:2,balance:4},
    months:empty?[]:['FULL',gap?'REVIEW':using?'ACTIVE':'PARTIAL',using?'FUTURE':'UNUSED'].map((state,i)=>({
     month:i+1,state,from:month[i],to:month[i+1],days:[28,31,30][i],serviceDays:[28,gap?null:10,null][i],
     allowance:[1500,gap?null:using?1500:484,null][i],drives:[1,2,0][i],
    }))}]};
 }
 try{
  const page=await b.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),{pathname:p}=new URL(req.url());
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px}#root{max-width:1120px;margin:0 auto}</style><div id="root"></div>'+
    output.filter(a=>a.fileName.endsWith('.css')).map(a=>'<link rel="stylesheet" href="/'+a.fileName+'">').join('')+
    '<script type="module" src="/'+output.find(a=>a.isEntry).fileName+'"></script>'});
   const a=output.find(a=>'/'+a.fileName===p);
   if(a)return route.fulfill({contentType:a.code?'text/javascript':'text/css',body:a.code??a.source});
   if(p==='/api/admin/luxury/blind-box/orders/demo/segments'&&req.method()==='GET'){
    reads++;return route.fulfill({json:fixture()});
   }
   if(p==='/api/admin/luxury/blind-box/orders/demo/maturity/closure'){
    if(req.method()==='POST'){
     closures.push(req.postDataJSON());
     if(closures.length===1)return route.abort();
    }
    const completed=closures.length>1;
    return route.fulfill({json:{orderId:'demo',revision:completed?14:13,sourceHash:(completed?'a':refunded?'b':'c').repeat(64),
     status:completed?'COMPLETED':refunded?'READY':'WAITING',blockers:refunded?[]:['REFUND_PENDING'],canFinalize:refunded&&!completed}});
   }
   if(p==='/api/admin/luxury/blind-box/orders/demo/maturity'){
    if(req.method()==='POST')maturityCommands.push(req.postDataJSON());
    const v=sampleMaturity();
    if(received){
     const applied=maturityCommands.some(r=>r.action==='EXECUTE');
     const posting={confirmedAt:v.expiresAt,postedAt:v.expiresAt+60000,appliedFen:v.amounts.depositUseFen,
      unpaidFen:0,chargeBillId:null,returnedFen:refunded?124998:20000,refundPendingFen:refunded?0:104998,refundDueAt:v.expiresAt+10*86400000};
     return route.fulfill({json:{...v,orderId:'demo',blockers:[],supplyReview:true,noticeCount:2,sourceHash:(applied?'e':'d').repeat(64),
      state:applied?'EXECUTED':'ACCEPTED',revision:applied?4:3,actions:applied?[]:['EXECUTE'],
      evidence:[{id:'proof',size:234}],...(applied?{posting}:{})}});
    }
    return route.fulfill({json:{...v,orderId:'demo',blockers:[],supplyReview:true,noticeCount:2,
     state:maturityCommands.length?'PRESENTED':'PROPOSED',revision:maturityCommands.length?2:1,
     actions:maturityCommands.length?['WITHDRAW']:['REVIEW','WITHDRAW'],evidence:[{id:'proof',size:234}]}});
   }
   if(p==='/api/admin/luxury/blind-box/orders/demo/advance')return route.fulfill({json:{
    state:'DUE',kind:'DESIGNATED',sequence:2,amountFen:4512300,enabled:true,until:Date.parse('2027-03-03T09:00:00+08:00')}});
   if(p==='/api/admin/luxury/blind-box/orders/demo/flex-resume'){
    if(req.method()==='POST')resumes.push(req.postDataJSON());
    return route.fulfill({json:getResume()});
   }
   if(p==='/api/admin/luxury/blind-box/orders/demo/flex-pause'){
    if(scenario==='excuse')return route.fulfill({json:{orderId:'demo',state:'REVIEW',revision:0,enabled:true,
     exchangeReturnedAt:drawLedger(4,1).balance.asOf,sourceHash:'e'.repeat(64),actions:['EXCUSE']}});
    if(scenario==='exchange')return route.fulfill({json:{orderId:'demo',state:'NONE',revision:0,enabled:true,
     asOf:at('2027-03-02'),sourceHash:'e'.repeat(64),actions:[]}});
    if(scenario==='resume')return route.fulfill({json:{...flexApproval(),state:'PAUSED',effectiveAt:at('2027-03-12'),
     requestedAt:at('2027-03-09'),plannedAt:at('2027-03-12'),earliestResumeAt:at('2027-03-19'),actions:[]}});
    if(req.method()==='POST')flexCommands.push(req.postDataJSON());
    return route.fulfill({json:flexApproval()});
   }
   if(p==='/api/admin/luxury/blind-box/orders/demo/pause'){
    if(req.method()==='GET'){readsPause++;return route.fulfill({json:pause()});}
    if(req.method()==='POST'){
     commands.push(req.postDataJSON());paused=true;
     if(flaky){flaky=false;return route.abort();}
     return route.fulfill({json:pause()});
    }
   }
   errors.push(p);return route.abort();
  });
  await page.goto('https://segment.test/');
  assert.equal(reads,0);
  const opener=page.getByRole('button',{name:'核对服务月'});
  await opener.click();
  for(const [key,label] of [['early','预计剩余 4 个月'],['review','交接之间存在空档'],['using','使用中'],['empty','尚未实际交车'],['flex','已付可用'],['exchange','指定车约定归还'],['excuse','指定车已收回'],['resume','待安排恢复'],['expired','到期提醒记录'],['wrong','与当前订单不一致']]){
   scenario=key;
   if(key!=='early')await page.getByRole('button',{name:'刷新服务月'}).click();
   const panel=page.locator('.draw-ledger');
   await expect(panel).toContainText(label);
   if(key==='early'){
    await expect(panel).toContainText('484 公里');
    await expect(panel).toContainText('2027-02-28');
   }else await expect(panel).not.toContainText('484 公里');
   if(key==='expired'){
    const history=panel.locator('.draw-expiry-history');
    await expect(history).toContainText('2028-01-24');
    await expect(history).toContainText('2028-01-02');
    await expect(history).toContainText('未读');await expect(history).toContainText('已读');
    await expect(history).toContainText('50 天');await expect(history).toContainText('20 天');
    await expect(panel).toContainText('最低付费承诺待核对 1 个月');
    await history.getByText('抽卡订阅即将到期').click();
    await expect(history.getByText('到期前可预约恢复用车。请核对剩余时长。').first()).toBeVisible();
    await expect(history.getByRole('button')).toHaveCount(0);
    const sheet=panel.locator('.draw-maturity');
    await sheet.getByRole('button',{name:'核对到期结算'}).click({timeout:2500});
    await expect(sheet).toContainText('待独立复核');
    await expect(sheet).toContainText('600.01');await expect(sheet).toContainText('1,249.98');
    await expect(sheet).toContainText('其中已付未用');await expect(sheet).toContainText('20 天');
    await expect(sheet.getByRole('link')).toHaveAttribute('href','/api/admin/luxury/blind-box/orders/demo/maturity/files/proof');
    const review=sheet.getByRole('button',{name:'复核并交客户核对'});
    await expect(review).toBeDisabled();
    await sheet.getByRole('checkbox').check();
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await sheet.screenshot({path:dir+'/maturity-'+width+'.png'});
    }
    await review.click();await expect(sheet).toContainText('待客户核对');
    assert.equal(maturityCommands.length,1);assert.deepEqual(Object.keys(maturityCommands[0]).sort(),['action','idempotencyKey','revision','sourceHash']);
    assert.equal(maturityCommands[0].revision,1);assert.equal(maturityCommands[0].action,'REVIEW');
    received=true;
    await sheet.getByRole('button',{name:'刷新结算'}).click();
    await expect(sheet).toContainText('客户已确认');
    const post=sheet.getByRole('button',{name:'确认入账'});
    await expect(post).toBeDisabled();
    await sheet.getByRole('checkbox').check();
    await expect(post).toBeEnabled();
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await sheet.screenshot({path:dir+'/accepted-'+width+'.png'});
    }
    await post.click();await expect(sheet).toContainText('已入账');
    assert.equal(maturityCommands.length,2);
    assert.deepEqual(Object.keys(maturityCommands[1]).sort(),['action','confirmed','idempotencyKey','revision','sourceHash']);
    assert.equal(maturityCommands[1].action,'EXECUTE');assert.equal(maturityCommands[1].revision,3);
    assert.equal(maturityCommands[1].confirmed,true);assert.equal(maturityCommands[1].sourceHash,'d'.repeat(64));
    await expect(sheet).toContainText('待退保证金');await expect(sheet).toContainText('1,049.98');
    await expect(sheet).toContainText('200.00');await expect(sheet).toContainText('退款截止');
    await expect(sheet).not.toContainText('拟退保证金');await expect(sheet.getByRole('checkbox')).toHaveCount(0);
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await sheet.screenshot({path:dir+'/posted-'+width+'.png'});
    }
    await expect(sheet).toContainText('退款尚未全部到账');
    const finish=sheet.getByRole('button',{name:'确认结清订单'});
    await expect(finish).toHaveCount(0);
    refunded=true;
    await sheet.getByRole('button',{name:'刷新结算'}).click();
    await expect(sheet).toContainText('本次保证金已退回');await expect(sheet).toContainText('入账前已预留');
    await expect(sheet).not.toContainText('其他待退及预留');
    await expect(finish).toBeDisabled();
    await sheet.getByRole('checkbox').check();
    await expect(finish).toBeEnabled();
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await sheet.screenshot({path:dir+'/closure-'+width+'.png'});
    }
    await finish.click();
    await sheet.getByRole('button',{name:'重试原结清请求'}).click();
    assert.equal(closures.length,2);assert.deepEqual(closures[1],closures[0]);
    assert.deepEqual(Object.keys(closures[1]).sort(),['confirmed','idempotencyKey','revision','sourceHash']);
    assert.equal(closures[1].revision,13);assert.equal(closures[1].confirmed,true);assert.equal(closures[1].sourceHash,'b'.repeat(64));
    await expect(sheet).toContainText('订单已结清');await expect(finish).toHaveCount(0);
    await sheet.getByRole('button',{name:'收起到期结算'}).click();
   }
   if(key==='flex'){
    await expect(panel).toContainText('50 天');
    await expect(panel).toContainText('20 天');
    await expect(panel).toContainText('35 公里');
    await expect(panel).toContainText('40 天');
    await expect(panel).not.toContainText('本段预约');
    await expect(panel).not.toContainText('提前还车待核对');
    const book=panel.locator('.draw-flex-pause');
    await expect(book).toContainText('待安排收车');
    await expect(book).toContainText('2027-03-14');
    const approve=book.getByRole('button',{name:'确认收车安排'});
    await expect(approve).toBeDisabled();
    await book.getByLabel('交还地点').fill('本地交接点');
    await book.getByLabel('接收服务点或人员').fill('合成服务点');
    await expect(approve).toBeEnabled();
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:820});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     await book.screenshot({path:dir+'/requested-'+width+'.png'});
    }
    await approve.click();
    await expect(book).toContainText('待实际收车');
    await expect(book).toContainText('本地交接点');
    await expect(book).not.toContainText('暂停已生效');
    assert.equal(flexCommands.length,1);
    const input=flexCommands[0];
    assert.equal(input.revision,1);assert.equal(input.sourceHash,'e'.repeat(64));
    assert.equal(input.action,'APPROVE');assert.equal(input.receiver,'合成服务点');assert.ok(input.idempotencyKey.length>=8);

   }
   if(key==='exchange'){
    await expect(panel).toContainText('2027-03-03');
    await expect(panel).toContainText('指定车使用中');
    await expect(panel).toContainText('45,123.00');
    await expect(panel).not.toContainText('本车满 720 小时');
   }
   if(key==='excuse'){
    const entry=panel.locator('.draw-flex-pause');
    await expect(entry).toContainText('2027-02-04');
    await expect(entry).toContainText('正常返程请继续办理交车');
    await entry.getByText('核对非客户原因交还').click();
    await expect(entry).toContainText('释放尚未交付的返程车');
    await expect(entry.getByRole('button',{name:'确认交还原因并暂停'})).toBeDisabled();
   }
   if(key==='resume'){
    const restore=panel.locator('.draw-resume');
    await expect(panel.getByRole('button',{name:/刷新/})).toHaveCount(1);
    await expect(panel.locator('.draw-flex-pause').first()).toHaveClass(/draw-resume/);
    await expect(panel.getByText('上次交还记录')).toBeVisible();
    await expect(restore).toContainText('可用实车');
    await expect(restore).toContainText('2 台');
    await expect(restore).toContainText('2027-03-27');
    const accept=restore.getByRole('button',{name:'确认安排并预留实车'});
    await expect(accept).toBeDisabled();
    await restore.getByLabel('交接服务点或人员').fill('本地交接站');
    await restore.getByLabel('计划交还地点').fill('本地交还点');
    await expect(accept).toBeEnabled();
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:820});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     await restore.screenshot({path:dir+'/resuming-'+width+'.png'});
    }
    await accept.click();
    await expect(restore).toContainText('待客户免费首抽');
    await expect(restore).toContainText('本地交还点');
    assert.equal(resumes.length,1);assert.equal(resumes[0].sourceHash,'c'.repeat(64));
    assert.equal(resumes[0].action,'APPROVE');assert.equal(resumes[0].receiver,'本地交接站');
    await restore.getByText('取消本次预约',{exact:true}).click();
    await expect(restore.getByRole('button',{name:'确认取消预约'})).toBeDisabled();
   }
   if(key==='wrong')continue;
   for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await panel.screenshot({path:dir+'/'+key+'-'+width+'.png'});
   }
  }
  assert.equal(reads,10);assert.deepEqual(errors,[]);
  await page.getByRole('button',{name:'收起服务月'}).click();await expect(opener).toBeVisible();
   assert.equal(readsPause,0);
   const panel=page.locator('.draw-pause');
   const btn=(name:string)=>panel.getByRole('button',{name,exact:true});
   async function open(mode:string,readOnly=false){
    scenario=mode;
    await page.goto('https://segment.test/'+(readOnly?'?read=1':''));
    await opener.click();
    await page.getByRole('button',{name:'查看暂停办理'}).click({timeout:2500});
   }
   async function capture(tag:string){
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:844});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await panel.screenshot({path:dir+'/'+tag+'-'+width+'.png'});
    }
   }
   await open('early',true);
   await expect(panel).toContainText('已预付未用');
   await expect(panel.getByRole('textbox')).toHaveCount(0);
   await open('arrange');
   await expect(btn('确认交接安排')).toBeDisabled();
   await expect(btn('同意暂停')).toHaveCount(0);
   await capture('arrange');
   await open('closed');await expect(panel).toContainText('当前仅供查看');
   await expect(panel.getByRole('textbox')).toHaveCount(0);
   await open('stale');await expect(panel).toContainText('依据已变化');
   await expect(btn('同意暂停')).toHaveCount(0);
   await capture('stale');
   await open('confused');await expect(panel).toContainText('与当前订单不一致');
   await expect(panel).not.toContainText('已预付未用');
   await open('early');
   await expect(panel).toContainText('40,000.00');
   await expect(panel).toContainText('剩余 4 个月');
   await expect(btn('同意暂停')).toBeDisabled();
   await panel.getByRole('textbox').fill('收车和预付款已核对。');
   await expect(btn('同意暂停')).toBeDisabled();
   await panel.getByRole('checkbox').check();
   await capture('pause');
   await btn('同意暂停').click();
   await expect(btn('重试原操作')).toBeVisible();
   await expect(panel.getByRole('textbox')).toBeDisabled();
   await btn('重试原操作').click();
   await expect(panel).toContainText('暂停已生效');
   await expect(panel).toContainText('2027-03-10 09:00:00');
   assert.equal(commands.length,2);assert.deepEqual(commands[0],commands[1]);
   assert.equal(commands[0].sourceHash,'b'.repeat(64));assert.equal(commands[0].action,'APPROVE');
   assert.ok(commands[0].idempotencyKey.length>=8);
   assert.deepEqual(errors,[]);
   await panel.locator('summary').click();await capture('approved');
 }finally{await b.close();}
});
