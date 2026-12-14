const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createBlindBoxAllocationApi} = require('../src/services/blind-box-allocations');

const now = '2027-01-01T00:00:00.000Z', later = '2027-01-30T00:00:00.000Z';
const candidates = {allocationId:'alloc', revision:1, round:'FIRST', startsAt:now, endsAt:later, checkedAt:now,
  fingerprint:'a'.repeat(64), items:[{key:'urus',label:'Urus',years:[2018],probability:{numerator:1,denominator:1}}]};
function fixture() {
  const data = new Map(), calls = [], replies = [];
  const login = id => data.set('luxury', {token:id,customer:{id},expiresAt:'2099-01-01'});
  login('a');
  const open = () => createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},
    req => {calls.push(req); const response = replies.shift(); if (!response) return req.fail();
      req.success({statusCode:response.error?409:200,data:response});},
    {getStorageSync:k=>data.get(k), setStorageSync:(k,v)=>data.set(k,structuredClone(v)),removeStorageSync:k=>data.delete(k)});
  return {open,calls,replies,login};
}
test('public candidates come only from the selected allocation and match the disclosed equal probabilities', async () => {
  const f = fixture(), api=f.open();
  f.replies.push(candidates, {...candidates,allocationId:'other'}, {...candidates,items:[{...candidates.items[0],probability:{numerator:1,denominator:3}}]});
  const snap = await api.blindBoxCandidates('alloc','FIRST');
  assert.equal(snap.items[0].probabilityText,'100%');
  assert.equal(snap.items[0].yearsText,'2018 款');
  await assert.rejects(api.blindBoxCandidates('alloc','FIRST'));
  await assert.rejects(api.blindBoxCandidates('alloc','FIRST'));
  assert.ok(f.calls.every(req=>req.method==='GET'));
});
test('lost draw response replays the exact same allocation, fingerprint and idempotency key even after reopening', async () => {
  const f=fixture(), api=f.open();
  await assert.rejects(api.blindBoxAllocationAction('alloc','draw',candidates),{code:'NETWORK'});
  assert.equal(f.open().blindBoxAllocationPending('alloc').action,'draw');
  f.replies.push({id:'draw1',round:'FIRST',revision:2,modelLabel:'Urus',modelYear:2018,lessorName:'供车方',pointsSpent:0});
  const receipt=await f.open().blindBoxAllocationAction('alloc','draw');
  assert.equal(receipt.pointsSpent,0);
  assert.deepEqual(f.calls[0].data,f.calls[1].data);
  assert.equal(f.calls[0].data.candidateFingerprint,candidates.fingerprint);
  assert.ok(f.calls[0].data.idempotencyKey.length>=8);
  assert.equal(api.blindBoxAllocationPending('alloc'),null);
});
test('a new customer cannot retry a previous session command, and changed inventory requires fresh disclosure',async()=>{
  const f=fixture(),api=f.open();
  await assert.rejects(api.blindBoxAllocationAction('alloc','draw',candidates));
  f.login('b');
  assert.equal(api.blindBoxAllocationPending('alloc'),null);
  f.replies.push({error:{code:'BLIND_BOX_CANDIDATES_CHANGED',message:'请重新核对'}});
  await assert.rejects(api.blindBoxAllocationAction('alloc','draw',candidates),{code:'BLIND_BOX_CANDIDATES_CHANGED'});
  assert.equal(api.blindBoxAllocationPending('alloc'),null);
});
test('both confirmed order and use tab expose allocation navigation, with separate receipt and draw actions',()=>{
  const read=p=>fs.readFileSync(path.join(__dirname,'../src',p),'utf8');
  assert.ok(JSON.parse(read('app.json')).pages.includes('pages/blind-box-allocation/index'));
  assert.match(read('pages/blind-box-progress/index.wxml'),/openAllocation/);
  assert.match(read('pages/use/index.wxml'),/抽卡与轮换/);
  const wxml=read('pages/blind-box-allocation/index.wxml');
  assert.match(wxml,/bindtap="acknowledge"/);
  assert.match(wxml,/bindtap="draw"/);
  assert.match(wxml,/实际交还/);
});

