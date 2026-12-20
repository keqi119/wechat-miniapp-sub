const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=p=>fs.readFileSync(path.join(__dirname,'../src',p),'utf8');
function page(name,api,options={id:'id',orderId:'order'}){
 let token='one',p;const navigated=[];
 const stamp=()=>({token,customerId:token}),utils={loadSession:stamp,sameLoadSession:(a,b)=>a?.token===b?.token,go:url=>navigated.push(url),confirm:async()=>true,
 load:async(p,fn)=>{try{p.setData({...await fn(),loading:false,error:''});}catch(e){p.setData({error:e.message,loading:false});}}};
 const context={module:{exports:{}},require:id=>id.includes('services')?api:utils};
 vm.runInNewContext(source('utils/scene-page.js'),context);
 const helper=context.module.exports;
 vm.runInNewContext(source('pages/'+name+'/index.js'),{Page:def=>{p=def;},require:id=>id.endsWith('/drive')?require('../src/utils/drive'):id.endsWith('scene-page')?helper:id.endsWith('/page')?utils:id.endsWith('tab-navigation')?{navigation:{onShow(){},onHide(){}}}:require('../src/services/'+id.split('/').pop())});
 p.setData=values=>Object.assign(p.data,values);p.onLoad?.(options);
 return {p,navigated,switchUser:v=>{token=v;}};
}
const event=(field,value)=>({currentTarget:{dataset:{field}},detail:{value}});
test('保险说明展开只读取本人当前版本，不写签收，切换账号后清除披露',async()=>{
 const quote={id:'Q',commercialHash:'a'.repeat(64),disclosure:{rows:[]}};
 const api={scenePending:()=>null,resetSceneConflict:()=>{},scene:async()=>({quoteCards:[quote]}),sceneChanges:async()=>[]};
 const {p,switchUser}=page('scene-order',api);
 await p.onShow();
 const toggle=hash=>p.toggleDisclosure({currentTarget:{dataset:{id:'Q',hash}}});
 toggle('outdated');assert.equal(p.data.expandedQuote,'');
 toggle(quote.commercialHash);assert.equal(p.data.expandedQuote,quote.commercialHash);
 switchUser('two');toggle(quote.commercialHash);assert.equal(p.data.entry,null);assert.equal(p.data.expandedQuote,'');
});
test('平台关闭时即使返回可选库存也不提示可预约；选日后关闭也不能继续提交',async()=>{
 const initial={id:'488',canRequest:true,blockers:[]};
 let writes=0;
 const blocked={...initial,canRequest:false,inventory:{earliestBookableDate:'2030-02-18'},blockers:[{code:'SCENE_TRANSACTIONS_DISABLED',message:'场景预约尚未开放'}]};
 const api={getContext:()=>({authenticated:true}),scenePending:()=>null,resetSceneConflict:()=>{},
  sceneOrders:async()=>[{id:'URUS',revision:4}],sceneOrderOffers:async(id,dates)=>[dates?blocked:initial],sceneCommand:async()=>writes++};
 const {p}=page('scene-booking',api,{id:'488',orderId:'URUS'});
 await p.onShow();
 for(const [field,value] of [['date','2030-02-18'],['time','10:00'],['address','交接地址']])p.field(event(field,value));
 await p.checkDates();
 assert.equal(p.data.canSelectDates,false);
 assert.equal(p.data.entry.canRequest,false);
 assert.doesNotMatch(p.data.checkedDates?.message||'',/可查询其他起始日期/);
 await p.submit(); assert.equal(writes,0);
});
test('预约从当前真实订单取版本，页面不会沿用上个客户的地址或过期同意',async()=>{
 const posted=[];const api={scenePending:()=>null,resetSceneConflict:()=>{},getContext:()=>({authenticated:true}),
 sceneOrderOffers:async()=>[{id:'offer',canRequest:true}],sceneOrders:async()=>[{id:'O',title:'主驾 O',revision:7}],getDashboard:async()=>({subscription:{id:'B',status:'AWAITING_SIGNATURE'}}),
 sceneCommand:async(k,s)=>{posted.push(s);return {id:'S',orderId:'O'};}};
 const {p,navigated,switchUser}=page('scene-booking',api,{id:'offer'});await p.onShow();
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['days','4'],['address','本次交接地址']])p.field(event(k,v));
 await p.submit();assert.equal(posted[0].body.revision,7);assert.equal(posted[0].body.sceneOfferVersionId,'offer');
 assert.equal(posted[0].body.endAt,'2030-01-08T01:30:00.000Z');assert.match(navigated[0],/scene-order.*orderId=O/);
 switchUser('two');await p.onShow();assert.equal(p.data.address,'');assert.equal(p.data.submitted,null);
 api.sceneOrders=async()=>[];await p.onShow();assert.equal(p.data.order,null);
});
test('结算异议改动清除授权，提交前重新预览变化则停止写入',async()=>{
 const H='a'.repeat(64),row={id:'R',revision:1,sourceHash:H,availableActions:['respond','recovery-preview'],calculation:{lines:[{key:'K'}]},lines:[{key:'K'}]},record={id:'C',settlements:[row]},entry={id:'id',orderId:'order'};
 let hash=H,posts=0;const api={scenePending:()=>null,resetSceneConflict:()=>{},scene:async()=>entry,sceneCase:async()=>record,sceneFinance:async()=>({}),
 sceneRecovery:async(s,keys)=>({settlementId:'R',revision:1,sourceHash:H,disputedLineKeys:keys,recoveryHash:hash,totalAmountFen:22}),
 sceneCommand:async()=>{posts++;return entry;}};
 const {p,switchUser}=page('return-guarantee',api);await p.onShow();await p.preview();assert.equal(p.data.recoveryAccepted,false);
 p.toggle(event('recoveryAccepted',['yes']));p.dispute(event('', ['K']));assert.equal(p.data.preview,null);assert.equal(p.data.recoveryAccepted,false);
 await p.preview();await p.decide();assert.equal(posts,0);
 p.toggle(event('recoveryAccepted',['yes']));hash='b'.repeat(64);await p.decide();assert.equal(posts,0);assert.equal(p.data.preview.recoveryHash,hash);assert.equal(p.data.recoveryAccepted,false);
 p.toggle(event('recoveryAccepted',['yes']));await p.decide();assert.equal(posts,1);
 p.field(event('accountNumber','123456789012'));switchUser('two');await p.onShow();assert.equal(p.data.accountNumber,'');assert.equal(p.data.preview,null);
});

