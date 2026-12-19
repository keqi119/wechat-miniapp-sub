const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createBlindBoxAllocationApi}=require('../src/services/blind-box-allocations');
const root=path.join(__dirname,'../src/exchange/months');
const model=require('../src/exchange/months/model');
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
test('R5 retains the initial 720h clock while showing the separately confirmed later return',()=>{
 const r=drawLedger(),b=r.balance;
 b.retainedUntil=b.rotationAt+7200000;
 assert.equal(model.calendar(r).retained,'2027.04.01 11:00');
 assert.equal(model.calendar(r).rotation,'2027.04.01 09:00');
 b.retainedUntil=b.rotationAt-1;
 assert.throws(()=>model.calendar(r));
 b.retainedUntil=b.expiresAt+1;
 assert.throws(()=>model.calendar(r));
});
const intent={state:'DUE',sequence:2,amountFen:4_512_300,until:Date.parse('2027-04-02T09:00:00+08:00'),enabled:true,sourceHash:'f'.repeat(64)};
test('a signed R5 plan exposes insurance, current time and renewal routes only to this session',async()=>{
 const calls=[],session={token:'test',customer:{id:'a'},expiresAt:'2099-01-01'};
 const row={id:'alloc',orderId:'sub-01',kind:'INITIAL',status:'READY',revision:1,redrawCount:0,
  startsAt:'2027-01-31T01:00:00.000Z',endsAt:'2027-03-02T01:00:00.000Z',ruleVersionId:'BLIND_BOX_FLEX_30D_V1'};
 let body={items:[row],serviceCalendarVersion:1};
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
  req=>{calls.push([req.method,req.url]);req.success({statusCode:200,data:body});},{getStorageSync:()=>session});
 const [allocation]=await api.getBlindBoxAllocations('sub-01');
 assert.equal(allocation.hasServiceCalendar,true);
 assert.equal(allocation.hasDisclosure,true);
 body=intent;
 assert.deepEqual(await api.drawAdvance('sub-01'),intent);
 assert.deepEqual(calls.at(-1),['GET','https://test.invalid/api/customer/luxury/blind-box/orders/sub-01/advance']);
 for(const id of ['..','bad/path','x?orderId=else',''])await assert.rejects(async()=>api.drawAdvance(id));
 assert.deepEqual(await api.drawPause('sub-01'),intent);
 assert.deepEqual(calls.at(-1),['GET','https://test.invalid/api/customer/luxury/blind-box/orders/sub-01/flex-pause']);
 await assert.rejects(async()=>api.drawPause('../other'));
 session.token='';await assert.rejects(async()=>api.drawAdvance('sub-01'));
 assert.equal(calls.length,3);
});
test('service time distinguishes 50 days of rights from 20 paid, with a separate VIN deadline',()=>{
 const v=model.calendar(drawLedger());
 assert.equal(v.totalLeft,'50 天');assert.equal(v.paidLeft,'20 天');
 assert.equal(v.continuous,'40 天');assert.equal(v.months.length,2);
 assert.equal(v.rotation,'2027.04.01 09:00');
 assert.match(v.months[1].mileage,/35.*待核/);
 assert.doesNotMatch(JSON.stringify(v),/本段预约|对应日|sourceHash|undefined|NaN/);
 for(const edit of [r=>r.balance.paidLeftMs++,r=>r.balance.totalLeftMs--,r=>r.balance.validityMonths=15,
  r=>r.balance.paidMonths=3,r=>r.balance.rotationAt=1,r=>r.segments[0].id='staff',r=>r.segments[0].months[0].month=2,
  r=>r.segments[0].months[1].allowance=3000,r=>r.segments[0].months[0].verifiedKm=-1]){
  const r=drawLedger();edit(r);assert.throws(()=>model.calendar(r));
 }
});
function expiryLedger(){
 const row=drawLedger(),day=86400000,due=row.expiresAt;
 Object.assign(row.balance,{asOf:due-6*day,state:'PAUSED',earliestPauseAt:null,earliestResumeAt:row.balance.asOf+7*day,rotationAt:null,noticeBy:null});
 row.segments[0].state='PAUSED';
 row.expiryNotices=[7,30].map(stage=>({notificationId:'note-'+stage,stage,
  title:stage===7?'抽卡订阅即将到期':'抽卡订阅有效期提醒',
  content:'到期前可预约恢复用车。请核对剩余时长。',expiresAt:due,
  totalLeftMs:50*day,paidLeftMs:20*day,sentAt:due-stage*day,readAt:stage===7?null:due-29*day}));
 return row;
}