test('rotation inbox exposes only app-scoped pending work, formats Shanghai time and rejects a false receipt',async()=>{
  const f=fixture(),api=f.open();
  const row={id:'notice',orderId:'order',allocationId:'alloc',revision:0,location:'安顺廊桥附近',issuedAt:now,
    receivedAt:null,deadlineAt:later,exchangeAt:later,status:'AWAITING_RECEIPT'};
  f.replies.push({items:[{...row,customerId:'private',vin:'private'}]},
    {items:[{...row,status:'AWAITING_DRAW',receivedAt:now}]},
    {items:[{...row,status:'AWAITING_DRAW'}]},{items:[row,row]},
    {items:[{...row,orderId:'../../other'}]});
  const [notice]=await api.getRotationNotices();
  assert.equal(notice.exchangeText,'2027-01-30 08:00');
  assert.equal(notice.action,'查看并签收');
  assert.equal(JSON.stringify(notice).includes('private'),false);
  assert.equal((await api.getRotationNotices())[0].action,'免费抽取');
  for(let i=0;i<3;i++)await assert.rejects(api.getRotationNotices(),{code:'BLIND_BOX_RESPONSE_INVALID'});
  assert.ok(f.calls.every(r=>r.method==='GET'&&r.url.endsWith('/customer/luxury/blind-box/rotation-notices')));
});
test('a candidate change requests a fresh receipt before drawing; opening a withdrawn deep link never defaults to another allocation',async()=>{
  const {page,actions}=pageFixture({receivedText:now,receivedFingerprint:'b'.repeat(64)});
  await page.onShow();
  assert.equal(page.data.current.receivedText,'');
  assert.match(page.data.message,/候选/);
  await page.draw();
  assert.deepEqual(actions,[]);
  const stale=pageFixture().page;
  stale.onLoad({orderId:'order',allocationId:'old'});
  await stale.onShow();
  assert.equal(stale.data.current,null);
  assert.match(stale.data.message,/已更新/);
  await stale.reload();
  assert.equal(stale.data.current,null);
  assert.equal(stale.data.outdated,true);
});
test('return via the matching designation allows a confirmed B02 while a stale link cannot choose a different car',async()=>{
 const ready={kind:'RETURN',designationId:'req',status:'CONFIRMED'};
 const {page}=pageFixture(ready);
 page.onLoad({orderId:'order',allocationId:'alloc',returnOf:'req'});
 await page.onShow();
 assert.equal(page.data.current?.kind,'RETURN');
 for(const wrong of [{...ready,designationId:'other'},{kind:'INITIAL',status:'READY'},{kind:'ROTATION',status:'READY'}]){
  const stale=pageFixture(wrong).page;
  stale.onLoad({orderId:'order',allocationId:'alloc',returnOf:'req'});
  await stale.onShow();
  assert.equal(stale.data.current,null);
  assert.match(stale.data.message,/返程/);
 }
});
test('handoff status follows the completed receipt, not CONFIRMED alone',async()=>{
 const f=fixture(),api=f.open();
 const row={id:'alloc',orderId:'ord',kind:'RETURN',ruleVersionId:'BLIND_BOX_R4',revision:2,redrawCount:0,status:'CONFIRMED',
  selected:{modelLabel:'欧陆 GT',modelYear:2020,lessorName:'合成出租方'},startsAt:now,endsAt:later,designationId:'req',location:'归还地点'};
 for(const status of ['CUSTOMER_CONFIRMED','COMPLETED']){
  f.replies.push({items:[{...row,handovers:[{id:'receipt',blindBoxLeg:'DELIVERY',status}]}]});
  const [record]=await api.getBlindBoxAllocations('ord');
  assert.equal(record.delivered,status==='COMPLETED');
  assert.equal(record.statusText,status==='COMPLETED'?'返程车已交付':'车辆已确认');
 }
});
test('return disclosures distinguish an original model from a free package draw and reject inconsistent sources',async()=>{
 const f=fixture(),api=f.open();
 const row={id:'alloc',orderId:'ord',kind:'RETURN',ruleVersionId:'BLIND_BOX_R4',revision:1,redrawCount:0,
  status:'READY',startsAt:now,endsAt:later,designationId:'req',location:'安顺廊桥'};
 f.replies.push({items:[row]},{items:[{...row,designationId:'../other'}]},
  {...candidates,mechanism:'ORIGINAL_MODEL'},{...candidates,mechanism:'PACKAGE_REDRAW'},{...candidates,mechanism:'POINTS_REDRAW'});
 assert.equal((await api.getBlindBoxAllocations('ord'))[0].designationId,'req');
 await assert.rejects(api.getBlindBoxAllocations('ord'));
 assert.equal((await api.blindBoxCandidates('alloc','FIRST')).mechanism,'ORIGINAL_MODEL');
 assert.equal((await api.blindBoxCandidates('alloc','FIRST')).mechanism,'PACKAGE_REDRAW');
 await assert.rejects(api.blindBoxCandidates('alloc','FIRST'));
});
test('only a completed in-use delivery opens designation for a signed R4 or flex order',async()=>{
 const f=fixture(),api=f.open();
 for(const ruleVersionId of ['BLIND_BOX_R4','BLIND_BOX_FLEX_30D_V1']){
  const row={id:'alloc',orderId:'order',kind:'RETURN',ruleVersionId,revision:2,redrawCount:0,status:'CONFIRMED',
   selected:{modelLabel:'欧陆 GT',modelYear:2020,lessorName:'测试出租方'},startsAt:now,endsAt:later,designationId:'req',location:'交接点'};
  const delivery={id:'d',blindBoxLeg:'DELIVERY',status:'COMPLETED'};
  for(const handovers of [[],[{...delivery,status:'CUSTOMER_CONFIRMED'}],[delivery],[delivery,{id:'r',blindBoxLeg:'SEGMENT_RETURN',status:'COMPLETED'}]]){
   f.replies.push({items:[{...row,handovers,vehicleUse:'ACTIVE'}]});
   const [record]=await api.getBlindBoxAllocations('order');
   const {page,actions,owner}=pageFixture(record);
   await page.onShow();page.openDesignation();
   page.data.busy=true;page.openDesignation();
   page.data.busy=false;page.data.outdated=true;page.openDesignation();
   page.data.outdated=false;owner('other');page.openDesignation();
   owner('customer');page.onHide();page.openDesignation();
   assert.deepEqual(actions,handovers.length===1&&handovers[0]===delivery?['/exchange/request/index?orderId=order']:[]);
  }
 }
 const view=fs.readFileSync(path.join(__dirname,'../src/pages/blind-box-allocation/index.wxml'),'utf8');
 assert.match(view,/current\.canDesignate[^>]*bindtap="openDesignation"/);
});