test('人工核实时可重新查询及从原命令进入本人场景或订单记录',async()=>{
 for(const [name,url] of [['scene-booking','/pages/catalog/index'],['scene-order','/pages/record/index?type=orders&id=original']]){
  let queried=0;const pending={phase:'readback',manualReview:true,orderId:'original'};
  const api={scenePending:()=>pending,getContext:()=>({authenticated:true}),sceneCommand:async(key,spec)=>{assert.equal(spec,undefined);queried++;throw Error('需人工核实');}};
  const h=page(name,api);await h.p.onShow();assert.equal(h.p.data.pending.manualReview,true);
  await h.p.resume();assert.equal(queried,1);h.p.records();assert.equal(h.navigated[0],url);
 }
});

test('多张在用订单明确选择，冲突刷新保留订单并采用新版本',async()=>{
 let orders=[{id:'B',title:'乙',revision:2},{id:'A',title:'甲',revision:8}],pending=null;
 const posted=[],api={getContext:()=>({authenticated:true}),scenePending:()=>pending,resetSceneConflict:()=>{pending=null;},
 sceneOrderOffers:async()=>[{id:'offer',canRequest:true}],sceneOrders:async()=>orders,
 sceneCommand:async(k,s)=>{posted.push(s);pending={phase:'refresh',orderId:'A',offerId:'offer'};throw Error('版本变化');}};
 const {p}=page('scene-booking',api,{id:'offer'});await p.onShow();assert.equal(p.data.order,null);
 await p.selectOrder(event('order','A'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','交接地址']])p.field(event(k,v));
 await p.submit();assert.equal(posted[0].body.orderId,'A');assert.equal(posted[0].body.revision,8);
 orders=[{...orders[1],revision:9},orders[0]];await p.reload();
 assert.equal(p.data.order.id,'A');assert.equal(p.data.order.revision,9);
 pending={phase:'refresh',orderId:'A',offerId:'offer'};orders=[orders[1]];await p.reload();assert.equal(p.data.order,null);
});

test('场景目录按所选有效订单读取目标车型，无结果时不会回退全平台车型',async()=>{
 const queried=[];
 const api={getContext:()=>({authenticated:true}),scenePending:()=>null,scenes:async()=>[],
  sceneOrders:async()=>[{id:'URUS',revision:4},{id:'GT',revision:2}],
  sceneOffers:async()=>{assert.fail('已登录场景目录不得回退公共目录');},
  sceneOrderOffers:async order=>{queried.push(order);return order==='URUS'?[{id:'488'}]:[];}};
 const {p,navigated}=page('catalog',api);await p.onShow();assert.equal(queried.length,0);
 await p.selectOrder(event('order','URUS'));assert.equal(p.data.items[0].id,'488');
 p.book({currentTarget:{dataset:{id:'488'}}});
 assert.equal(navigated[0],'/pages/scene-booking/index?id=488&orderId=URUS');
 await p.selectOrder(event('order','GT'));assert.equal(p.data.items.length,0);
 assert.deepEqual(queried,['URUS','GT']);
});

test('直接打开范围外目标车型时，预约页不会请求公共商品详情或发起预约',async()=>{
 let posted=0;
 const api={getContext:()=>({authenticated:true}),scenePending:()=>null,resetSceneConflict:()=>{},
  sceneOrders:async()=>[{id:'URUS',revision:4}],sceneOrderOffers:async()=>[{id:'488',canRequest:true}],
  sceneOffer:async()=>{assert.fail('已登录预约页不得以公共详情代替订单权限');},sceneCommand:async()=>posted++};
 const {p}=page('scene-booking',api,{id:'Portofino',orderId:'URUS'});
 await p.onShow();assert.equal(p.data.entry,null);assert.equal(p.data.offers[0].id,'488');
 await p.submit();assert.equal(posted,0);
});

test('默认档期无库存时，可以按所选日期查询本人订单的同一车型',async()=>{
 const initial={id:'488',canRequest:false,blockers:[{code:'SCENE_STOCK_UNAVAILABLE'}]};
 let queried,posted=0;
 const api={getContext:()=>({authenticated:true}),scenePending:()=>null,resetSceneConflict:()=>{},
  sceneOrders:async()=>[{id:'URUS',revision:4}],
  sceneOrderOffers:async(id,dates)=>{
   assert.equal(id,'URUS');
   if(!dates)return [initial];
   queried={...dates};return [{...initial,canRequest:true,inventory:{earliestBookableDate:'2030-02-18'},blockers:[]}];
  },sceneCommand:async()=>{posted++;return {id:'result',orderId:'URUS'};}};
 const {p}=page('scene-booking',api,{id:'488',orderId:'URUS'});
 await p.onShow();assert.equal(p.data.canSelectDates,true);
 for(const [field,value] of [['date','2030-02-18'],['time','10:00'],['address','交接地址']])p.field(event(field,value));
 await p.submit();assert.equal(posted,0);
 await p.checkDates();assert.deepEqual(queried,{inventoryFromDate:'2030-02-18',inventoryThroughDate:'2030-02-21'});
 assert.equal(p.data.checkedDates.ready,true);
 await p.submit();assert.equal(posted,1);
});

function directScenes(){
 const opts={from:'maincar',orderId:'A'};
 const state={phase:'ACTIVE',usage:{status:'ACTIVE'},orders:[{id:'B',revision:6},{id:'A',revision:8}],
  rows:[{id:'one',orderId:'A',startText:'2030-01-01',endText:'2030-01-04',statusText:'待签署',quote:{private:'internal'}}],
  offers:[{id:'GT',canRequest:true},{id:'Spider',canRequest:false,blockers:[{message:'场景预约尚未开放'}]}],
  calls:[],writes:[],pending:null};
 const api={getContext:()=>({authenticated:true}),scenePending:()=>state.pending,resetSceneConflict:()=>{state.pending=null;},
  getMainCarOrder:async id=>({id,number:id,orderId:id,phase:state.phase,activeSince:'2026-12-20T02:07:10Z',usage:state.usage}),
  sceneOrders:async()=>state.orders,scenes:async id=>{state.calls.push('records '+id);return state.rows;},
  sceneOrderOffers:async id=>{state.calls.push('offers '+id);return state.offers;},
  sceneCommand:async(k,spec)=>{state.writes.push(spec);return {id:'two',orderId:'A'};}};
 return {...page('scene-booking',api,opts),api,state};
}
const choose=id=>({currentTarget:{dataset:{id}}});
test('同号场景 · 限定本单查记录和预约，即使只剩别单也不能自动改选',async()=>{
 const {state,p,navigated,switchUser}=directScenes();await p.onShow();
 assert.deepEqual(state.calls,['records A','offers A']);assert.deepEqual(Array.from(p.data.orders,v=>v.id),['A']);
 assert.equal(p.data.records[0].quote,undefined);
 await p.selectOrder(event('order','B'));assert.equal(p.data.order.id,'A');
 p.details(choose('wrong'));p.details(choose('one'));assert.deepEqual(navigated,['/pages/scene-order/index?id=one&orderId=A']);
 state.orders=[state.orders[0]];await p.reload('B');
 assert.equal(p.data.order,null);assert.equal(p.data.orders.length,0);assert.equal(p.data.offers.length,0);
 assert.equal(p.data.records[0].id,'one');assert.equal(state.calls.filter(k=>k.startsWith('offers')).length,1);
 switchUser('another');p.details(choose('one'));assert.equal(navigated.length,1);assert.equal(p.data.records.length,0);
});
test('同号场景 · 暂停待收车、已暂停和已结清仍可核对历史，不读取其他车型或发起预约',async()=>{
 const {state,p}=directScenes();
 for(const phase of ['ACTIVE','PAUSED','SETTLING','COMPLETED']){
  state.phase=phase;state.usage.requestedReturnDate='2030-01-01';
  await p.onShow();assert.equal(p.data.order,null);assert.equal(p.data.records.length,1);
  p.selectOffer(choose('GT'));await p.submit();assert.equal(state.writes.length,0);
 }
 assert.deepEqual(state.calls,Array(4).fill('records A'));
 const xml=source('pages/scene-booking/index.wxml');
 for(const k of ['本单换用记录','本单暂不可新增换用','更换车型'])assert.ok(xml.includes(k),k);
});
test('同号场景 · 别单待核对请求须保留，拒绝重放、重置、替换或从当前订单提交',async()=>{
 const {state,p,navigated}=directScenes();
 for(const phase of ['unknown','refresh','readback']){
  const pending={phase,orderId:'B',commandKey:'other'};state.pending=pending;await p.onShow();
  assert.equal(p.data.otherPending,true);
  assert.equal(p.data.pending,null);assert.equal(p.data.order,null);
  await p.resume();await p.submit();assert.equal(state.pending,pending);assert.equal(state.writes.length,0);
 }
 state.pending={orderId:'A',phase:'readback',commandKey:'same'};await p.reload();
 state.pending={orderId:'B',phase:'readback',commandKey:'later'};await p.resume();assert.equal(state.writes.length,0);
 state.pending={orderId:'A',phase:'readback',commandKey:'newer'};await p.resume();assert.equal(state.writes.length,0);
 await p.reload();await p.resume();assert.equal(state.writes.length,1);
 assert.equal(navigated.at(-1),'/pages/scene-order/index?id=two&orderId=A');
});
test('同号场景 · 更换车型清除原库存结论，提交仅沿用本单当前修订和勾选车型',async()=>{
 const {state,p}=directScenes();await p.onShow();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','合成交接地址']])p.field(event(k,v));
 p.setData({checkedDates:{ready:true}});p.changeOffer();
 assert.equal(p.data.entry,null);assert.equal(p.data.checkedDates,null);
 p.selectOffer(choose('Spider'));await p.submit();assert.equal(state.writes.length,0);
 p.changeOffer();p.selectOffer(choose('GT'));
 state.pending={orderId:'B',phase:'unknown',commandKey:'original'};await p.submit();assert.equal(state.writes.length,0);
 state.pending=null;await p.reload();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','合成交接地址']])p.field(event(k,v));
 await p.submit();assert.equal(state.writes.length,1);
 assert.equal(state.writes[0].body.orderId,'A');assert.equal(state.writes[0].body.revision,8);assert.equal(state.writes[0].body.sceneOfferVersionId,'GT');
});
test('同号场景 · 换号后或数据来源不一致时拒绝读取他单记录或继续办理',async()=>{
 const {p,state,navigated,api}=directScenes();
 state.rows[0].orderId='B';await p.onShow();assert.match(p.data.error,/本单|来源|记录/);assert.ok(!p.data.records.length);
 state.rows[0].orderId='A';api.getMainCarOrder=async()=>({id:'B',orderId:'B',phase:'ACTIVE',activeSince:'2026-12-20T02:07:10Z'});
 await p.reload();assert.ok(p.data.error);p.details(choose('one'));assert.equal(navigated.length,0);
 assert.equal(state.writes.length,0);
});

test('从原订单开始预约后，另单出现待核对请求，当前页面不能代为发出旧操作',async()=>{
 const {state,p}=directScenes();
 await p.onShow();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','测试交接地址']])p.field(event(k,v));
 const attempt=p.submit();
 state.pending={orderId:'B',phase:'unknown',commandKey:'earlier'};
 await attempt;
 assert.equal(state.writes.length,0,'不能在甲单提交时重放乙单预约');
 assert.equal(state.pending.commandKey,'earlier');
});

test('同单换用 · 车型读取故障不隐藏已核实的预约记录，权限或登录失败不能继续显示',async()=>{
 const {p,navigated,api}=directScenes();
 api.sceneOrderOffers=async()=>{throw Error('网络暂不可用');};
 await p.onShow();
 assert.equal(p.data.error,'');assert.equal(p.data.offerFailed,true);
 assert.equal(p.data.order,null);assert.equal(p.data.offers.length,0);
 p.details(choose('one'));assert.equal(navigated.length,1);
 api.sceneOrderOffers=async()=>{throw Object.assign(Error('登录过期'),{statusCode:401});};
 await p.reload();assert.match(p.data.error,/登录过期/);p.details(choose('one'));assert.equal(navigated.length,1);
});
test('同单换用 · 返回原订单保留本人的时间与交接地址，清除旧库存，换号清空',async()=>{
 const {p,state,switchUser}=directScenes();await p.onShow();
 p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['days','4'],['address','本次交接点']])p.field(event(k,v));
 p.setData({checkedDates:{ready:true}});p.onHide();await p.onShow();
 assert.equal(p.data.address,'本次交接点');assert.equal(p.data.time,'09:30');assert.equal(p.data.days,7);
 assert.equal(p.data.checkedDates,null);
 switchUser('next');state.rows=[];await p.onShow();
 assert.equal(p.data.address,'');assert.equal(p.data.entry,null);assert.equal(p.data.days,3);
});
test('同单换用 · 本单发起后离开页面，晚到的回执不能在别的页面打开',async()=>{
 const {state,p,api,navigated}=directScenes();let finish,start;
 const begun=new Promise(resolve=>{start=resolve;});
 api.sceneCommand=async()=>new Promise(resolve=>{finish=resolve;start();});
 await p.onShow();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','测试交接地址']])p.field(event(k,v));
 const sending=p.submit();await begun;p.onHide();
 finish({id:'late',orderId:'A'});await sending;
 assert.equal(navigated.length,0);assert.equal(state.writes.length,0);
});

