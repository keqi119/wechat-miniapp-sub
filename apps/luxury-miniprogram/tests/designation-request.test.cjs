const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const model=require('../src/exchange/request/model');
const {selection,local,instant,readList,readOptions}=model;
const stamp='2027-03-31T14:15:01.000Z',start='2027-03-31T15:00:00.000Z',end='2027-04-03T15:00:00.000Z';
const info={orderId:'order',checkedAt:stamp,current:{custodyId:'car',latestStartAt:'2027-04-24T03:00:00.000Z',
 rotationDueAt:'2027-04-26T03:00:00.000Z',segmentEndAt:'2027-04-27T03:00:00.000Z'},message:'',items:[]};
const car={modelId:'model',label:'法拉利 488 Spider',year:2018,availabilityHash:'a'.repeat(64),returnKind:'PACKAGE_REDRAW',fromOriginalPool:false};
const available={orderId:'order',custodyId:'car',checkedAt:stamp,startsAt:start,endsAt:end,days:3,canPay:false,locked:false,
 dailyFen:99900,designatedFeeFen:299700,serviceFeeFen:80000,subtotalFen:379700,items:[car]};
const record={...available,...car,id:'req',revision:0,status:'REQUESTED',createdAt:stamp,outboundLocation:'换出点',returnLocation:'归还点'};
delete record.items;
const offer={id:'o',sourceHash:'e'.repeat(64),revision:0,status:'HELD',createdAt:stamp,expiresAt:'2027-03-31T14:45:00.000Z',
 lessorName:'合成租赁公司',requiresB03:true,returnKind:'ORIGINAL_MODEL',region:'OUTSIDE_OUTER_RING',distanceMeters:12600,
 transportFen:9450,totalFen:389150,canPay:false};
