const test=require('node:test');
const assert=require('node:assert/strict');
const {swipe}=require('../src/utils/tab-swipe');
const {createNavigation,tabs}=require('../src/utils/tab-navigation');
const {makeStage}=require('../src/utils/tab-stage');
const contact=(x,y=340,identifier=0)=>({clientX:x,clientY:y,identifier});
const start=(x=290,y)=>({touches:[contact(x,y)]});
const end=(x=120,y)=>({touches:[],changedTouches:[contact(x,y)]});

test('一次横滑只切相邻页，首尾不越界，短滑、斜滑、折返、多指、取消均忽略',()=>{
 const step=(from,to,moves=[],up=end(to))=>{
  const g=swipe(start(from));
  for(const e of moves)g.move(e);
  const result=g.end(up);
  assert.equal(g.end(up),0);
  return result;
 };
 assert.equal(step(290,72),1);
 assert.equal(step(40,280),-1);
 assert.equal(step(290,264),0);
 assert.equal(step(290,null,[],end(120,535)),0);
 assert.equal(step(290,110,[start(286,370)]),0);
 assert.equal(step(290,110,[{touches:[contact(232),contact(288,352,1)]}]),0);
 assert.equal(step(290,110,[start(116),start(320)]),0);
 assert.equal(step(290,110,[],{changedTouches:[contact(40,340,1)]}),0);
 assert.equal(step(290,110,[],{}),0);
 assert.equal(swipe({touches:[]}).end(end()),0);
 const x=swipe(start());x.cancel();assert.equal(x.end(end()),0);
});

function stage(initial=0){
 const log=[],nav=createNavigation(),frames=[];
 let user='first';
 const panels=tabs.map((tab,i)=>()=>({
  data:{loading:true,current:0,slides:[{key:'car'},{key:'draw'}],choices:[]},
  onLoad(){log.push('init'+i);},
  onShow(){log.push('show'+i);this.setData({loading:false,privateName:i?user:'',current:this.data.current});},
  onHide(){log.push('hide'+i);},
  onUnload(){log.push('dispose'+i);},
  someTap(){log.push('tap'+i);},
 }));
 const host=makeStage(initial,panels,nav,()=>({token:user,customerId:user}));
 host.setData=(patch,cb)=>{
  frames.push(patch);
  for(const [name,value] of Object.entries(patch)){
   const [root,attr]=name.split('.');
   if(attr)host.data[root][attr]=value;else host.data[root]=value;
  }
  if(cb)cb();
 };
 host.onLoad();host.onShow();
 return {host,nav,log,frames,account:v=>user=v};
}
test('四个入口都能页内点按与横滑，不切换原生页面，切换后保留车型、正确绑定按钮',()=>{
 for(let i=0;i<4;i++){
  const {host:p,nav,log}=stage(i);
  assert.equal(p.data.currentTab,i);
  assert.deepEqual(log.filter(v=>v.startsWith('show')),['show'+i]);
  nav.request(0);p.panels[0].setData({current:1});
  nav.request(1);nav.request(2);nav.request(3);nav.request(3);
  assert.equal(log.filter(v=>v==='show3').length,i===3?2:1);
  assert.equal(nav.selected(),3);
  p.touchStart(start(290));p.touchEnd(end(45));
  assert.equal(p.data.currentTab,3);
  p.touchStart(start(45));p.touchEnd(end(290));
  assert.equal(p.data.currentTab,2);
  assert.equal(nav.open(tabs[1].path),true);
  p.t1_someTap({});p.t2_someTap({});
  assert.equal(log.at(-1),'tap1');
  assert.equal(nav.open(tabs[0].path),true);
  assert.equal(p.data.t0.current,1);
  assert.equal(nav.open('/pages/record/index'),false);
  p.onHide();assert.equal(nav.open(tabs[1].path),false);
  nav.cancelReturn();p.onShow();assert.equal(nav.selected(),0);
  p.onUnload();assert.equal(nav.open(tabs[0].path),false);
 }
});
test('封面手势只交给车型轮播，正文、底栏及末张抽卡向左可到场景，弹层与竖滚不串页',()=>{
 const {host:p,nav}=stage();
 p.coverStart(start());p.touchEnd(end());assert.equal(nav.selected(),0);
 p.coverStart(start());p.panels[0].setData({current:1});p.touchEnd(end());assert.equal(nav.selected(),0);
 p.coverStart(start());p.touchEnd(end());assert.equal(nav.selected(),1);
 p.touchStart(start());p.touchMove(start(280,410));p.touchEnd(end());assert.equal(nav.selected(),1);
 p.touchStart(start());p.touchCancel();p.touchEnd(end());assert.equal(nav.selected(),1);
 p.touchStart(start());nav.request(0);p.touchEnd(end());assert.equal(nav.selected(),0);
 p.panels[0].setData({choices:[{}]});
 p.touchStart(start());p.touchEnd(end());assert.equal(nav.selected(),0);
 p.panels[0].setData({choices:[]});
 p.touchStart(start());p.touchEnd(end());assert.equal(nav.selected(),1);
});
test('更换账号时销毁原私有页，延迟回包与旧页面的生命周期不覆盖新账号',()=>{
 const {host:p,nav,account}=stage(3);
 const prior=p.panels[3];
 nav.request(2);p.onHide();account('second');p.onShow();
 assert.notEqual(prior,p.panels[3]);
 prior.setData({privateName:'leak'});
 assert.ok(!JSON.stringify(p.data).includes('first'));
 assert.ok(!JSON.stringify(p.data).includes('leak'));
 nav.request(3);assert.equal(p.data.t3.privateName,'second');
 p.onUnload();prior.setData({privateName:'leak'});
 assert.ok(!JSON.stringify(p.data).includes('leak'));
});
test('底栏横滑不连带点击，触摸取消、边缘、过期回调和短按仍有正确效果',()=>{
 const now={value:500};
 const nav=createNavigation(()=>now.value);
 const seen=[];nav.mount({openTab:i=>{seen.push(i);nav.select(i);}},0);
 nav.swipe(-1);assert.deepEqual(seen,[]);
 nav.swipe(1);nav.tap(3);assert.deepEqual(seen,[1]);
 now.value+=380;nav.tap(3);assert.deepEqual(seen,[1,3]);
 nav.swipe(1);assert.deepEqual(seen,[1,3]);
});

test('实际底栏丢弃滑动产生的附带点击，下一次主动按下立即生效，销毁后停止更新',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const nav=createNavigation(()=>1000);
 let component;
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/custom-tab-bar/index.js'),'utf8'),{
  Component:c=>component=c,
  require:k=>k.endsWith('tab-navigation')?{navigation:nav,tabs}:{swipe},
 });
 const bar={...component.methods,data:{...component.data},setData(p){Object.assign(this.data,p);}};
 const tap=i=>bar.onTap({currentTarget:{dataset:{index:i}}});
 const calls=[];
 nav.mount({openTab:i=>{calls.push(i);nav.select(i);}},0);
 component.lifetimes.attached.call(bar);
 bar.start(start(272));bar.move(start(185));bar.stop(end(105));tap(0);
 assert.equal(bar.data.selected,1);
 bar.start(start(311));bar.stop(end(311));tap(3);
 assert.equal(bar.data.selected,3);
 assert.deepEqual(calls,[1,3]);
 bar.start(start(290));bar.cancel();bar.stop(end(90));
 assert.equal(bar.data.selected,3);
 component.lifetimes.detached.call(bar);
 nav.select(2);assert.equal(bar.data.selected,3);
});
