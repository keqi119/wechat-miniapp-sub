const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const billingPolicy='MAINCAR_30D_PREPAID_V1';
test('monthly enrollment selects total duration, never an initial stint, and old servers cannot charge the new durations',async()=>{
 const h=form(),p=h.page,offer={id:'offer',segmented:true,months:3,canApply:true,snapshotHash:'a'.repeat(64)};
 h.service.getMainCarOffer=async()=>offer;
 await p.onShow();assert.deepEqual([...p.data.monthOptions],[3,6,12]);
 assert.equal(p.data.subscriptionMonths,3);
 p.choose({detail:{value:'2027-02-08'}});p.accept({detail:{value:['yes']}});await p.submit();
 assert.equal(h.posts(),0);assert.match(p.data.formError,/月付/);
 h.service.getMainCarOffer=async()=>({...offer,monthlyApplication:true,termMonthlyFees:{3:4099900,6:3899900,12:3699900}});
 await p.onShow();let body;h.service.submitMainCar=async input=>{body=input;return {id:'request'};};
 for(const months of [6,4,12,1])p.chooseMonths({currentTarget:{dataset:{months}}});
 assert.equal(p.data.subscriptionMonths,12);assert.equal(p.data.firstMonthRentFen,3699900);assert.equal(p.data.depositFen,7399800);assert.equal(p.data.accepted,false);
 p.accept({detail:{value:['yes']}});await p.submit();
 assert.equal(body.subscriptionMonths,12);assert.equal(body.billingPolicy,billingPolicy);
 assert.equal(body.offerSnapshotHash,offer.snapshotHash);assert.equal('requestedMonths' in body,false);
 h.switchTo('two');await p.onShow();assert.equal(p.data.subscriptionMonths,3);
});
test('home reserves the original 77px navigation plus safe inset and monthly form describes actual custody',()=>{
 const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
 assert.match(read('pages/home/index.wxss'),/77px \+ env\(safe-area-inset-bottom\)/);
 assert.match(read('custom-tab-bar/index.wxss'),/height:56px/);
 assert.match(read('custom-tab-bar/index.wxss'),/padding:8px 8px calc\(12px \+ env/);
 const application=read('pages/maincar-application/index.wxml');
 for(const text of ['订阅周期','首月订阅费','实际收车','30 天','12 个月','最低付费','作废'])assert.ok(application.includes(text),text);
 assert.doesNotMatch(application+read('pages/maincar-detail/index.wxml'),/本次用车月数|每次至少|整月计费|按本段月数付费/);
});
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