const held={...record,locked:true,offer};
test('a confirmed pair remains in view after quote expiry and cannot be withdrawn as a free pending offer',()=>{
 const booked={...held,revision:1,status:'CONFIRMED',offer:{...offer,revision:1,status:'CONFIRMED'}};
 const list={...info,current:null,checkedAt:end,items:[booked]};
 const state=readList(list,'order');
 assert.equal(state.pending.booked,true);assert.equal(state.pending.statusText,'已预付 · 待交接');
 assert.equal(state.items.length,0);
 assert.equal(readList({...list,items:[{...record,status:'CANCELLED',paymentReview:true}]},'order').paymentReview,true);
 assert.equal(readList({...list,items:[{...booked,paymentReview:false}]},'order').paymentReview,false);
 for(const bad of [{offer},{offer:null,locked:false},{revision:0},{status:'REQUESTED'}])
  assert.throws(()=>readList({...list,items:[{...booked,...bad}]},'order'));
});
test('paid cancellation links B07 after both vehicles are released and never presents an unpaid withdrawal',()=>{
 const item={...held,status:'CANCELLED',revision:2,locked:false,settlement:'ASSESS',offer:{...offer,status:'CANCELLED',revision:2}};
 const state=readList({...info,items:[item]},'order'),row=state.items[0];
 assert.deepEqual(state.followup,{id:row.id,label:row.label,more:0});
 assert.equal(readList(info,'order').followup,null);
 assert.equal(row.statusText,'已取消');assert.equal(row.settlement,'ASSESS');assert.equal(row.held,false);
 assert.throws(()=>readList({...info,items:[{...item,status:'REQUESTED'}]},'order'));
});
test('B08 receipts come from this reservation, customer confirmation is distinct from handoff and role switching closes navigation',async()=>{
 const r={...held,revision:1,status:'CONFIRMED',settlement:'PAID',offer:{...offer,revision:1,status:'CONFIRMED'}};
 const old={leg:'ORIGINAL_RETURN',actualAt:start,id:'returned',status:'COMPLETED',revision:1};
 const pending={leg:'DESIGNATED_DELIVERY',actualAt:start,id:'drive',status:'PUBLISHED',revision:2};
 const booked={...r,transferStage:'PUBLISHED',handovers:[pending,old]};
 const list={...info,current:null,items:[booked]};
 const {page,service,nav,switchOwner}=fixture();
 service.designationRequest=async()=>list;
 await page.onShow();
 assert.equal(page.data.pending.progress.title,'待核对交付');
 assert.deepEqual(page.data.pending.progress.steps.map(x=>x.id),['returned','drive']);
 assert.equal(page.data.pending.progress.reviewId,'drive');
 const click=id=>page.handover({currentTarget:{dataset:{id,request:r.id}}});
 click('unknown');click('drive');switchOwner();click('returned');
 assert.deepEqual(nav,['/pages/handover/index?id=drive']);
 assert.equal(page.data.pending,null);
 const get=item=>readList({...list,items:[item]},'order').pending;
 const confirmed=get({...r,transferStage:'CUSTOMER_CONFIRMED',handovers:[old,{...pending,status:'CUSTOMER_CONFIRMED'}]});
 assert.equal(confirmed.progress.title,'等待交付完成');
 assert.equal(confirmed.progress.reviewId,'');
 for(const change of [{transferStage:'IN_USE'},{handovers:[pending]},{handovers:[old,old]},
   {handovers:[old,{...pending,id:'../drive'}]},{handovers:[old,{...pending,status:'SUPERSEDED'}]}])
  assert.throws(()=>get({...booked,...change}));
});
test('a return allocation can only be opened from the matching confirmed exchange after delivery',async()=>{
 const step=(leg,id)=>({leg,id,actualAt:start,status:'COMPLETED',revision:1});
 const r={...held,revision:1,status:'CONFIRMED',settlement:'PAID',offer:{...offer,revision:1,status:'CONFIRMED'},
  transferStage:'IN_USE',handovers:[step('ORIGINAL_RETURN','old'),step('DESIGNATED_DELIVERY','out')],recovery:{id:'back',status:'READY'}};
 const list={...info,current:null,items:[r],ruleVersionId:'BLIND_BOX_FLEX_30D_V1'};
 const {page,service,nav,switchOwner}=fixture();
 service.designationRequest=async()=>list;
 await page.onShow();
 assert.equal(page.data.pending.progress.returnAction,'查看返程安排');
 assert.equal(page.data.flex,true);
 page.months();
 assert.equal(nav.pop(),'/exchange/months/index?orderId=order');
 assert.equal(readList({...list,ruleVersionId:undefined},'order').flex,false);
 const open=(id,request='req')=>page.recovery({currentTarget:{dataset:{id,request}}});
 open('outside');open('back','other');open('back');switchOwner();open('back');page.months();
 assert.deepEqual(nav,['/pages/blind-box-allocation/index?orderId=order&allocationId=back&returnOf=req']);
 const get=v=>readList({...list,items:[v]},'order');
 for(const bad of [{id:'../wrong',status:'READY'},{id:'b',status:'ARCHIVED'},{}])
  assert.throws(()=>get({...r,recovery:bad}));
 assert.throws(()=>get({...r,offer:{...r.offer,returnKind:'END_SEGMENT'}}));
 const paused={...r,pauseAt:Date.parse(end),recovery:undefined};
 assert.match(get(paused).pending.progress.note,/实际收车后暂停/);
 assert.equal(get(paused).pending.progress.returnId,'');
 assert.throws(()=>get({...paused,recovery:r.recovery}));
 assert.throws(()=>get({...paused,pauseAt:Date.parse(end)+1}));
 const restored={...r,status:'CLOSED',revision:2,locked:false,transferStage:'RESTORED',
  handovers:[...r.handovers,step('DESIGNATED_RETURN','ret')],recovery:{id:'back',status:'CONFIRMED'},
  offer:{...offer,revision:2,status:'COMPLETED'}};
 assert.equal(get(restored).items[0].progress.title,'返程车已交付');
 assert.throws(()=>get({...restored,recovery:undefined}));
});
test('B08 return while waiting for recovery and returned at segment end have distinct destinations',()=>{
 const completed=(leg,id)=>({id,leg,revision:1,status:'COMPLETED',actualAt:leg==='DESIGNATED_RETURN'?end:start});
 const handovers=[completed('ORIGINAL_RETURN','old'),completed('DESIGNATED_DELIVERY','out'),completed('DESIGNATED_RETURN','back')];
 const r={...held,revision:1,status:'CONFIRMED',settlement:'PAID',offer:{...offer,revision:1,status:'CONFIRMED'},handovers,transferStage:'RETURN_DUE'};
 const list=item=>readList({...info,current:null,items:[item]},'order');
 assert.equal(list(r).pending.progress.title,'指定车已归还');
 const result=list({...r,status:'CLOSED',revision:2,locked:false,transferStage:'RETURNED',offer:{...offer,revision:2,status:'COMPLETED',returnKind:'END_SEGMENT'}});
 assert.equal(result.pending,null);
 assert.equal(result.items[0].progress.steps.length,3);
 assert.equal(result.items[0].statusText,'交接已完成');
 const stopped={...r,status:'CLOSED',revision:2,locked:false,transferStage:'PAUSED',offer:{...offer,revision:2,status:'COMPLETED'}};
 const view=item=>readList({...info,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',current:null,items:[item]},'order');
 const row=view(stopped).items[0];
 assert.equal(row.statusText,'已交还并暂停');
 assert.equal(row.progress.returnId,'');
 assert.equal(row.progress.paused,true);
 assert.equal(view(stopped).recentPause.id,stopped.id);
 assert.throws(()=>list(stopped));
 assert.throws(()=>view({...stopped,handovers:handovers.slice(0,2)}));
 assert.throws(()=>view({...stopped,recovery:{id:'wrong',status:'READY'}}));
});
function fixture(context={}){
 let page,owner='self';
 const calls=[],nav=[];
 const service={blindBoxRequestOwner:()=>owner,designationRequest:async(...args)=>{calls.push(args);return args[1]?'':info;}};
 const file=path.join(__dirname,'../src/exchange/request/index.js');
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{...context,Page:p=>page=p,require:id=>id.endsWith('/services/index')?service:
  id==='./model'?model:{go:id=>nav.push(id),confirm:async()=>true}});
 page.setData=patch=>Object.assign(page.data,patch);page.onLoad({orderId:'order'});
 return {page,service,calls,nav,switchOwner(){owner='different';}};
}
test('a held quote discloses the actual lessor, single distance and complete total, never submits funds',()=>{
 const read=r=>readList({...info,current:null,items:[r]},'order').pending;
 const result=read(held);
 assert.equal(result.held,true);assert.equal(result.total,'3,891.50');assert.equal(result.transport,'94.50');
 assert.equal(result.expires,'03月31日 22:45');assert.match(result.back,/原车型/);
 assert.equal(result.lessor,offer.lessorName);assert.match(result.distance,/12.6 公里/);
 for(const bad of [{totalFen:379700},{distanceMeters:12601},{status:'RELEASED'},{transportFen:0},{canPay:true},{expiresAt:stamp},{expiresAt:end}]){
  assert.throws(()=>read({...held,offer:{...offer,...bad}}));
 }
 assert.throws(()=>read({...held,locked:false}));
 assert.throws(()=>read({...held,offer:undefined}));
 const expired=read({...held,locked:false,offer:{...offer,status:'EXPIRED'}});
 assert.equal(expired.held,false);assert.ok(!expired.total);assert.match(expired.note,/到期/);
});
test('server-clock expiry removes the current quote before a reload and a hidden page cancels the timer',async()=>{
 let task,wait,removed=0,calls=0;
 const {page,service}=fixture({setTimeout(fn,delay){task=fn;wait=delay;return 42;},clearTimeout(id){if(id===42)removed++;}});
 service.designationRequest=async()=>{if(++calls===2)throw Error('网络异常');return {...info,current:null,items:[held]};};
 await page.onShow();assert.ok(page.data.pending.held);
 assert.ok(wait<=Date.parse(offer.expiresAt)-Date.parse(stamp)+1000&&wait>0);
 await task();assert.equal(page.data.pending,null);assert.equal(page.data.failed,true);
 await page.onShow();page.onHide();assert.ok(removed>0);
 await task();assert.equal(calls,3);assert.equal(page.data.pending,null);
});
const change=(field,value)=>({detail:{value},currentTarget:{dataset:{field,id:value}}});
test('before a lookup, show the selected days plus a single service charge and distinguish crossing the prepaid balance',()=>{
 const state=readList({...info,current:{...info.current,paidUntil:end}},'order');
 const first=selection(state);
 assert.equal(first.estimate,'3,797');
 assert.equal(first.needsAdvance,false);
 assert.equal(first.paidThrough,'04月03日 23:00');
 const long=selection(state,{...first,days:14});
 assert.equal(long.needsAdvance,true);assert.equal(long.estimate,'14,786');
 assert.equal(selection(readList(info,'order')).paidThrough,'');
 assert.throws(()=>readList({...info,current:{...info.current,paidUntil:stamp}},'order'));
 const view=fs.readFileSync(path.join(__dirname,'../src/exchange/request/index.wxml'),'utf8');
 assert.ok(view.indexOf('¥{{estimate}}')>0&&view.indexOf('¥{{estimate}}')<view.indexOf('bindtap="lookup"'));
 assert.match(view,/needsAdvance/);assert.match(view,/800 元.*换出和换回/);
});
test('calendar uses Beijing civil time and counts 24-hour days across months and midnight',()=>{
 assert.equal(instant('2027-04-01','00:30'),'2027-03-31T16:30:00.000Z');
 assert.equal(local('2027-04-30T16:00:00Z'),'2027-05-01 00:00');
 assert.throws(()=>instant('2027-02-29','02:00'));assert.throws(()=>instant('2027-06-30','25:00'));
 const d=selection(readList(info,'order'));
 assert.equal(d.date,'2027-03-31');assert.equal(d.time,'23:00');assert.equal(d.ends,'04月03日 23:00');assert.equal(d.days,3);
 assert.throws(()=>selection(readList(info,'order'),{...d,days:15}));
});
test('options are bound to the signed order, active vehicle, exact period and separate price lines',()=>{
 const date={custodyId:'car',startsAt:start,days:3};
 const o=readOptions(available,'order',date);
 assert.equal(o.subtotal,'3,797');assert.equal(o.items[0].pool,'跨套餐');assert.ok(o.items[0].image);
 for(const bad of [{canPay:true},{locked:true},{orderId:'wrong'},{endsAt:start},{custodyId:'old'},{serviceFeeFen:0},
 {subtotalFen:5000},{items:[car,car]},{items:[{...car,availabilityHash:''}]}])
  assert.throws(()=>readOptions({...available,...bad},'order',date));
 assert.throws(()=>readList({...info,items:[{...record,orderId:'foreign'}]},'order'));
});
test('changing a date clears the previous model. Only the most recent lookup can restore results',async()=>{
 const {page,service}=fixture();await page.onShow();
 let done;service.designationRequest=()=>new Promise(r=>done=r);
 const lookup=page.lookup();page.change(change('time','23:42'));done(available);await lookup;
 assert.equal(page.data.quote,null);assert.equal(page.data.time,'23:42');
 page.change(change('time','23:00'));service.designationRequest=async()=>available;await page.lookup();
 page.choose(change('model','model'));assert.equal(page.data.chosen.modelId,'model');
 page.change(change('days','1'));assert.equal(page.data.days,4);assert.equal(page.data.chosen,null);assert.equal(page.data.quote,null);
});
test('request contains no client price or inventory promise. Lost response reuses the exact command and withdrawal is free',async()=>{
 const {page,service,calls}=fixture();await page.onShow();
 let attempts=0;
 service.designationRequest=async(id,action,body)=>{
  calls.push([id,action,body]);
  if(!action)return {...info,items:[{...record,revision:1,status:'CANCELLED',reason:'客户已撤回'}]};
  if(action==='options')return available;
  if(action==='submit'){
   if(++attempts===1)throw Error('网络暂时中断');
   return record;
  }
  return {...record,revision:1,status:'CANCELLED',reason:'客户已撤回'};
 };
 await page.lookup();page.choose(change('model','model'));await page.send();
 assert.equal(attempts,0);
 page.location(change('outboundLocation','换出点'));page.location(change('returnLocation','归还点'));
 await page.send();assert.equal(attempts,1);await page.send();assert.equal(attempts,2);
 const writes=calls.filter(x=>x[1]==='submit');assert.deepEqual(writes[0],writes[1]);
 assert.deepEqual(Object.keys(writes[0][2]).sort(),['availabilityHash','custodyId','days','idempotencyKey','modelId','outboundLocation','returnLocation','startsAt']);
 assert.equal(page.data.pending.id,'req');await page.cancel();assert.equal(page.data.pending,null);
 assert.equal(calls.at(-1)[1],undefined);assert.equal(calls.at(-2)[1],'cancel');assert.deepEqual({...calls.at(-2)[2]},{id:'req',revision:0});
 assert.equal(page.data.ok,'已撤回，未收取费用。');assert.equal(page.data.failed,false);
});
test('account switch or a hidden page cannot restore customer addresses or submit another request',async()=>{
 const {page,service,switchOwner}=fixture();await page.onShow();
 let arrive;service.designationRequest=()=>new Promise(ok=>arrive=ok);
 const lookup=page.lookup();switchOwner();arrive(available);await lookup;
 assert.equal(page.data.quote,null);assert.equal(page.data.checking,false);assert.equal(page.data.failed,true);page.onHide();assert.equal(page.data.outboundLocation,'');
 assert.equal(page.data.pending,null);assert.equal(page.data.items.length,0);
});
test('the Scene tab opens only a returned active R4 order and never keeps the last owner when loading fails',async()=>{
 let page,who='owner',answer;
 const nav=[],api={blindBoxRequestOwner:()=>who,designationOrders:async()=>[{orderId:'r4',model:'旅行车'}]};
 const file=path.join(__dirname,'../src/pages/catalog/index.js');
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:p=>page=p,require:()=>({api,go:p=>nav.push(p),sync:()=>{},navigation:{onHide(){}}})});
 page.setData=patch=>Object.assign(page.data,patch);
 await page.refreshExchange();page.exchange(change('order','other'));assert.equal(nav.length,0);
 page.exchange(change('order','r4'));assert.deepEqual(nav,['/exchange/request/index?orderId=r4']);
 api.designationOrders=()=>new Promise(ok=>answer=ok);
 const loading=page.refreshExchange();who='other';answer([{orderId:'r4'}]);await loading;
 page.exchange(change('order','r4'));assert.equal(nav.length,1);assert.equal(page.data.exchangeRows.length,0);
 api.designationOrders=async()=>{throw Error('网络异常');};
 await page.refreshExchange();assert.equal(page.data.exchangeFailed,true);page.onHide();assert.equal(page.data.exchangeFailed,false);
});
test('customer transport sends only the exact order id and the owner scoped action',async()=>{
 const {createBlindBoxAllocationApi}=require('../src/services/blind-box-allocations');
 const sent=[],session={token:'synthetic',expiresAt:'2100-01-01',customer:{id:'a'}};
 let reply={items:[{orderId:'r4',model:'GT'}]};
 const api=createBlindBoxAllocationApi({storageKey:'session',apiBase:'https://local.test'},q=>{
  sent.push(q);q.success({statusCode:200,data:reply});
 },{getStorageSync:()=>session});
 assert.equal((await api.designationOrders())[0].orderId,'r4');
 reply={items:[{orderId:'bad?admin',model:'NO'}]};await assert.rejects(api.designationOrders());
 await api.designationRequest('order','options',{custodyId:'c',startsAt:start,days:3});
 await api.designationRequest('order','cancel',{id:'req',revision:0,price:10});
 assert.ok(sent.every(q=>q.header.Authorization==='Bearer synthetic'));
 assert.equal(sent[2].method,'GET');assert.equal(new URL(sent[2].url).searchParams.get('startsAt'),start);
 assert.deepEqual(sent[3].data,{revision:0});assert.match(sent[3].url,/orders\/order\/designations\/req\/cancel$/);
 assert.throws(()=>api.designationRequest('order','decline',{}));
});