test('historical expiry messages are separate from current credit and only safe ordered notices are rendered',()=>{
 const row=expiryLedger(),view=model.calendar(row);
 assert.equal(view.reminders.length,2);
 assert.equal(view.reminders[0].id,'note-7');
 assert.equal(view.reminders[0].read,'');
 assert.match(view.reminders[1].read,/2028\.01\.02/);
 assert.match(view.reminders[1].sent,/2028\.01\.01/);
 assert.equal(view.reminders[0].total,'50 天');
 assert.equal(view.reminders[0].paid,'20 天');
 assert.deepEqual(model.calendar(drawLedger()).reminders,[]);
 const [a,b]=row.expiryNotices;
 for(const patch of [[b,a],[a,a],[{...a,notificationId:'../unsafe'}],[{...a,customerId:'forbidden'}],
  [{...a,expiresAt:a.expiresAt+1}],[{...a,stage:30}],[{...a,paidLeftMs:a.totalLeftMs+1}],[{...a,readAt:a.sentAt-1}],null]){
  assert.throws(()=>model.calendar({...row,expiryNotices:patch}));
 }
 Object.assign(row.balance,{state:'EXPIRED',asOf:row.expiresAt,earliestResumeAt:null,expiredMs:50*86400000,
  totalLeftMs:0,paidLeftMs:0,minimumShortfallMonths:1});
 row.expired=true;row.segments[0].state='EXPIRED';
 const end=model.calendar(row);
 assert.equal(end.historyOnly,true);
 assert.equal(view.historyOnly,false);
 assert.equal(end.paidLeft,'0 天');assert.equal(end.reminders[0].paid,'20 天');
});

test('the notice is read only by explicit selection and preserves pending work during completion, retries and account changes',async()=>{
 const {page,nav,service,count,change}=instance(),raw=expiryLedger();
 service.getDrawServiceMonths=async()=>raw;
 let calls=0,resolve;
 service.readDrawExpiry=async(id,orderId)=>{calls++;assert.equal(orderId,'sub-01');assert.equal(id,'note-7');
  return new Promise(done=>{resolve=done;});};
 const event=id=>({currentTarget:{dataset:{id}}});
 await page.onShow();assert.equal(calls,0);
 page.setData({place:'未提交的交车地点'});
 await page.markReminder(event('other'));await page.markReminder(event('note-30'));assert.equal(calls,0);
 const first=page.markReminder(event('note-7'));await page.markReminder(event('note-7'));
 assert.equal(calls,1);resolve(raw.balance.asOf);await first;
 assert.ok(page.data.view.reminders[0].read);assert.equal(page.data.place,'未提交的交车地点');
 await page.markReminder(event('note-7'));assert.equal(calls,1);
 await page.reload();
 service.readDrawExpiry=async()=>{throw Error('temporary');};
 await page.markReminder(event('note-7'));
 assert.equal(page.data.view.reminders[0].read,'');assert.ok(page.data.noticeError);
 service.readDrawExpiry=()=>new Promise(done=>{resolve=done;});
 const stale=page.markReminder(event('note-7'));change();resolve(raw.balance.asOf);await stale;
 assert.equal(page.data.view,null);assert.deepEqual(nav,[]);assert.equal(count(),0);
 const wxml=fs.readFileSync(path.join(root,'index.wxml'),'utf8');
 assert.match(wxml,/bindtap="markReminder"/);assert.match(wxml,/标记已读/);
});

