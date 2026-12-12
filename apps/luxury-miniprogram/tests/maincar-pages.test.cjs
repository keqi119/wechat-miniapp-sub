const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function form(){
  let page,owner='one',submitted=0,visited=[];
  const legal={id:'legal',type:'application',status:'PUBLISHED',title:'申请说明',version:1,content:'当前说明'};
  const service={getContext:()=>({authenticated:!!owner}),mainCarPending:()=>null,getMainCarOffer:async()=>({id:'offer',canApply:true}),getLegal:async()=>legal,submitMainCar:async()=>{submitted++;return {id:'r'};}};
  const utils={loadSession:()=>({token:owner,customerId:owner}),sameLoadSession:(a,b)=>!!a&&!!b&&a.token===b.token&&a.customerId===b.customerId,go:url=>visited.push(url),load:async(p,fn)=>{try{p.setData({...await fn(),error:''});}catch(e){p.setData({error:e.message});}}};
  const source=fs.readFileSync(path.join(__dirname,'../src/pages/maincar-application/index.js'),'utf8');
  vm.runInNewContext(source,{Page:p=>{page=p;},require:id=>id.includes('services')?service:utils});
  page.setData=v=>Object.assign(page.data,v);page.onLoad({id:'offer'});
  return {page,service,legal,visited,switchTo:v=>{owner=v;},posts:()=>submitted};
}
test('source change or account replacement clears form, previous success and consent',async()=>{
  const h=form(),p=h.page;await p.onShow();
  assert.equal(p.data.accepted,false);
  p.choose({detail:{value:'2027-01-01'}});await p.submit();assert.equal(h.posts(),0);
  p.accept({detail:{value:['yes']}});h.service.getLegal=async()=>({...h.legal,version:2});await p.onShow();
  assert.equal(p.data.accepted,false);p.accept({detail:{value:['yes']}});await p.submit();
  assert.equal(h.posts(),1);assert.match(h.visited[0],/maincar-progress/);
  h.switchTo('two');await p.onShow();assert.equal(p.data.requestedStartDate,'');assert.equal(p.data.accepted,false);assert.equal(p.data.submitted,null);assert.equal(p.data.formError,'');
});
test('source document must be the published, readable application agreement',async()=>{
  const h=form();
  for(const invalid of [{type:'privacy'},{status:'DRAFT'},{content:''}]){
    h.service.getLegal=async()=>({...h.legal,...invalid});await h.page.onShow();assert.match(h.page.data.error,/申请说明/);
  }
});
test('four registered tabs are owned business pages with no standard swap or monthly reset copy',()=>{
  const base=path.join(__dirname,'../src'),tabs=require('../src/app.json').tabBar.list;
  assert.deepEqual(tabs.map(t=>t.text),['主驾','场景','用车','我的']);
  for(const tab of tabs) assert.doesNotMatch(fs.readFileSync(path.join(base,tab.pagePath+'.wxml'),'utf8'),/29999|29,999|每月清零|换车次数/);
});