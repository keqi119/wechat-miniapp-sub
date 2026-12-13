const test=require('node:test');
const assert=require('node:assert/strict');
const {createNavigation,tabs}=require('../src/utils/tab-navigation');
const {makeStage}=require('../src/utils/tab-stage');

test('切换卡顿超过防误触时长，也不把这次滑动的合成点击当作新操作',()=>{
 let clock=0;
 const seen=[],nav=createNavigation(()=>clock);
 const screen={openTab(i){seen.push(i);clock+=460;nav.select(i);}};
 nav.mount(screen,2);
 nav.swipe(-1);
 nav.tap(3);
 assert.deepEqual(seen,[1]);
 nav.beginPress();nav.tap(3);
 assert.deepEqual(seen,[1,3]);
});

function flow(entry,start,depth=1){
 const steps=[],pop=[];
 const stack=[];
 const nav=createNavigation(Date.now,()=>stack,opts=>pop.push(opts));
 const panels=tabs.map((_,index)=>()=>({
  data:{scrollHint:index},onShow(){steps.push(index);},
 }));
 const page=makeStage(entry,panels,nav,()=>({token:null,customerId:null}));
 page.setData=patch=>Object.assign(page.data,patch);
 stack.push(page);
 page.onLoad();page.onShow();nav.request(start);
 page.onHide();
 for(let i=0;i<depth;i++)stack.push({route:i===depth-1?'pages/records/index':'pages/profile/index'});
 return {page,nav,pop,stack,steps,returnTop(){stack.length=1;page.onShow();}};
}

test('从全部四个原生入口进入我的后，合同、账单、订单都退回同一底页，不新建我的',()=>{
 for(let entry=0;entry<4;entry++){
  for(const type of ['contracts','bills','orders']){
   const {nav,pop,page,returnTop,stack}=flow(entry,3);
   stack[1].options={type};
   const previous=page.panels[3];
   assert.equal(nav.open('/pages/mine/index'),true,type);
   assert.equal(pop.length,1);
   assert.equal(pop[0].delta,1);
   assert.equal(nav.open('/pages/mine/index'),true);
   assert.equal(pop.length,1);
   returnTop();assert.equal(page.data.currentTab,3);
   assert.equal(nav.selected(),3);assert.equal(page.panels[3],previous);
   pop[0].fail();assert.equal(nav.selected(),3);
  }
 }
});

test('我的主驾申请浏览车型和其他跨栏返回复用原页，多层详情一次返回目的栏',()=>{
 for(let i=0;i<4;i++){
  const {nav,page,pop,returnTop}=flow(0,3,3);
  const original=page.panels[0];
  assert.equal(nav.open(tabs[i].path),true);
  assert.equal(pop[0].delta,3);
  returnTop();
  assert.equal(page.data.currentTab,i);
  assert.equal(nav.selected(),i);
  assert.equal(page.panels[0],original);
  page.onHide();page.onShow();assert.equal(nav.selected(),i);
 }
});

test('失败、原生返回、直达详情或底页销毁时不复用过期目的栏',()=>{
 const {nav,pop,page,returnTop,stack}=flow(0,3);
 assert.equal(nav.open('/pages/record/index'),false);
 assert.equal(nav.open('/pages/use/index'),true);
 pop[0].fail();returnTop();assert.equal(nav.selected(),3);
 page.onHide();stack.push({route:'pages/maincar-progress/index'});
 assert.equal(nav.open('/pages/use/index'),true);
 pop[0].fail();returnTop();assert.equal(nav.selected(),2);
 page.onHide();stack.push({route:'pages/maincar-progress/index'});
 assert.equal(nav.open('/pages/mine/index'),true);page.onUnload();
 assert.equal(nav.open('/pages/home/index'),false);
 nav.cancelReturn();
 assert.equal(nav.resume(0,1,{}),1);
 const isolated=createNavigation(Date.now,()=>[{route:'pages/records/index'}],()=>assert.fail('direct link has no return page'));
 assert.equal(isolated.open('/pages/mine/index'),false);
 assert.equal(isolated.resume(3,2,{}),3);
});