test('receipt rechecks notification, app transport, resource and order before showing read status',async()=>{
 const calls=[],session={token:'test',customer:{id:'a'},expiresAt:'2099-01-01'};
 let note={id:'note-7',resourceType:'luxury-draw-expiry',resourceId:'sub-01',readAt:'2028-01-25T12:00:00Z'};
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
   req=>{calls.push([req.method,req.url]);req.success({statusCode:200,data:note});},{getStorageSync:()=>session});
 assert.equal(await api.readDrawExpiry('note-7','sub-01'),Date.parse(note.readAt));
 assert.deepEqual(calls[0],['POST','https://test.invalid/api/customer/notifications/note-7/read']);
 for(const args of [['../no','sub-01'],['note-7','../no']])await assert.rejects(async()=>api.readDrawExpiry(...args));
 assert.equal(calls.length,1);
 note.resourceId='other';await assert.rejects(async()=>api.readDrawExpiry('note-7','sub-01'));
 session.token='';await assert.rejects(async()=>api.readDrawExpiry('note-7','sub-01'));
 assert.equal(calls.length,2);
});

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
function exitSheet(){
 const v=sampleMaturity(),row=drawLedger(30,1),b=row.balance;
 Object.assign(b,{state:'PAUSED',earliestResumeAt:b.asOf+7*86400000,earliestPauseAt:null,rotationAt:null,noticeBy:null});
 row.segments[0].state=b.state;
 Object.assign(v,{cause:'VOLUNTARY_EXIT',receivedAt:b.asOf,termState:'PAUSED',actions:['ACCEPT_EXIT','OBJECT'],note:'整体解除，请核对收车与补偿。'});
 Object.assign(v.amounts,{paidMonths:1,paidRentFen:120003,usedMs:b.usedMs,expiredMs:0,paidExpiredMs:0,chargeFen:120003,
  outstandingFen:240006,excludedFen:240006,depositUseFen:0,balanceDueFen:120003,refundFen:185000,
  termination:{cause:v.cause,endedMs:60*86400000,validRentFen:120003,rentRefundFen:0}});
 return {v,row};
}
test('early release requires an explicit separate consent and matching payment figures',()=>{
 const {v,row}=exitSheet();
 const sheet=model.maturityView(row,v);
 assert.equal(sheet.exit,true);assert.equal(sheet.accept,true);assert.equal(sheet.refund,'¥1,850.00');
 assert.match(sheet.label,/补偿/);assert.equal(sheet.value,'¥1,200.03');assert.equal(sheet.ended,'60 天');
 for(const patch of [{actions:['ACCEPT','OBJECT']},{cause:'PROVIDER_EXIT'},{termState:'USED'}])
  assert.throws(()=>model.maturityView(row,{...v,...patch}));
 for(const patch of [{expiredMs:1},{chargeFen:240006},{balanceDueFen:0},{depositUseFen:1},{termination:null},
  {termination:{...v.amounts.termination,endedMs:1}},{termination:{...v.amounts.termination,internalId:'x'}}])
  assert.throws(()=>model.maturityView(row,{...v,amounts:{...v.amounts,...patch}}));
});
test('a partial B07 exit separates rent from deposit and binds the returned mileage',()=>{
 const {v}=exitSheet(),row=drawLedger(),day=86400000,b=row.balance;
 b.state='PAUSED';row.segments[0].state=b.state;
 const actual=row.segments[0].months[1];actual.readingPending=false;actual.verifiedKm=530;
 v.receivedAt=b.asOf;
 const lastMonth={finalRentFen:40001,monthlyKm:1500,allowanceKm:500,verifiedKm:530,usedMs:10*day};
 const t={cause:v.cause,endedMs:50*day,validRentFen:160004,rentRefundFen:80002,lastMonth};
 Object.assign(v.amounts,{usedMs:40*day,paidExpiredMs:20*day,paidMonths:2,paidRentFen:240006,
  outstandingFen:200005,excludedFen:200005,termination:t});
 const sheet=model.maturityView(row,v);
 assert.equal(sheet.accept,true);assert.equal(sheet.rentRefund,'¥800.02');
 assert.equal(sheet.lastMonth.allowance,'500');assert.equal(sheet.lastMonth.over,'30');
 assert.equal(sheet.lastMonth.rent,'¥400.01');
 for(const change of [{allowanceKm:501},{usedMs:2*day},{finalRentFen:0},{verifiedKm:531},{internalId:'hidden'}])
  assert.throws(()=>model.maturityView(row,{...v,amounts:{...v.amounts,termination:{...t,lastMonth:{...lastMonth,...change}}}}));
 const paid={...v,state:'EXECUTED',actions:[],posting:{chargeBillId:null,unpaidFen:0,appliedFen:0,returnedFen:185000,
  refundPendingFen:0,confirmedAt:b.asOf,postedAt:b.asOf+1,refundDueAt:b.asOf+9*day,rentPendingFen:10000,rentReturnedFen:70002}};
 Object.assign(b,{state:'TERMINATED',totalLeftMs:0,paidLeftMs:0});
 const after=model.maturityView(row,paid);
 assert.equal(after.rentReturned,'¥700.02');assert.equal(after.rentPending,'¥100.00');assert.ok(after.deadline);
 assert.equal(after.pending,false);assert.equal(after.returned,'¥1,850.00');
 assert.throws(()=>model.maturityView(row,{...paid,posting:{...paid.posting,rentPendingFen:0}}));
});
test('accepting an early exit refreshes the service balance and disables reactivation',async()=>{
 const {page,service}=instance(),{v,row}=exitSheet();
 let accepted=false,requests=0;
 service.getDrawServiceMonths=async()=>{
  if(accepted)Object.assign(row.balance,{state:'TERMINATED',totalLeftMs:0,earliestResumeAt:null});
  row.segments[0].state=row.balance.state;return row;
 };
 service.drawMaturity=async(id,cmd)=>{
  if(cmd){
   requests++;assert.equal(cmd.action,'ACCEPT_EXIT');assert.equal(cmd.confirmed,true);assert.equal(cmd.chargeFen,undefined);accepted=true;
  }
  return accepted?{...v,revision:3,state:'ACCEPTED',actions:[]}:v;
 };
 await page.onShow();assert.equal(page.data.sheet?.exit,true);
 await Promise.all([page.acceptSheet(),page.acceptSheet()]);
 assert.equal(requests,1);assert.equal(page.data.view.state,'TERMINATED');
 assert.equal(page.data.sheet.state,'ACCEPTED');assert.equal(page.data.resume,null);
});
function postedMaturity(){
 const v=sampleMaturity(),confirmedAt=v.expiresAt;
 return {...v,state:'EXECUTED',revision:4,actions:[],posting:{confirmedAt,postedAt:confirmedAt,
  returnedFen:20000,refundPendingFen:104998,refundDueAt:confirmedAt+10*86400000,
  unpaidFen:0,chargeBillId:null,appliedFen:v.amounts.depositUseFen}};
}
test('posted draw statement separates expected, refunded and pending funds, and checks receipt scope',()=>{
 const raw=postedMaturity(),row=closedLedger();
 const s=model.maturityView(row,raw);
 assert.equal(s.posted,true);assert.equal(s.label,'待退保证金');assert.equal(s.value,'¥1,049.98');
 assert.equal(s.returned,'¥200.00');assert.match(s.deadline,/2028/);assert.equal(s.billId,null);
 const done=model.maturityView(row,{...raw,posting:{...raw.posting,returnedFen:124998,refundPendingFen:0}});
 assert.equal(done.label,'保证金已退回');assert.equal(done.value,'¥1,249.98');
 const missing=model.maturityView(row,{...raw,posting:{...raw.posting,refundDueAt:null}});
 assert.match(missing.deadline,/工作日/);
 for(const p of [{unpaidFen:1},{chargeBillId:'wrong'},{confirmedAt:raw.firstAt},{postedAt:0},
  {refundPendingFen:104997},{returnedFen:-1},{appliedFen:1},{ownerId:'private'},{refundDueAt:raw.firstAt}]){
  assert.throws(()=>model.maturityView(row,{...raw,posting:{...raw.posting,...p}}));
 }
 assert.throws(()=>model.maturityView(row,{...sampleMaturity(),posting:raw.posting}));
 assert.throws(()=>model.maturityView(row,{...raw,posting:null}));
});
test('only the net unpaid draw shortfall links to its own bill, without initiating payment',async()=>{
 const v=postedMaturity();
 Object.assign(v.amounts,{priorReservedFen:134999,availableFen:60001,depositUseFen:60001,refundFen:0,balanceDueFen:1});
 Object.assign(v.posting,{returnedFen:0,refundPendingFen:0,refundDueAt:null,appliedFen:60001,unpaidFen:1,chargeBillId:'bill_1'});
 const {page,nav,service,change}=instance();
 service.getDrawServiceMonths=async()=>closedLedger();
 service.drawMaturity=async(_id,cmd)=>{assert.equal(cmd,undefined);return v;};
 await page.onShow();
 assert.equal(page.data.sheet.label,'待补订阅费');assert.equal(page.data.sheet.value,'¥0.01');
 assert.equal(page.data.sheet.accept,false);
 page.showMaturityBill();assert.deepEqual(nav,['/pages/record/index?type=bills&id=bill_1']);
 await page.onShow();change();page.showMaturityBill();assert.equal(nav.length,1);assert.equal(page.data.sheet,null);
 const paid=model.maturityView(closedLedger(),{...v,posting:{...v.posting,unpaidFen:0,chargeBillId:null}});
 assert.equal(paid.label,'补差已结清');assert.equal(paid.value,'¥0.01');
 for(const bad of [null,'../bill','',1])assert.throws(()=>model.maturityView(closedLedger(),{...v,posting:{...v.posting,chargeBillId:bad}}));
});

