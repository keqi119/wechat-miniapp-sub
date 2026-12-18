const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const billingPolicy='MAINCAR_30D_PREPAID_V1';
test('detail selects the term before applying, retains it on return and passes no client-side amounts',async()=>{
 let detail,url;
 const prices=[3,6,12].map((months,i)=>({months,monthlyFeeAmount:4512300-i*400000,depositAmount:[7200000,6000001,5500000][i],monthlyFeeText:'月'+months,depositText:'保'+months}));
 const offer={id:'offer',canApply:true,segmented:true,monthlyApplication:true,termPrices:prices,snapshotHash:'a'.repeat(64),
  termMonthlyFees:{3:4512300,6:4112300,12:3712300},termDepositAmounts:{3:7200000,6:6000001,12:5500000}};
 const api={getMainCarOffer:async()=>offer};
 const utils={load:async(p,fn)=>p.setData({...await fn(),loading:false}),go:v=>url=v};
 const dir=path.join(__dirname,'../src/pages/maincar-detail/');
 vm.runInNewContext(fs.readFileSync(dir+'index.js','utf8'),{Page:p=>detail=p,require:id=>id.endsWith('vehicle-presentation')?{featureFor:()=>null,presentationFor:()=>null}:id.includes('services')?api:utils});
 detail.setData=v=>Object.assign(detail.data,v);detail.onLoad({id:'offer'});await detail.onShow();
 detail.chooseMonths({currentTarget:{dataset:{months:'6'}}});
 detail.chooseMonths({currentTarget:{dataset:{months:'1'}}});
 assert.equal(detail.data.selectedTerm.depositAmount,6000001);
 await detail.onShow();detail.apply();
 assert.equal(url,'/pages/maincar-application/index?id=offer&months=6');
 offer.directOrder=true;await detail.onShow();detail.apply();
 assert.equal(url,'/pages/direct/confirm/index?id=offer&months=6');
 delete offer.directOrder;
 const h=form(),p=h.page;
 p.onLoad({id:'offer',months:'6'});h.service.getMainCarOffer=api.getMainCarOffer;await p.onShow();
 assert.equal(p.data.subscriptionMonths,6);assert.equal(p.data.depositFen,6000001);assert.equal(p.data.firstMonthRentFen,4112300);
 assert.equal(p.data.guaranteeText,'保6');assert.equal(p.data.editMonths,false);
 p.accept({detail:{value:['yes']}});await p.onShow();assert.equal(p.data.accepted,true);
 h.switchTo('another');await p.onShow();assert.equal(p.data.subscriptionMonths,3);assert.equal(p.data.accepted,false);
 const view=fs.readFileSync(dir+'index.wxml','utf8');
 assert.match(view,/bindtap="chooseMonths"/);assert.match(view,/selectedTerm.totalText/);
 assert.ok(view.indexOf('chooseMonths')<view.indexOf('费用与用车范围'));
 // A priced catalogue with checkout deliberately closed must still allow a non-submitting review.
 offer.canApply=false;offer.monthlyApplication=false;url='';
 await detail.onShow();detail.apply();assert.equal(url,'/pages/maincar-application/index?id=offer&months=6');
 assert.equal(detail.data.previewOnly,true);assert.equal(detail.data.entry.canApply,false);
 assert.match(view,/previewOnly/);
 offer.monthlyApplication=true;url='';await detail.onShow();detail.apply();assert.equal(url,'');
 assert.equal(detail.data.previewOnly,false);
 offer.firstUseDateCheck=true;await detail.onShow();detail.apply();
 assert.equal(url,'/pages/maincar-application/index?id=offer&months=6');
 assert.match(view,/查询起租档期/);
});
function dateOffer(){
 return {id:'offer',canApply:false,segmented:true,monthlyApplication:true,firstUseDateCheck:true,
  snapshotHash:'a'.repeat(64),termMonthlyFees:{3:4099900,6:3899900,12:3699900}};
}
const when=offset=>new Date(Date.now()+(8+offset*24)*3600000).toISOString().slice(0,10);
test('a future first-use date may pass even when today is blocked, and only the latest result enables submission',async()=>{
 const h=form(),p=h.page,responses=[],calls=[];
 h.service.getMainCarOffer=async()=>dateOffer();
 h.service.checkMainCarFirstUse=(...args)=>{calls.push(args);return new Promise(resolve=>responses.push(resolve));};
 await p.onShow();
 p.accept({detail:{value:['yes']}});
 const first=p.choose({detail:{value:when(0)}});
 const next=p.choose({detail:{value:when(1)}});
 assert.equal(p.data.dateStatus,'checking');
 assert.deepEqual(calls,[['offer',when(0),'a'.repeat(64)],['offer',when(1),'a'.repeat(64)]]);
 await p.submit();assert.equal(h.posts(),0);
 responses[1](true);await next;
 responses[0](false);await first;
 assert.equal(p.data.dateStatus,'available');
 assert.equal(p.data.requestedStartDate,when(1));assert.equal(p.data.entry.canApply,false);
 await p.submit();assert.equal(h.posts(),1);
});
test('a stale success, failed check or account change never permits a booking',async()=>{
 const h=form(),p=h.page,offer={...dateOffer(),canApply:true};
 h.service.getMainCarOffer=async()=>offer;
 let resolve;
 h.service.checkMainCarFirstUse=async(_id,date)=>date===when(0)?new Promise(r=>{resolve=r}):false;
 await p.onShow();p.accept({detail:{value:['yes']}});
 const first=p.choose({detail:{value:when(0)}});
 await p.choose({detail:{value:when(1)}});
 resolve(true);await first;
 assert.equal(p.data.dateStatus,'unavailable');
 await p.submit();assert.equal(h.posts(),0);
 h.service.checkMainCarFirstUse=async()=>{throw Error('offline');};
 await p.checkDate();assert.equal(p.data.dateStatus,'error');
 await p.submit();assert.equal(h.posts(),0);
 h.service.checkMainCarFirstUse=async()=>true;
 await p.checkDate();assert.equal(p.data.dateStatus,'available');
 h.service.checkMainCarFirstUse=async()=>false;
 await p.onShow();assert.equal(p.data.dateStatus,'unavailable');
 h.service.checkMainCarFirstUse=async()=>new Promise(r=>{resolve=r;});
 const old=p.checkDate();
 h.switchTo('second');await p.onShow();resolve(true);await old;
 assert.equal(p.data.dateStatus,'');assert.equal(p.data.requestedStartDate,'');assert.equal(p.data.accepted,false);
});
test('when the date check is required, a concurrent loss of inventory invalidates the prior lookup',async()=>{
 const h=form(),p=h.page;
 h.service.getMainCarOffer=async()=>dateOffer();
 h.service.checkMainCarFirstUse=async()=>true;
 await p.onShow();p.accept({detail:{value:['yes']}});await p.choose({detail:{value:when(1)}});
 h.service.submitMainCar=async()=>{throw Object.assign(Error('档期变化'),{code:'MAINCAR_OFFER_UNAVAILABLE'});};
 await p.submit();
 assert.equal(p.data.dateStatus,'unavailable');
 assert.equal(p.data.requestedStartDate,when(1));
 assert.equal(p.data.submitted,null);
});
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
test('first maincar use follows Shanghai today and later stock, never a three or seven day floor',async()=>{
 const h=form(),p=h.page;
 p.onLoad({id:'offer'});await p.onShow();
 const day=offset=>new Date(Date.now()+(8+24*offset)*3600000).toISOString().slice(0,10);
 assert.equal(p.data.today,day(0));
 p.choose({detail:{value:day(-1)}});assert.equal(p.data.requestedStartDate,'');
 for(const offset of [0,1]){p.choose({detail:{value:day(offset)}});assert.equal(p.data.requestedStartDate,day(offset));}
 const page=name=>fs.readFileSync(path.join(__dirname,'../src/pages/maincar-'+name+'/index.wxml'),'utf8');
 assert.match(page('application'),/mode="date"[^>]*start="{{today}}"/);
 assert.match(page('application'),/首次启用.*档期/);
 assert.match(page('detail'),/首次启用.*档期/);
 assert.match(page('detail'),/恢复.*换用.*7个自然日.*3个工作日/);
 assert.doesNotMatch(page('detail'),/本车型至少提前7个自然日预约/);
});
function form(){
  let page,owner='one',submitted=0,visited=[];
  const legal={id:'legal',type:'luxury-application',status:'PUBLISHED',confirmedAt:'2026-12-13T00:00:00Z',title:'申请说明',version:1,content:'当前说明'};
  const service={getContext:()=>({authenticated:!!owner}),mainCarPending:()=>null,getMainCarOffer:async()=>({id:'offer',canApply:true}),getLegal:async()=>legal,submitMainCar:async()=>{submitted++;return {id:'r'};}};
  const utils={loadSession:()=>({token:owner,customerId:owner}),sameLoadSession:(a,b)=>!!a&&!!b&&a.token===b.token&&a.customerId===b.customerId,go:url=>visited.push(url),load:async(p,fn)=>{try{p.setData({...await fn(),error:''});}catch(e){p.setData({error:e.message});}}};
  const source=fs.readFileSync(path.join(__dirname,'../src/pages/maincar-application/index.js'),'utf8');
  vm.runInNewContext(source,{Page:p=>{page=p;},require:id=>id.endsWith('luxury-notice')?require('../src/services/luxury-notice'):id.includes('services')?service:utils});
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
  for(const invalid of [{type:'application'},{type:'privacy'},{status:'DRAFT'},{confirmedAt:null},{content:''}]){
    h.service.getLegal=async()=>({...h.legal,...invalid});await h.page.onShow();assert.match(h.page.data.error,/申请说明/);
  }
});
test('missing publication gives read-only product rules, never the EV agreement or a synthetic consent',async()=>{
  const h=form(),p=h.page,types=[];
  h.service.getLegal=async t=>{types.push(t);throw Object.assign(new Error('未发布'),{statusCode:404,code:'NOT_FOUND'});};
  await p.onShow();
  assert.deepEqual(types,['luxury-application']);assert.equal(p.data.legal,null);assert.equal(p.data.error,'');
  p.openLegal();assert.deepEqual(h.visited,['/pages/legal/index?luxuryNoticePreview=1']);
  p.choose({detail:{value:'2027-01-01'}});p.accept({detail:{value:['yes']}});
  assert.equal(p.data.accepted,false);p.setData({accepted:true});await p.submit();assert.equal(h.posts(),0);
  h.service.getLegal=async()=>h.legal;await p.onShow();assert.equal(p.data.accepted,false);
  p.accept({detail:{value:['yes']}});assert.equal(p.data.accepted,true);
  h.service.getLegal=async()=>({...h.legal,content:'不同正文'});await p.onShow();assert.equal(p.data.accepted,false);
  h.service.getLegal=async()=>{throw Error('网络中断');};await p.onShow();assert.match(p.data.error,/网络中断/);
});
test('four registered tabs are owned business pages with no standard swap or monthly reset copy',()=>{
  const base=path.join(__dirname,'../src'),tabs=require('../src/app.json').tabBar.list;
  assert.deepEqual(tabs.map(t=>t.text),['主驾','场景','用车','我的']);
  for(const tab of tabs) assert.doesNotMatch(fs.readFileSync(path.join(base,tab.pagePath+'.wxml'),'utf8'),/29999|29,999|每月清零|换车次数/);
});