test('a designated exchange retires the former shortcut even if the original allocation only lists its delivery',async()=>{
 const f=fixture(),api=f.open();
 const row={id:'a',orderId:'ord',kind:'INITIAL',ruleVersionId:'BLIND_BOX_FLEX_30D_V1',revision:2,redrawCount:0,status:'CONFIRMED',
  selected:{modelLabel:'欧陆 GT',modelYear:2020,lessorName:'测试出租方'},startsAt:now,endsAt:later,
  handovers:[{id:'d',blindBoxLeg:'DELIVERY',status:'COMPLETED'}]};
 for(const vehicleUse of ['RETURNED','ACTIVE','PENDING']){
  f.replies.push({items:[{...row,vehicleUse}]});
  const [item]=await api.getBlindBoxAllocations('ord');
  assert.equal(item.canDesignate,vehicleUse==='ACTIVE');assert.equal(item.returned,vehicleUse==='RETURNED');
  if(vehicleUse==='ACTIVE')assert.equal(item.statusText,'已交付');
 }
 const view=fs.readFileSync(path.join(__dirname,'../src/pages/blind-box-allocation/index.wxml'),'utf8');
 assert.match(view,/!current\.delivered.*请按约定时间/);
});
function pageFixture(changes={}) {
  let page,owner='customer',row={id:'alloc',kind:'ROTATION',orderId:'order',status:'READY',revision:1,redrawCount:0,...changes};
  const actions=[];
  const services={
    blindBoxRequestOwner:()=>owner, getBlindBoxAllocations:async()=>[{...row}], blindBoxAllocationPending:()=>null,
    blindBoxCandidates:async()=>({...candidates,revision:row.revision}),
    blindBoxAllocationAction:async(id,action)=>{
      actions.push(action);
      if(action==='acknowledge-rotation'){row.receivedText=now;return {timely:false,receivedAt:now,noticeDueAt:changes.noticeDueAt||'2026-12-31T00:00:00.000Z'};}
      if(action==='draw'){row.status='DRAWN';row.revision++;row.selected={modelLabel:'Urus',modelYear:2018,lessorName:'出租方'};return row.selected;}
      if(action==='confirm'){row.status='CONFIRMED';row.revision++;return {};}
    },
  };
  const code=fs.readFileSync(path.join(__dirname,'../src/pages/blind-box-allocation/index.js'),'utf8');
  vm.runInNewContext(code,{Page:value=>{page=value;},require:id=>id.endsWith('/services/index')?services:{go:id=>actions.push(id),confirm:async()=>true}});
  page.setData=fields=>Object.assign(page.data,fields);
  page.onLoad({orderId:'order'});
  return {page,actions,owner:id=>{owner=id;}};
}
test('the R5 rotation offers free exchange, paid retention and a pause without silently drawing or paying',async()=>{
  const {page,actions,owner}=pageFixture({flex:true,hasServiceCalendar:true,ruleVersionId:'BLIND_BOX_FLEX_30D_V1'});
  await page.onShow();
  const view=fs.readFileSync(path.join(__dirname,'../src/pages/blind-box-allocation/index.wxml'),'utf8');
  for(const label of ['免费换一台','继续使用当前车辆','暂时不用车'])assert.match(view,new RegExp(label));
  page.openRetention();
  assert.deepEqual(actions,['/exchange/stay/index?orderId=order']);
  page.data.busy=true;page.openRetention();
  page.data.busy=false;page.data.outdated=true;page.openRetention();
  page.data.outdated=false;owner('other');page.openRetention();
  page.onHide();page.openRetention();
  assert.equal(actions.length,1);
  const old=pageFixture({ruleVersionId:'BLIND_BOX_R4'});
  await old.page.onShow();old.page.openRetention();
  assert.deepEqual(old.actions,['/pages/blind-box-retention/index?orderId=order']);
});
test('a customer opens the rotation, receives the notice, draws and confirms as separate explicit actions',async()=>{
  const {page,actions}=pageFixture();
  await page.onShow();
  await page.draw();
  assert.deepEqual(actions,[]);
  await page.acknowledge();
  assert.deepEqual(actions,['acknowledge-rotation']);
  assert.match(page.data.message,/不足 72 小时/);
  await page.draw();
  assert.equal(page.data.current.selected.modelLabel,'Urus');
  await page.confirmCar();
  assert.deepEqual(actions,['acknowledge-rotation','draw','confirm']);
  assert.equal(page.data.current.status,'CONFIRMED');
  assert.match(page.data.message,/实际交接/);
});
test('a late handover plan alone does not mislabel timely notice as less than 72 hours',async()=>{
  const {page}=pageFixture({noticeDueAt:later});
  await page.onShow();
  await page.acknowledge();
  assert.doesNotMatch(page.data.message,/不足 72 小时/);
  assert.match(page.data.message,/交接时间/);
});
test('a changed login cannot submit another customer’s displayed allocation', async()=>{
  const {page,actions,owner}=pageFixture();
  await page.onShow();
  owner('other');
  await page.acknowledge();
  assert.deepEqual(actions,[]);
});
test('a confirmed allocation exposes only real handover details on this order',async()=>{
 const f=fixture(),api=f.open();
 const row={id:'allocation',orderId:'ord',kind:'INITIAL',revision:3,redrawCount:0,status:'CONFIRMED',startsAt:now,endsAt:later,
  selected:{modelLabel:'Urus',modelYear:2018,lessorName:'出租方'},handovers:[{id:'proof1',status:'PUBLISHED',blindBoxLeg:'DELIVERY'}]};
 f.replies.push({items:[row]}, {items:[{...row,handovers:[{id:'proof2',status:'DRAFT',blindBoxLeg:'DELIVERY'}]}]});
 const [item]=await api.getBlindBoxAllocations('ord');
 assert.deepEqual(item.handovers,[{id:'proof1',label:'核对本次交付凭据'}]);
 await assert.rejects(api.getBlindBoxAllocations('ord'));
});