function closedLedger(){
 const row=expiryLedger();
 Object.assign(row.balance,{state:'EXPIRED',asOf:row.expiresAt,earliestResumeAt:null,expiredMs:50*86400000,
  totalLeftMs:0,paidLeftMs:0,minimumShortfallMonths:1});
 row.expired=true;row.segments[0].state='EXPIRED';
 return row;
}
test('only reviewed R5 statements show expired vs prepaid time; inconsistent evidence fails closed',()=>{
 const row=closedLedger(),sample=sampleMaturity();
 const view=model.maturityView(row,sample);
 assert.equal(view.accept,true);
 assert.equal(view.paidTime,'20 天');
 assert.equal(view.expired,'50 天');
 assert.match(view.refund,/1,249.98/);assert.match(view.charge,/600.02/);
 for(const patch of [{chargeFen:60001},{depositUseFen:0},{expiredMs:0},{paidExpiredMs:0},{refundFen:1000},{minimumFen:42},
  {paidMonths:1},{priorReservedFen:0},{depositReceivedFen:1},{balanceDueFen:0.5}]){
  assert.throws(()=>model.maturityView(row,{...sample,amounts:{...sample.amounts,...patch}}));
 }
 for(const patch of [{state:'WAITING'},{actions:['REVIEW']},{state:'ACCEPTED'},{customerId:'c'}, {firstAt:sample.firstAt+1},
  {expiresAt:sample.expiresAt-1},{note:1},{sourceHash:'x'}]){
  assert.throws(()=>model.maturityView(row,{...sample,...patch}));
 }
 const wait=model.maturityView(row,{...sample,state:'WAITING',note:'',cause:null,actions:[],amounts:null});
 assert.ok(!wait.accept&&!wait.refund);
 assert.throws(()=>model.maturityView(drawLedger(),sample));
});
test('read-only on arrival, explicit objection or confirmation targets one reviewed version, never a payment',async()=>{
 for(const action of ['OBJECT','ACCEPT']){
  const {page,nav,service}=instance(),row=closedLedger(),posts=[];
  service.getDrawServiceMonths=async()=>row;
  let current=sampleMaturity();
  service.drawMaturity=async(id,cmd)=>{
   assert.equal(id,'sub-01');
   if(cmd){
    posts.push(cmd);
    current={...current,revision:3,state:action==='ACCEPT'?'ACCEPTED':'OBJECTED',actions:[],customerNote:cmd.note||''};
   }
   return current;
  };
  await page.onShow();assert.equal(posts.length,0);
  assert.equal(page.data.sheet.accept,true);
  if(action==='OBJECT'){
   await page.objectSheet();assert.equal(posts.length,0);
   page.inputObjection({detail:{value:'  请核对收到车辆的时间  '}});
  }
  const submit=()=>action==='ACCEPT'?page.acceptSheet():page.objectSheet();
  await Promise.all([submit(),submit()]);await submit();
  assert.equal(posts.length,1);assert.equal(posts[0].action,action);
  assert.equal(posts[0].amounts,undefined);assert.equal(posts[0].revision,2);assert.equal(posts[0].sourceHash,'c'.repeat(64));
  assert.ok(posts[0].idempotencyKey.length>=8);
  if(action==='ACCEPT')assert.equal(posts[0].confirmed,true);
  else assert.equal(posts[0].note,'请核对收到车辆的时间');
  assert.equal(page.data.sheet.state,current.state);
  assert.ok(!page.data.sheet.accept);assert.deepEqual(nav,[]);
  page.onHide();assert.equal(page.data.sheet,null);
 }
 const {page,change,service}=instance();
 service.getDrawServiceMonths=async()=>closedLedger();
 service.drawMaturity=async()=>sampleMaturity();await page.onShow();
 change();await page.acceptSheet();assert.equal(page.data.sheet,null);
});
test('maturity command transport rejects authority, amount, missing consent and changed identity',async()=>{
 const calls=[],session={token:'test',customer:{id:'a'},expiresAt:'2099-01-01'};
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
  req=>{calls.push(req);req.success({statusCode:200,data:sampleMaturity()});},{getStorageSync:()=>session});
 const cmd={revision:2,sourceHash:'c'.repeat(64),idempotencyKey:'confirm-1',action:'ACCEPT',confirmed:true};
 await api.drawMaturity('sub-01');await api.drawMaturity('sub-01',cmd);
 assert.equal(calls[0].method,'GET');assert.equal(calls[1].method,'POST');
 assert.equal(calls[0].url,'https://test.invalid/api/customer/luxury/blind-box/orders/sub-01/maturity?posting=1');
 assert.equal(calls[1].url,'https://test.invalid/api/customer/luxury/blind-box/orders/sub-01/maturity');
 await api.drawMaturity('sub-01',{...cmd,action:'ACCEPT_EXIT'});
 assert.equal(calls[2].data.action,'ACCEPT_EXIT');
 await assert.rejects(api.drawMaturity('sub-01',{...cmd,action:'PROPOSE_EXIT'}));
 await assert.rejects(api.drawMaturity('sub-01',{...cmd,action:'EXECUTE'}));
 for(const patch of [{action:'PROPOSE'},{confirmed:false},{chargeFen:1},{revision:1.5},{action:'OBJECT',note:' '}]){
  await assert.rejects(api.drawMaturity('sub-01',{...cmd,...patch}));
 }
 await assert.rejects(api.drawMaturity('../other'));session.token='';await assert.rejects(api.drawMaturity('sub-01',cmd));
 assert.equal(calls.length,3);
});

