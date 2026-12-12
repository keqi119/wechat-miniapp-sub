const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../src',file),'utf8');

function tab(name,wx={},service={}){
 const visited=[],exports={};let page;
 vm.runInNewContext(read('utils/drive.js'),{wx,module:exports});
 const go=url=>visited.push(url);
 const helpers={
  '../../services/index':service,'../../utils/drive':exports.exports,
  '../../utils/tab-navigation':{navigation:{onShow(){},onHide(){}}},
  '../../utils/page':{go},'../../utils/scene-page':{go},'../../utils/maincar':{}
 };
 vm.runInNewContext(read('pages/'+name+'/index.js'),{wx,Page:p=>page=p,require:key=>helpers[key]});
 page.setData=values=>Object.assign(page.data,values);
 page.onLoad();
 return {page,visited};
}

test('场景、用车、我的沿用各自背景和同一安全区，胶囊跟随窗口变化',()=>{
 for(const [name,photo] of Object.entries({catalog:'pass',use:'cabin',mine:'coast'})){
  const base='pages/'+name+'/index',config=JSON.parse(read(base+'.json'));
  assert.equal(config.navigationStyle,'custom');
  assert.equal(config.navigationBarTextStyle,'white');
  assert.match(read(base+'.wxss'),/styles\/drive\.wxss/);
  assert.ok(read(base+'.wxml').includes('/assets/drive/'+photo+'.jpg'));
  let bottom=91;
  const {page}=tab(name,{getMenuButtonBoundingClientRect:()=>({bottom}),getWindowInfo:()=>({statusBarHeight:50})});
  assert.ok(page.data.driveTop>bottom);
  bottom=103;page.onResize();assert.ok(page.data.driveTop>bottom);
  const absent=tab(name,{getMenuButtonBoundingClientRect(){throw Error('not ready');},getWindowInfo:()=>({statusBarHeight:57})});
  assert.ok(absent.page.data.driveTop>=57+40);
  assert.ok(tab(name).page.data.driveTop>=60);
 }
 const shared=read('styles/drive.wxss');
 assert.match(shared,/77px \+ env\(safe-area-inset-bottom\)/);
 assert.match(shared,/min-height:\s*4[4-9]px/);
});

test('个人页登录状态变化清空资料，主驾、抽卡、订单、账单、积分与账户入口仍可分别访问',()=>{
 let signedIn=true;
 const {page,visited}=tab('mine',{}, {getContext:()=>({authenticated:signedIn,profile:{name:'示例昵称',mobile:'1'+'3'.repeat(10),privateValue:'unrelated'}})});
 page.onShow();assert.equal(page.data.profile.name,'示例昵称');
 assert.equal(page.data.profile.mobile,'133****3333');assert.equal(page.data.profile.privateValue,undefined);
 const routes={openProfile:'profile/index',openMainCar:'maincar-progress/index',openBlindBox:'blind-box-progress/index',
  openProgress:'luxury-progress/index',openOrders:'records/index?type=orders',openContracts:'records/index?type=contracts',
  openBills:'records/index?type=bills',openPoints:'points/index',openSettings:'settings/index'};
 for(const [action,url] of Object.entries(routes)){
  assert.ok(read('pages/mine/index.wxml').includes('bindtap="'+action+'"'));
  page[action]();assert.equal(visited.pop(),'/pages/'+url);
 }
 signedIn=false;page.onShow();assert.equal(page.data.profile.name,undefined);
});

test('月付主驾在用和暂停的订单入口仍区分订单，暂停不能误触场景换车',()=>{
 const {page,visited}=tab('use');
 const event={currentTarget:{dataset:{id:'sample'}}};
 const subscription={orderId:'sample',currentSegment:{status:'ACTIVE'},monthly:{status:'PAUSED'}};
 page.data.segmentedSubscriptions=[subscription];
 page.order(event);assert.equal(visited.pop(),'/pages/record/index?type=orders&id=sample');
 page.bookScene(event);assert.equal(visited.length,0);
 subscription.monthly.status='ACTIVE';page.bookScene(event);
 assert.equal(visited.pop(),'/pages/scene-booking/index?orderId=sample');
 page.blindBoxProgress();assert.equal(visited.pop(),'/pages/blind-box-progress/index');
});
