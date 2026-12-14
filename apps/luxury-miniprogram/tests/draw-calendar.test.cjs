const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createBlindBoxAllocationApi}=require('../src/services/blind-box-allocations');
const root=path.join(__dirname,'../src/exchange/months');
const d=s=>Date.parse(s+'T09:00:00.000+08:00');
function ledger(){
 const [start,feb,mar,apr]=['2027-01-31','2027-02-28','2027-03-31','2027-04-30'].map(d);
 return {effective:d('2027-01-01'),total:6,minimum:3,kilometers:1500,expiresAt:d('2028-01-01'),expired:false,
  segments:[{reservedFrom:start,limit:apr,first:start,reservedMonths:3,returned:d('2027-03-10'),state:'EARLY_RETURN',
   full:1,flags:[],voluntary:{used:2,balance:4},months:[
    {month:1,from:start,to:feb,state:'FULL',days:28,serviceDays:28,allowance:1500,drives:1},
    {month:2,from:feb,to:mar,state:'PARTIAL',days:31,serviceDays:10,allowance:484,drives:2},
    {month:3,from:mar,to:apr,state:'UNUSED',days:30,serviceDays:null,allowance:null,drives:0}]}]};
}
test('use only the current authenticated order, opt in per R4 response and expose no write route',async()=>{
 const calls=[],session={token:'test',customer:{id:'a'},expiresAt:'2099-01-01'},data=ledger();
 const row={id:'alloc',orderId:'sub-01',kind:'INITIAL',status:'READY',revision:1,redrawCount:0,
   startsAt:'2027-01-31T01:00:00.000Z',endsAt:'2027-04-30T01:00:00.000Z',ruleVersionId:'BLIND_BOX_R4'};
 let body={items:[row]};
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
   req=>{calls.push([req.method,req.url]);req.success({statusCode:200,data:body});},{getStorageSync:()=>session});
 const allowed=async()=>(await api.getBlindBoxAllocations('sub-01'))[0].hasServiceCalendar;
 assert.equal(await allowed(),false);
 body.serviceCalendarVersion=1;assert.equal(await allowed(),true);
 row.ruleVersionId='archived';assert.equal(await allowed(),false);
 body=data;
 assert.deepEqual(await api.getDrawServiceMonths('sub-01'),data);
 assert.deepEqual(calls.at(-1),['GET','https://test.invalid/api/customer/luxury/blind-box/orders/sub-01/segments']);
 for(const id of ['..','bad/path','x?orderId=else',''])await assert.rejects(async()=>api.getDrawServiceMonths(id));
 session.token='';await assert.rejects(async()=>api.getDrawServiceMonths('sub-01'));
 assert.equal(calls.length,4);
});
test('end-of-month dates, shared allowance and early return are distinct from a rotation and an invoice',()=>{
 const {calendar}=require('../src/exchange/months/model');
 const view=calendar(ledger());
 assert.equal(view.first,'2027.01.31 09:00');
 assert.equal(view.basis,'每月 1,500 公里');
 assert.equal(view.trial.balance,4);
 assert.equal(view.focus,2);
 assert.equal(view.months[1].end,'2027.03.31 09:00');
 assert.equal(view.months[1].quota,'484 公里');
 assert.match(view.months[1].detail,/10.*31.*试算/);
 assert.match(view.months[1].cars,/2 段/);
 assert.equal(view.months[2].quota,'未使用');
 assert.doesNotMatch(JSON.stringify(view),/undefined|null元|到账|已扣|已暂停|已退款/);
});
test('unconfirmed time and return evidence never silently authorize a balance, full quota or extra use',()=>{
 const {calendar}=require('../src/exchange/months/model');
 const raw=ledger(),s=raw.segments[0];
 Object.assign(s,{returned:null,first:null,full:0,state:'NOT_DELIVERED',months:[],voluntary:null});
 assert.equal(calendar(raw).first,'待交车');assert.equal(calendar(raw).focus,0);
 const r=ledger(),a=r.segments[0];
 a.flags.push('GAP');a.voluntary=null;
 Object.assign(a.months[1],{state:'REVIEW',allowance:null,serviceDays:null});
 const review=calendar(r);assert.equal(review.trial,null);
 assert.match(review.notices.join(''),/空档/);assert.equal(review.months[1].quota,'待核对');
 const exp=ledger();exp.expired=true;exp.segments[0].voluntary=null;
 assert.equal(calendar(exp).trial,null);assert.match(calendar(exp).status,/届满/);
 const late=ledger();late.segments[0].returned+=1;
 Object.assign(late.segments[0].months[1],{serviceDays:null,allowance:null});
 assert.equal(calendar(late).months[1].quota,'待核对');
 for(const change of [x=>x.extra=true,x=>x.voluntary.balance=8,x=>x.flags.push('UNEXPECTED'),
  x=>x.months[0].to+=1,x=>x.months[1].allowance=485,x=>x.months[1].month=1,x=>x.months[2].allowance=1500,
  x=>x.returned=null,x=>x.flags.push('GAP'),x=>x.id='internal',x=>x.months[0].state='UNKNOWN']){
  const response=ledger();change(response.segments[0]);
  if(response.segments[0].extra)assert.doesNotMatch(JSON.stringify(calendar(response)),/extra/);
  else assert.throws(()=>calendar(response));
 }
});
function instance(fetch){
 let page,owner='A';
 const code=fs.readFileSync(path.join(root,'index.js'),'utf8');
 vm.runInNewContext(code,{Page:v=>{page=v;},require:id=>id==='./model'?require('../src/exchange/months/model'):
  {blindBoxRequestOwner:()=>owner,getDrawServiceMonths:fetch}});
 page.setData=o=>Object.assign(page.data,o);
 page.onLoad({orderId:'sub-01'});
 return {page,switchTo:id=>owner=id};
}
test('read once on show, clear on exit and never show a late reply for a different session',async()=>{
 const pending=[];
 const p=instance(()=>new Promise(r=>pending.push(r))),page=p.page;
 const initial=page.onShow();page.onHide();pending.shift()(ledger());await initial;
 assert.equal(page.data.view,null);
 const later=page.onShow();p.switchTo('B');pending.shift()(ledger());await later;
 assert.equal(page.data.view,null);assert.equal(page.data.loading,false);
 const read=page.reload();pending.shift()(ledger());await read;
 assert.equal(page.data.view.trial.balance,4);assert.equal(page.data.openMonth,2);
 const tap=n=>page.toggleMonth({currentTarget:{dataset:{month:n}}});
 tap(1);assert.equal(page.data.openMonth,1);
 tap(99);assert.equal(page.data.openMonth,1);tap(1);assert.equal(page.data.openMonth,0);
 p.switchTo('C');tap(3);assert.equal(page.data.view,null);
 page.onUnload();
});
test('a rejected read renders a helpful message without raw error text or invented data',async()=>{
 const {page}=instance(()=>Promise.reject(Error('sensitive raw exception')));
 await page.onShow();assert.equal(page.data.view,null);assert.equal(page.data.loading,false);
 assert.match(page.data.error,/重新/);assert.doesNotMatch(page.data.error,/sensitive/);
});