test('同单换用 · 确认期间离开又返回时，原确认不能越过新一轮核对',async()=>{
 const {p,state}=directScenes();await p.onShow();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','本次交接点']])p.field(event(k,v));
 const attempt=p.submit();
 p.onHide();const next=p.onShow();await Promise.all([attempt,next]);
 assert.equal(state.writes.length,0);assert.equal(p.data.address,'本次交接点');
 await p.submit();assert.equal(state.writes.length,1);
});
test('同单换用 · 历史行明示可以查看换用详情',()=>{
 const xml=source('pages/scene-booking/index.wxml');
 assert.match(xml,/<button wx:for="\{\{records\}\}"[^>]*bindtap="details">[^]*?查看详情[^]*?<\/button>/);
});

test('同单换用 · 返回后重新核对车型，晚到的上次查档期结果不能恢复旧库存',async()=>{
 const {p,api,state}=directScenes();await p.onShow();p.selectOffer(choose('GT'));
 for(const [k,v] of [['date','2030-01-01'],['time','09:30'],['address','本次交接点']])p.field(event(k,v));
 let finish;
 api.sceneOrderOffers=async(id,dates)=>dates?new Promise(resolve=>{finish=resolve;}):state.offers;
 const result=p.checkDates();p.onHide();await p.onShow();
 assert.equal(p.data.checkedDates,null);finish(state.offers);await result;
 assert.equal(p.data.checkedDates,null);assert.equal(p.data.busy,false);
});