function instance(){
 let page,owner='owner',calls=0;
 const nav=[];
 const service={blindBoxRequestOwner:()=>owner,getDrawServiceMonths:async()=>drawLedger(30,1),
  drawAdvance:async(id,input)=>{
   if(!input)return intent;
   calls++;assert.equal(input.sequence,2);assert.equal(input.sourceHash,intent.sourceHash);
   assert.equal(input.amountFen,undefined);assert.ok(input.idempotencyKey.length>=8);
   return {billId:'charge',sequence:2,amountFen:intent.amountFen};
  }};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{Page:v=>{page=v;},
  require:id=>id==='./model'?model:id.includes('services')?service:{go:url=>nav.push(url),confirm:async()=>true}});
 page.setData=data=>Object.assign(page.data,data);
 page.onLoad({orderId:'sub-01'});
 return {page,nav,service,count:()=>calls,change:()=>{owner='else';}};
}
test('during a paid swap show the agreed return deadline, and distinguish the next subscription fee from the designation',()=>{
 const raw=drawLedger(30,1);
 raw.balance.designatedDueAt=raw.balance.asOf+86_400_000;
 const view=model.calendar(raw);
 assert.equal(view.designated,'2027.03.03 09:00');
 assert.equal(view.rotation,'');
 const next=model.nextMonth(view,{...intent,kind:'DESIGNATED',until:raw.balance.designatedDueAt});
 assert.equal(next.price,'¥45,123.00');
 assert.match(next.hint,/指定费.*服务费/);
 assert.equal(next.label,'指定车使用中');
 assert.throws(()=>model.nextMonth(view,{...intent,kind:'OUTBOUND'}));
 assert.throws(()=>model.nextMonth(view,{...intent,kind:'DESIGNATED'}));
 assert.throws(()=>model.nextMonth(view,{...intent,kind:'OTHER'}));
 const returned={...view,state:'RETURNED',designated:''};
 assert.equal(model.nextMonth(returned,{...intent,kind:'OUTBOUND'}).label,'交付指定车前');
 assert.equal(model.nextMonth(returned,{...intent,kind:'RECOVERY'}).label,'换回套餐车辆前');
 raw.balance.designatedDueAt=raw.balance.rotationAt+1;
 assert.throws(()=>model.calendar(raw));
});

