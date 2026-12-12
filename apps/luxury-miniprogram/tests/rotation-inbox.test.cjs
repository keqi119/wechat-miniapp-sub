const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const record={id:'notice',orderId:'o',allocationId:'a',revision:3,action:'查看并签收',exchangeText:'2027-01-30 08:00'};
test('draw journey keeps one dark canvas and identifies free rotation before consent',()=>{
 const root=path.join(__dirname,'..','src');
 for(const page of ['apply','progress','allocation','retention','disclosure']){
  const read=ext=>fs.readFileSync(path.join(root,'pages','blind-box-'+page,'index.'+ext),'utf8');
  const config=JSON.parse(read('json'));
  assert.equal(config.navigationBarBackgroundColor,'#070809');
  assert.equal(config.navigationBarTextStyle,'white');
  assert.match(read('wxss'),/styles\/rotation\.wxss/);
  assert.doesNotMatch(read('wxml'),/盲盒申请|开首盒/);
  if(page==='allocation'){
   assert.match(read('wxml'),/仅确认收到通知/);
   assert.ok(read('wxml').indexOf('首次免费抽取')<read('wxml').indexOf('bindtap="acknowledge"'));
  }
 }
});
function fixture(){
 let owner='a',page,next=Promise.resolve([record]);const nav=[];
 const service={blindBoxRequestOwner:()=>owner,getRotationNotices:()=>next,getContext:()=>({authenticated:true}),
   getDashboard:async()=>({}),getMainCarRequests:async()=>({items:[]}),getLuxurySubscriptions:async()=>[{orderId:'main'}],
   mainCarPending:()=>null};
 const tools={load:async (p,fn)=>p.setData({...await fn(),loading:false}),go:v=>nav.push(v),loadSession:()=>owner,
  sameLoadSession:(a,b)=>a===b,navigation:{onShow(){},onHide(){}},dashboardView:()=>null};
 const src=fs.readFileSync(path.join(__dirname,'../src/pages/use/index.js'),'utf8');
 vm.runInNewContext(src,{Page:p=>page=p,require:k=>k.includes('services/index')?service:tools});
 page.setData=o=>Object.assign(page.data,o);
 return {page,nav,change:v=>owner=v,queue:p=>next=p};
}
test('use tab routes a notice only to its current owner, order, allocation and revision',async()=>{
 const {page,nav,change}=fixture();
 await page.onShow();
 const tap=()=>page.openRotation({currentTarget:{dataset:{id:'notice'}}});
 assert.equal(page.data.rotations[0].id,'notice');
 tap();assert.deepEqual(nav,['/pages/blind-box-allocation/index?orderId=o&allocationId=a&revision=3']);
 change('other');tap();assert.equal(nav.length,1);
 page.onHide();assert.equal(page.data.rotations.length,0);
});
test('slow or failed notices never replace the main-car order or leak to a subsequent session',async()=>{
 const {page,queue,change}=fixture();
 let resolve;queue(new Promise(f=>resolve=f));const first=page.onShow();
 await new Promise(setImmediate);
 assert.equal(page.data.segmentedSubscriptions[0].orderId,'main');
 change('b');resolve([record]);await first;assert.equal(page.data.rotations.length,0);
 queue(Promise.reject(Error('network')));await page.onShow();
 assert.equal(page.data.rotationFailed,true);assert.equal(page.data.segmentedSubscriptions[0].orderId,'main');
});
