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