test('renewal uses one confirmed server amount, opens the original bill once and refuses stale or changed receipts',async()=>{
 const p=instance();await p.page.onShow();
 assert.equal(p.page.data.advance.price,'¥45,123.00');
 assert.doesNotMatch(JSON.stringify(p.page.data),/sourceHash/);
 await Promise.all([p.page.renew(),p.page.renew()]);
 assert.equal(p.count(),1);assert.deepEqual(p.nav,['/pages/record/index?type=bills&id=charge']);
 const late=instance();await late.page.onShow();late.change();await late.page.renew();
 assert.equal(late.count(),0);assert.equal(late.page.data.view,null);
 const bad=instance();await bad.page.onShow();
 bad.service.drawAdvance=async()=>({billId:'else',sequence:3,amountFen:1});
 await bad.page.renew();assert.deepEqual(bad.nav,[]);
 assert.match(bad.page.data.advanceError,/重新/);
});
test('unexpected advance response preserves verified use while disabling the payment action',async()=>{
 const p=instance();p.service.drawAdvance=async()=>({...intent,sequence:3});await p.page.onShow();
 assert.equal(p.page.data.view.totalLeft,'60 天');
 assert.equal(p.page.data.advance,null);assert.ok(p.page.data.advanceError);
 await p.page.renew();assert.equal(p.count(),0);
});
const clockPause=Date.parse('2027-03-02T09:00:22+08:00');
const draftPause={asOf:clockPause-75*3600000,sourceHash:'e'.repeat(64),revision:0,enabled:true,actions:['REQUEST'],
 state:'NONE',directAt:clockPause,window:{from:clockPause,through:clockPause+30*86400000}};
