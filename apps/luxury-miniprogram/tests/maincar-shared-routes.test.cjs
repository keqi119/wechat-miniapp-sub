const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=path.resolve(__dirname,'../../miniprogram/src/pages');
const {patchRecord,patchRecords}=require('../scripts/order-pages.cjs');
function renderPage(name,patch,services) {
 const script=fs.readFileSync(path.join(base,name,'index.js'),'utf8');
 const xml=fs.readFileSync(path.join(base,name,'index.wxml'),'utf8');
 const result=patch(script,xml);
 let page,links=[];
 const utils={load:async(p,fn)=>{try{p.setData({...await fn(),error:''});}catch(e){p.setData({error:e.message});}},go:url=>links.push(url)};
 vm.runInNewContext(result.script,{Page:v=>page=v,wx:{setNavigationBarTitle(){}},require:id=>id.includes('segmented-order-page')?{methods:{},readSegmentedOrder:async()=>({})}:id.includes('luxury-order')?require('../src/utils/luxury-order'):id.includes('services')?services:utils});
 page.setData=v=>Object.assign(page.data,v);return {page,links,xml:result.template};
}
const order={id:'o',businessKind:'LUXURY_MAINCAR',type:'orders',orderDetail:{orderId:'o'}};
test('owned maincar order detail retains records but removes generic change and monthly usage controls',async()=>{
 const {page,xml,links}=renderPage('record',patchRecord,{getRecord:async()=>order});
 page.onLoad({type:'orders',id:'o',businessKind:'STANDARD_SUBSCRIPTION'});await page.reload();
 assert.equal(page.data.record.businessKind,'LUXURY_MAINCAR');assert.doesNotMatch(xml,/bindtap="openOrderUsage"|bindtap="openOrderChanges"/);
 assert.match(xml,/bindtap="openOrderRelated"/);assert.match(xml,/bindtap="openElectronicContracts"/);
});
test('direct addon, entitlements and change links only read owned order; generic APIs never execute',async()=>{
 for(const type of ['addons','entitlements','orderchanges']){
   const calls=[];const svc={getRecord:async(t,id)=>{calls.push([t,id]);return order;}};
   const {page}=renderPage('records',patchRecords,svc);
   page.onLoad({type,orderId:'o',businessKind:'STANDARD_SUBSCRIPTION'});await page.reload();
   assert.deepEqual(calls,[['orders','o']]);assert.equal(page.data.scopedOrder.id,'o');assert.equal(page.data.scopedOrder.businessKind,'LUXURY_MAINCAR');
 }
});
test('stale identity, missing kind, foreign kind and no current order fail closed',async()=>{
 for(const wrong of [{...order,id:'another'},{...order,orderDetail:{orderId:'another'}},{...order,businessKind:null},{...order,businessKind:'STANDARD_SUBSCRIPTION'}]){
   const {page}=renderPage('records',patchRecords,{getDashboard:async()=>({subscription:{id:'o'}}),getRecord:async()=>wrong});
   page.onLoad({type:'entitlements'});await page.reload();assert.ok(page.data.error);assert.ok(!page.data.scopedOrder);
 }
});test('no current order never loads usage, and linked application catalogue returns to maincar tab',async()=>{
 const {page}=renderPage('records',patchRecords,{getDashboard:async()=>({subscription:null})});
 page.onLoad({type:'entitlements'});await page.reload();assert.match(page.data.error,/暂无可核对的订单/);
 const {patchApplicationDetail}=require('../scripts/application-detail.cjs');
 const {page:detail,links}=renderPage('application-detail',patchApplicationDetail,{});
 detail.openCatalog();assert.deepEqual(links,['/pages/home/index']);
});

test('undelivered own annual order reaches 06 confirmation and contracts but rejects foreign plan routes',()=>{
 const {page,links}=renderPage('record',patchRecord,{});let notices=0;page.orderNotice=()=>{notices++;};page.data={type:'orders',id:'o',record:{id:'o',mainCarSchema:'LUXURY_MAINCAR_SEGMENTED_V1',status:'AWAITING_PAYMENT'},order:{available:true,contracts:[{id:'six',phase:'BUSINESS_CONFIRMATION',url:'/pages/contract-plan/index?orderId=o&kind=termination'},{id:'contract',url:'/pages/electronic-contracts/index?orderId=o&taskId=task-one'},{id:'foreign',phase:'BUSINESS_CONFIRMATION',url:'/pages/contract-plan/index?orderId=another&kind=termination'}]}};
 for(const id of ['six','contract','foreign'])page.openOrderRelated({currentTarget:{dataset:{group:'contracts',id}}});
 assert.deepEqual(links,['/pages/contract-plan/index?orderId=o&kind=termination','/pages/electronic-contracts/index?orderId=o&taskId=task-one']);assert.equal(notices,1);
});

test('从主驾原单核对结算时优先展示原有明细，普通入口与其他记录不改顺序',async()=>{
 const id='MC20261218AABBCC0011223344';
 const {page,xml}=renderPage('record',patchRecord,{getRecord:async()=>({...order,id,orderDetail:{orderId:id}})});
 for(const [type,key,section,focus] of [
  ['orders',id,'settlement',true],['orders',id,undefined,false],
  ['orders','o','settlement',false],['payments',id,'settlement',false]
 ]){
  page.onLoad({type,id:key,section});await page.reload();
  assert.equal(page.data.settlementFirst,focus);
 }
 assert.match(xml,/settlementFirst && luxurySubscription.monthly/);
 assert.match(xml,/order:-1[^>]*><view class="section-title">年度结算与保证金/);
 assert.equal(xml.split('年度结算与保证金').length,2);
});
