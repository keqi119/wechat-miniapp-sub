const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {assemble}=require('../scripts/tab-stage.cjs');
const {createNavigation,tabs}=require('../src/utils/tab-navigation');
const src=path.resolve(__dirname,'../src');
const app=require('../src/app.json');

test('record details keep the original URL and can load after the records list without bloating the shell',()=>{
 const detail='pages/record/index',name='recordDetails';
 assert.equal(app.pages.includes(detail),false);
 const bundle=app.subPackages.find(p=>p.name===name);
 assert.deepEqual(bundle.pages.map(page=>bundle.root+'/'+page),[detail]);
 assert.deepEqual(app.preloadRule['pages/records/index'],{network:'all',packages:[name]});
 assert.ok(app.tabBar.list.every(link=>app.pages.includes(link.pagePath)));
});
function stageFiles(t){
 const out=path.resolve(__dirname,'../.artifacts');
 fs.mkdirSync(out,{recursive:true});
 const root=fs.mkdtempSync(path.join(out,'tabs-check-'));
 t.after(()=>{
  assert.equal(path.dirname(root),out);
  fs.rmSync(root,{recursive:true,force:true});
 });
 function copy(name,base=src){
  fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
  fs.copyFileSync(path.join(base,name),path.join(root,name));
 }
 for(const {pagePath} of app.tabBar.list){
  for(const suffix of ['js','json','wxml','wxss'])copy(pagePath+'.'+suffix);
 }
 copy('styles/drive.wxss');
 copy('utils/page.js',path.resolve(__dirname,'../../miniprogram/src'));
 assemble(root,app);
 return name=>fs.readFileSync(path.join(root,name),'utf8');
}

test('四个深链同用深色、无原生下拉的容器，内层可滚动，模板事件逐项对应所属控制器',t=>{
 const read=stageFiles(t);
 const body=read('utils/tab-views.wxml');
 const stage=read('pages/home/index.wxml');
 assert.equal((stage.match(/class="tab-panel /g)||[]).length,4);
 assert.equal((stage.match(/bounces="{{false}}"/g)||[]).length,3);
 assert.match(stage,/class="tab-stage"/);
 assert.match(body,/class="article" bindtouchstart="touchStart"/);
 assert.match(body,/class="deck"[^>]*bindtouchstart="coverStart"/);
 assert.match(body,/class="folio" bindtouchstart="touchStart"/);
 assert.match(body,/class="mast" bindtouchstart="touchStart"/);
 assert.equal(app.window.backgroundColorTop,'#070809');
 assert.equal(app.window.backgroundColorBottom,'#070809');
 assert.equal(app.tabBar.backgroundColor,'#070809');
 const templates=[...body.matchAll(/<template name="t(\d)">([\s\S]*?)<\/template>/g)];
 assert.equal(templates.length,4);
 for(const [i,{pagePath}] of app.tabBar.list.entries()){
  const config=JSON.parse(read(pagePath+'.json'));
  assert.equal(config.disableScroll,true);
  assert.equal(config.enablePullDownRefresh,false);
  assert.equal(config.backgroundColor,'#070809');
  assert.equal(read(pagePath+'.wxml'),stage);
  assert.ok(read(pagePath+'.js').includes('makeStage('+i+','));
  const controller={};
  vm.runInNewContext(read(pagePath.replace(/index$/,'panel.js')),{
   module:controller,require:()=>({syncDriveInset(){}}),
  });
  const panel=controller.exports();
  assert.equal(Number(templates[i][1]),i);
  for(const [,handler] of templates[i][2].matchAll(/(?:bind|catch):?\w+="(\w+)"/g)){
   if(['touchStart','coverStart'].includes(handler))continue;
   assert.ok(handler.startsWith('t'+i+'_'),handler);
   assert.equal(typeof panel[handler.slice(3)],'function',handler);
  }
 }
});

test('打包后的导航区分页内切换、详情返回及已登记的换车分包，不允许任意外部或未登记分包地址',t=>{
 const read=stageFiles(t),calls=[],mod={},navigation=createNavigation();
 const wx={
  navigateTo:({url})=>calls.push('detail '+url),switchTab:o=>calls.push('native '+o.url),
 };
 vm.runInNewContext(read('utils/page.js'),{wx,module:mod,require:()=>({navigation})});
 const {go}=mod.exports,host={openTab:i=>{calls.push('tab '+i);navigation.select(i);}};
 navigation.mount(host,0);
 go('/pages/mine/index');go('/pages/mine/index');go('/pages/home/index');
 go('/pages/maincar-progress/index?id=1');
 assert.deepEqual(calls,['tab 3','tab 0','detail /pages/maincar-progress/index?id=1']);
 navigation.detach(host);
 go('/pages/home/index?from=details');
 assert.equal(calls.at(-1),'native /pages/home/index');
 assert.equal(navigation.resume(0,3),0);
 assert.equal(navigation.resume(0,3),3);
 for(const name of ['request','review','settlement','months','guide','stay']){
  const url='/exchange/'+name+'/index?orderId=example';
  go(url);assert.equal(calls.at(-1),'detail '+url);
 }
 const n=calls.length;
 for(const url of ['https://invalid.example','/exchange/admin/index','/exchange/request/index/other','/exchange/../index','//exchange/request/index',null])go(url);
 assert.equal(calls.length,n);
 assert.equal(tabs.length,4);
});