test('R5 pause picker keeps the exact VIN deadline, renders Shanghai time and rejects invented dates',()=>{
 const ui=model.pauseView(draftPause);
 const specified=model.pauseView({...draftPause,designatedDueAt:clockPause});
 assert.equal(specified.designated,true);
 assert.equal(specified.selectedAt,clockPause);
 assert.equal(specified.direct,true);
 assert.throws(()=>model.pauseView({...draftPause,designatedDueAt:clockPause+1}));
 assert.equal(ui.date,'2027-03-02');assert.equal(ui.time,'09:00');assert.equal(ui.selectedAt,clockPause);
 assert.match(ui.scheduled,/09:00:22/);assert.equal(ui.direct,true);
 assert.equal(model.selectPause(ui,'date','2027-03-03').direct,false);
 assert.equal(model.selectPause(ui,'time','09:01').selectedAt,clockPause+38000);
 for(const [key,value] of [['date','2027-02-30'],['time','09:00'],['time','24:00'],['date','2028-03-01']])
  assert.throws(()=>model.selectPause(ui,key,value));
 assert.throws(()=>model.pauseView({...draftPause,actions:['APPROVE']}));
 assert.throws(()=>model.pauseView({...draftPause,window:{from:draftPause.asOf,through:clockPause}}));
});
test('R5 pause binds the signed session and revision, withdrawal is a separate action',async()=>{
 const p=instance(),commands=[];
 p.service.getDrawServiceMonths=async()=>drawLedger(27,1);
 let row=draftPause;
 p.service.drawPause=async(id,input)=>{
  if(!input)return row;
  assert.equal(id,'sub-01');assert.equal(input.revision,row.revision);
  assert.equal(input.sourceHash,row.sourceHash);assert.ok(input.idempotencyKey.length>=8);
  commands.push(input);
  row=input.action==='REQUEST'?{...row,state:'REQUESTED',revision:1,actions:['WITHDRAW'],window:null,directAt:null,
   requestedAt:row.asOf,plannedAt:input.plannedAt}:{...draftPause,revision:2,state:'WITHDRAWN'};
  return row;
 };
 await p.page.onShow();
 assert.doesNotMatch(JSON.stringify(p.page.data),/sourceHash/);
 const req={currentTarget:{dataset:{action:'REQUEST'}}};
 await Promise.all([p.page.changePause(req),p.page.changePause(req)]);
 assert.equal(commands.length,1);assert.equal(commands[0].plannedAt,clockPause);
 assert.deepEqual(Object.keys(commands[0]).sort(),['action','idempotencyKey','plannedAt','revision','sourceHash']);
 assert.equal(p.page.data.pause.withdraw,true);
 await p.page.changePause({currentTarget:{dataset:{action:'WITHDRAW'}}});
 assert.equal(commands[1].action,'WITHDRAW');assert.equal(commands[1].plannedAt,undefined);
 p.change();await p.page.changePause(req);
 assert.equal(commands.length,2);assert.equal(p.page.data.view,null);
});

function atRest(){
 const order=drawLedger(),b=order.balance;
 Object.assign(b,{state:'PAUSED',earliestPauseAt:null,earliestResumeAt:b.asOf+7*86400000,rotationAt:null,noticeBy:null});
 order.segments[0].state=b.state;
 const raw={asOf:b.asOf,enabled:true,state:'AVAILABLE',actions:['REQUEST'],revision:2,sourceHash:'9'.repeat(64),
  window:{from:b.earliestResumeAt,through:b.expiresAt-1,scarce:false,excused:false},
  rareWindow:{from:b.earliestResumeAt+10000,through:b.expiresAt-1,scarce:true,excused:false},
  expiresAt:b.expiresAt,paidLeftMs:b.paidLeftMs,totalLeftMs:b.totalLeftMs,earliestResumeAt:b.earliestResumeAt};
 return {order,b,raw};
}
test('resume validates the same balance and the confirmed pickup before opening a new free draw',async()=>{
 const {order,b,raw}=atRest(),{page,nav,service,change}=instance();
 service.getDrawServiceMonths=async()=>order;
 const view=model.calendar(order);
 assert.throws(()=>model.resumeView({...raw,paidLeftMs:0},view));
 assert.throws(()=>model.resumeView({...raw,actions:['APPROVE']},view));
 assert.equal(model.resumeView(raw,view).request,true);
 const posted=[];
 service.drawResume=async(id,input)=>{
  if(!input)return raw;
  posted.push(input);
  return {...raw,state:'REQUESTED',actions:['WITHDRAW'],revision:3,location:input.location,scarce:input.scarce,
   plannedAt:input.plannedAt,requestedAt:b.asOf};
 };
 await page.onShow();
 assert.equal(page.data.resume.request,true);
 const submit={currentTarget:{dataset:{action:'REQUEST'}}};
 await page.changeResume(submit);
 assert.equal(posted.length,0);
 page.pickResume({currentTarget:{dataset:{field:'location'}},detail:{value:' 测试交车点 '}});
 await Promise.all([page.changeResume(submit),page.changeResume(submit)]);
 assert.equal(posted.length,1);assert.equal(posted[0].location,'测试交车点');
 assert.equal(posted[0].revision,raw.revision);
 assert.equal(posted[0].fee,undefined);
 assert.equal(posted[0].plannedAt>=b.earliestResumeAt,true);
 assert.equal(page.data.resume.withdraw,true);
 page.openResume();
 assert.equal(nav.length,0);
 const approved={...raw,state:'APPROVED',actions:[],allocationStatus:'READY',allocationId:'back-in-use',
  receiver:'服务点',returnLocation:'测试交还点',location:'测试交车点',scarce:false,requestedAt:b.asOf,
  plannedAt:posted[0].plannedAt,endsAt:posted[0].plannedAt+30*86400000};
 service.drawResume=async()=>approved;
 await page.reload();page.openResume();
 assert.deepEqual(nav,['/pages/blind-box-allocation/index?orderId=sub-01&allocationId=back-in-use&resume=1']);
 change();page.openResume();
 assert.equal(nav.length,1);
 assert.throws(()=>model.resumeView({...approved,allocationId:'../bad'},view));
});
test('resume requires the new signed rule and a verified customer session',async()=>{
 const calls=[],session={token:'test',customer:{id:'a'},expiresAt:'2099-01-01'};
 const sample={id:'test-car',orderId:'sub-01',kind:'RESUME',location:'提车点',status:'READY',revision:1,redrawCount:0,
  startsAt:'2027-01-31T01:00:00.000Z',endsAt:'2027-03-02T01:00:00.000Z',ruleVersionId:'BLIND_BOX_FLEX_30D_V1'};
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
  req=>{calls.push(req.url);req.success({statusCode:200,data:{items:[sample],serviceCalendarVersion:1}});},{getStorageSync:()=>session});
 assert.equal((await api.getBlindBoxAllocations('sub-01'))[0].kind,'RESUME');
 sample.ruleVersionId='BLIND_BOX_R4';
 await assert.rejects(api.getBlindBoxAllocations('sub-01'));
 await api.drawResume('sub-01');
 assert.match(calls.at(-1),/orders\/sub-01\/flex-resume$/);
 await assert.rejects(api.drawResume('../bad'));
 await assert.rejects(api.drawResume('sub-01',{action:'APPROVE'}));
 session.token='';
 await assert.rejects(api.drawResume('sub-01'));
 assert.equal(calls.length,3);
});
