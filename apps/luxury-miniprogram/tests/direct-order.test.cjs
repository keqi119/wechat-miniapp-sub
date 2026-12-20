const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createMainCarOrdersApi}=require('../src/services/maincar-orders');
const base='https://test.invalid',root='/customer/luxury/maincar-orders',session={token:'own',customer:{id:'c1'},expiresAt:'2100-01-01T00:00:00Z'};
const config={storageKey:'qa',apiBase:base};
const hash='a'.repeat(64),offer={id:'o1',snapshotHash:hash,modelText:'法拉利 488 Spider',directOrder:true,termPrices:[
 {months:3,monthlyFeeAmount:3899900,depositAmount:7799800},{months:6,monthlyFeeAmount:3599900,depositAmount:7199800}]};
const fees={monthlyFen:3899900,depositFen:7799800,totalFen:11699700},id='MC20261218AABBCC0011223344';
const notice={id:'notice',version:2,title:'主驾订阅须知',contentHash:hash},credit={...notice,id:'credit',title:'信用核验说明'};
const document=(ref,type)=>({...ref,content:'合成文本',confirmedAt:'2026-12-18T03:00:00Z',status:'PUBLISHED',type});
const car={id:'c1',brand:'法拉利',model:'488 Spider',year:2018,bodyColor:'黄色',interiorColor:'深棕',city:'上海',
 mileageKm:23000,photos:['/api/public/media/file-01','https://other.invalid/private'],availableDate:'2099-01-02',selectionHash:hash,
 insurance:{startDay:'2099-01-02',throughDay:'2099-01-31',lines:[{insurer:'合成保险',kinds:['交强险','商业险']}]},
 sharing:{title:'告知',name:'出租人',content:'合成告知',noticeHash:hash,lessorHash:hash}};
const view={notice,credit,fees,firstMonthKm:2000,minimumFeeFen:11699700,excessKmFen:1500,reviewHours:24,signingHours:24,requestedStartDate:'2099-01-02',subscriptionMonths:3,items:[car],canSubmit:true,blockers:[]};
const receipt={id,number:id,phase:'PENDING_REVIEW',label:'待审核',revision:0,expiresAt:'2099-01-03T00:00:00Z'};
const order={...receipt,vehicle:car,requestedStartDate:view.requestedStartDate,subscriptionMonths:3,fees,credit:{documentId:'credit',version:2},creditDecision:'DECLINE'};
function setup(send){
 const requests=[],native=[],cache={qa:session},platform={getStorageSync:k=>cache[k],removeStorageSync:k=>delete cache[k],setStorageSync:(k,v)=>cache[k]=v,
 requestPayment:opts=>{native.push(opts);opts.success({errMsg:'ok'});}};
 const api=createMainCarOrdersApi(config,r=>{requests.push(r);send(r,cache);},platform);
 return {api,cache,native,requests};
}
const ok=(r,data)=>r.success({statusCode:200,data});
test('真实车辆与所选档位完全相符才可勾选，照片限定在已核准公开媒体，换账号丢弃在途结果',async()=>{
 const {api,requests}=setup(r=>ok(r,view));
 const result=await api.mainCarVehicles(offer,3,view.requestedStartDate);
 assert.deepEqual(result.items[0].photos,[base+'/api/public/media/file-01']);
 assert.equal(result.items[0].interiorColor,'深棕');
 assert.equal(requests[0].header.Authorization,'Bearer own');
 assert.ok(requests[0].url.includes(root+'/vehicles?offerVersionId=o1'));
 await assert.rejects(api.mainCarVehicles(offer,6,view.requestedStartDate));
 await assert.rejects(api.mainCarVehicles(offer,3,'2099-01-03'));
 const stale=setup((r,cache)=>{cache.qa={...session,token:'other'};ok(r,view);});
 await assert.rejects(stale.api.mainCarVehicles(offer,3,view.requestedStartDate),{code:'SESSION_CHANGED'});
 const mismatch=setup(r=>ok(r,{...view,fees:{...fees,totalFen:3899900}}));
 await assert.rejects(mismatch.api.mainCarVehicles(offer,3,view.requestedStartDate));
});
test('下单授权独立，网络错误只能重放原命令，不接收前端拼出的价格，不把证件姓名写入重试信息',async()=>{
 let n=0;
 const {api,cache,requests}=setup(r=>++n===1?r.fail({}):ok(r,receipt));
 const args=[offer,view,car.id,{notice:true,sharing:true,credit:'DECLINE'}];
 await assert.rejects(api.placeMainCarOrder(...args.slice(0,3),{notice:true,sharing:false,credit:'ACCEPT'}));
 assert.equal(n,0);
 await assert.rejects(api.placeMainCarOrder(...args),{code:'NETWORK'});
 assert.ok(api.pendingMainCarOrder());
 assert.doesNotMatch(JSON.stringify(cache['qa:main-orders']),/出租人|深棕|合成告知|3899900/);
 await assert.rejects(api.placeMainCarOrder(...args));
 assert.equal(n,1);
 assert.equal((await api.retryMainCarOrder()).number,id);
 assert.deepEqual(requests[0].data,requests[1].data);
 const body=requests[1].data;
 assert.equal(body.vehicleId,'c1');
 assert.equal(body.subscriptionMonths,3);
 assert.equal(body.credit.decision,'DECLINE');
 assert.ok(body.ownerSharing.accepted);
 assert.equal(body.consents[0].documentId,'notice');
 assert.equal(api.pendingMainCarOrder(),null);
});
test('微信成功提示不能自行当成到账，须查询服务器，原账号切换不能继续唤起支付',async()=>{
 const ticket={paymentId:'paid01',timeStamp:'1',signType:'RSA',nonceStr:'rnd',package:'prepay_id=TEST',paySign:'test-only'};
 const ready={...order,phase:'PENDING_PAYMENT',orderId:id};
 const {api,native,requests}=setup(r=>ok(r,r.method==='POST'?ticket:{id:'paid01',status:'PENDING'}));
 const result=await api.payMainCarInitial(ready);
 assert.equal(result.status,'PENDING');assert.equal(requests[0].data.totalFen,11699700);
 assert.ok(requests[1].url.endsWith('/customer/payments/paid01'));assert.equal(native.length,1);
 const stale=setup((r,c)=>{c.qa=null;ok(r,ticket);});
 await assert.rejects(stale.api.payMainCarInitial(ready));
 assert.equal(stale.native.length,0);
 await assert.rejects(api.payMainCarInitial(order));
});
function screen(name,service){
 let page,visited=[];
 const stamp={token:'customer-A',customerId:'C'};
 const wx={redirectTo:({url})=>visited.push(url),showToast:()=>{},showModal:o=>o.success({confirm:true})};
 const utils={go:url=>visited.push(url),loadSession:()=>({...stamp}),sameLoadSession:(a,b)=>!!a&&a.token===b.token&&a.customerId===b.customerId,
  confirm:async()=>true,toastError:()=>{}};
 const file=path.join(__dirname,'../src/pages/direct',name,'index.js');
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{wx,Page:p=>page=p,require:id=>id.endsWith('/services/index')?service:id.endsWith('/utils/page')?utils:require(path.resolve(path.dirname(file),id)),setTimeout:()=>0,clearTimeout(){}});
 page.setData=values=>Object.assign(page.data,values);
 return {page,visited,stamp};
}
const tap=(key,value)=>({currentTarget:{dataset:{[key]:value}}});
test('确认订阅 • 单车明确选中，多车不代选，日期查车防乱序，须知返回保留选择并防止二次提交',async()=>{
 const docs={'luxury-application':document(notice,'luxury-application'),'luxury-credit-verification':document(credit,'luxury-credit-verification')};
 let submit=0;
 const service={getContext:()=>({authenticated:true}),getMainCarOffer:async()=>offer,getLegal:async type=>docs[type],
  pendingMainCarOrder:()=>null,previewLegalDocument:()=>'/pages/legal/index?preview=doc',mainCarVehicles:async()=>view,
  placeMainCarOrder:async(o,v,carId,choice)=>{submit++;assert.equal(carId,'c1');assert.equal(choice.credit,'DECLINE');return receipt;}};
 const {page:p,visited}=screen('confirm',service);
 p.onLoad({id:'o1',months:'3'});await p.onShow();
 const day=value=>p.pickDate({detail:{value}});
 await day('2099-01-02');
 assert.equal(p.data.selected,'c1');
 assert.equal(p.data.terms.minimum,'¥116,997.00');
 assert.equal(p.data.terms.km,2000);
 assert.equal(p.data.terms.extra,'¥15.00');
 assert.equal(p.data.car.insurance.lines[0].kinds.join('、'),'交强险、商业险');
 assert.equal(p.data.canPlace,false);
 let resolve;
 service.mainCarVehicles=async(o,m,d)=>d==='2099-01-03'?new Promise(r=>resolve=r):{...view,requestedStartDate:d,items:[car,{...car,id:'c2'}].map(v=>({...v,availableDate:d}))};
 const slow=day('2099-01-03');await day('2099-01-04');resolve(view);await slow;
 assert.equal(p.data.day,'2099-01-04');assert.equal(p.data.selected,'');
 p.choose(tap('id','c1'));
 p.read(tap('kind','notice'));
 assert.ok(visited.at(-1).startsWith('/pages/legal/'));
 p.onHide?.();await p.onShow();
 assert.equal(p.data.selected,'c1');
 p.toggle(tap('key','notice'));p.toggle(tap('key','sharing'));
 assert.equal(p.data.canPlace,true);assert.equal(p.data.credit,'DECLINE');
 p.read(tap('kind','credit'));assert.equal(p.data.credit,'DECLINE');
 p.toggle(tap('key','credit'));assert.equal(p.data.credit,'ACCEPT');
 assert.equal(p.data.notice,true);assert.equal(p.data.sharing,true);
 p.toggle(tap('key','credit'));assert.equal(p.data.credit,'DECLINE');
 p.toggle(tap('key','credit'));
 p.choose(tap('id','c2'));assert.equal(p.data.canPlace,false);
 p.choose(tap('id','c1'));
 if(!p.data.notice)p.toggle(tap('key','notice'));
 if(!p.data.sharing)p.toggle(tap('key','sharing'));
 assert.equal(p.data.credit,'DECLINE');
 await Promise.all([p.place(),p.place()]);
 assert.equal(submit,1);
 assert.equal(visited.at(-1),'/pages/direct/order/index?id='+id);
});
test('订单进度 • 补件不重建订单，交接和签约去往同一订单，切换账号清空上客数据',async()=>{
 let current={...order,phase:'NEEDS_INFO',reason:'请核对证件'};
 const updates=[],service={getContext:()=>({authenticated:true}),getMainCarOrder:async()=>current,
  updateMainCarOrder:async(r,name,data)=>{updates.push([r.id,name,data]);current={...r,phase:'PENDING_REVIEW'};return current;}};
 const {page:p,visited,stamp}=screen('order',service);p.onLoad({id});await p.onShow();
 p.noteInput({detail:{value:'已补交副页'}});await p.supplement();
 assert.deepEqual(JSON.parse(JSON.stringify(updates)),[[id,'resubmit',{note:'已补交副页'}]]);
 current={...order,orderId:id,phase:'PENDING_SIGNATURE',signingReady:true};await p.onShow();p.sign();
 assert.equal(visited.at(-1),'/pages/electronic-contracts/index?orderId='+id);
 current={...current,phase:'CONFIRM_HANDOVER',delivery:{handoverId:'h1'}};await p.onShow();p.checkHandover();
 assert.equal(visited.at(-1),'/pages/handover/index?id=h1');
 stamp.token=null;await p.onShow();
 assert.equal(p.data.order,null);
});
test('独立账单入口仅将主驾首月费与保证金引回同单，其余账单和旧单保留原路',()=>{
 const {directNavigation}=require('../scripts/night-edition.cjs');
 const source=f=>fs.readFileSync(path.resolve(__dirname,'../../miniprogram/src/pages/'+f+'/index.js'),'utf8');
 const page=directNavigation(source('record'),'record'),list=directNavigation(source('records'),'records');
 assert.match(list,/directOrders\(\).*direct\/order\/index/);
 assert.match(page,/首期合计支付/);
 const predicate=page.match(/function directInitial\(row\)\{([\s\S]*?)\n\}/);
 const testBill=Function('row',predicate[1]);
 for(const [billType,sequence,yes] of [['DEPOSIT',0,true],['SUBSCRIPTION',1,true],['SUBSCRIPTION',2,false],['DEPOSIT',1,false],['OTHER',1,false]]){
   assert.equal(testBill({orderId:id,billType,sequence}),yes);
   assert.equal(testBill({orderId:'legacy',billType,sequence}),false);
 }
 assert.equal(source('record').includes('directInitial'),false);
});

test('重试明确显示待核对的原订单期限和起租日，不带入当前打开的其他车型',async()=>{
 const prior={vehicleId:'other',offerVersionId:'previous',subscriptionMonths:6,requestedStartDate:'2099-01-18'};
 const {page:p}=screen('confirm',{pendingMainCarOrder:()=>prior});
 p.onLoad({id:'o1',months:'3'});await p.onShow();
 assert.equal(p.data.pending,true);
 assert.equal(p.data.pendingPeriod,'2099-01-18 起租 · 6 个月');
 assert.equal(p.data.pendingElsewhere,true);
 assert.equal(p.data.canPlace,false);
 p.onUnload();
});

test('直订核对单 • 缺少保险、月里程、最低承诺或首月期间错位时不可提交',async()=>{
 const changes=[{firstMonthKm:null},{minimumFeeFen:fees.totalFen+1},{excessKmFen:undefined},
  {items:[{...car,insurance:null}]},{items:[{...car,insurance:{...car.insurance,throughDay:'2099-01-30'}}]},
  {items:[{...car,insurance:{...car.insurance,lines:[{insurer:'合成保险',kinds:['商业险']}]}}]}];
 for(const bad of changes){
  const {api}=setup(r=>ok(r,{...view,...bad}));
  await assert.rejects(api.mainCarVehicles(offer,3,view.requestedStartDate),{code:'ORDER_DATA'});
 }
 const {requiresMainCarDisclosure}=require('../src/utils/quote-disclosure');
 assert.equal(requiresMainCarDisclosure('R8'),true);
 assert.equal(requiresMainCarDisclosure('R7'),true);
 assert.equal(requiresMainCarDisclosure('R9'),false);
});
test('主驾直订须知 • 版本号相同而标题或摘要变更时清除选择',async()=>{
 for(const corrupt of [{title:'旧稿'},{contentHash:'b'.repeat(64)},{contentHash:undefined}]){
  const service={getContext:()=>({authenticated:true}),getMainCarOffer:async()=>offer,pendingMainCarOrder:()=>null,
   getLegal:async type=>type==='luxury-application'?{...document(notice,type),...corrupt}:document(credit,type),mainCarVehicles:async()=>view};
  const {page:p}=screen('confirm',service);
  p.onLoad({id:'o1',months:'3'});await p.onShow();
  assert.equal(p.data.canPlace,false);assert.equal(p.data.terms,null);
  assert.match(p.data.error,/须知/);
 }
});

test('客户端核对北京时间半开区间，拒绝缩短一秒、错日和含内部资料的错误信息',async()=>{
 const coverageWindow={startsAt:'2099-01-02T14:55:00.000Z',endsAt:'2099-02-01T14:55:00.000Z'};
 const read=data=>setup(r=>ok(r,data)).api.mainCarVehicles(offer,3,view.requestedStartDate);
 const prepared={...view,coverageWindow,transactionsEnabled:false};
 const result=await read(prepared);
 assert.equal(result.canSubmit,true);assert.equal(result.transactionsEnabled,false);
 assert.equal(result.coveragePeriod,'2099-01-02 22:55:00 至 2099-02-01 22:55:00');
 for(const bad of [
  {startsAt:coverageWindow.startsAt,endsAt:'2099-02-01T14:54:59.000Z'},
  {startsAt:'2099-01-02T16:00:00.000Z',endsAt:'2099-02-01T16:00:00.000Z'},
  {startsAt:'invalid',endsAt:'invalid'}])
  await assert.rejects(read({...prepared,coverageWindow:bad}),{code:'ORDER_DATA'});
 const blocked=await read({...prepared,canSubmit:false,items:[],blockers:['本车的保险披露资料尚未齐备。','内部保单 SCENARIO-0001 VIN']});
 assert.ok(blocked.blockers.includes('本车的保险披露资料尚未齐备。'));
 assert.doesNotMatch(blocked.blockers.join(''),/SCENARIO|VIN|保单|档期/);
 const wxml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/confirm/index.wxml'),'utf8');
 assert.match(wxml,/terms\.coveragePeriod/);assert.match(wxml,/签约.*暂未开放/);
 assert.match(wxml,/开放后才能审核通过并发起签约/);
 assert.doesNotMatch(wxml,/更换期望起租日，再查该车型档期/);
});

test('首期待核对或已核清待交付时显示原单进度，不发起支付请求',async()=>{
 let current={...order,orderId:id,phase:'EXCEPTION',label:'首期待核对',issue:'首期账单和款项待核对，请勿重复支付'};
 const {api,native,requests}=setup(r=>ok(r,current));
 const {page}=screen('order',api);
 page.onLoad({id});await page.onShow();
 for(const item of [current,{...current,label:'交付复核中',issue:'首期已核清，正在复核交付条件'}]){
  current=item;
  await page.reload();
  assert.equal(page.data.order.label,item.label);
  assert.equal(page.data.order.issue,item.issue);
  await page.pay();
  await assert.rejects(api.payMainCarInitial(page.data.order));
 }
 assert.equal(native.length,0);
 assert.ok(requests.every(r=>r.method==='GET'));
 const wxml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 assert.match(wxml,/wx:if="\{\{order\.phase==='PENDING_PAYMENT' && !order\.issue\}\}"[^>]*bindtap="pay"/);
 assert.match(wxml,/\{\{order\.issue\}\}/);
});

test('签约进度随原单更新，待他方签署或归档不显示重复签约或取消入口',async()=>{
 let current={...order,orderId:id,phase:'PENDING_SIGNATURE',label:'待本人签署',signingStep:'CUSTOMER',signingReady:true,canCancel:true};
 const {api,requests}=setup(r=>ok(r,current));
 const {page,visited}=screen('order',api);
 page.onLoad({id});await page.onShow();
 assert.equal(page.data.order.canCancel,true);
 current={...current,signingStep:'RESUME',canCancel:false};await page.reload();page.sign();
 assert.equal(visited[0],'/pages/electronic-contracts/index?orderId='+id);
 await page.cancel();
 assert.ok(requests.every(r=>r.method==='GET'),'签署进行中不能直接取消');
 for(const signingStep of ['CHECKING','OWNER','PLATFORM','ARCHIVING']){
  page.setData({feedback:'原页面提示'});
  current={...current,signingStep,signingReady:false};
  await page.reload();page.sign();await page.cancel();await page.pay();
  assert.equal(page.data.feedback,'');
  assert.equal(page.data.order.canCancel,false);
  assert.equal(page.data.order.signingStep,signingStep);
  assert.ok(requests.every(r=>r.method==='GET'));
  assert.equal(visited.length,1);
 }
 current={...order,orderId:id,phase:'PENDING_SIGNATURE',signingReady:true};
 await page.reload();page.sign();
 assert.equal(visited.length,2,'兼容旧版订单返回');
 const source=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 assert.match(source,/wx:if="\{\{order\.canCancel\}\}"[^>]*bindtap="cancel"/);
 assert.match(source,/继续签署原合同/);
 assert.doesNotMatch(source,/wx:else class="muted">正在准备合同/);
});

test('从签署页返回核对原单期间与读取失败后，不使用旧的签约或取消按钮',async()=>{
 let deliver,current={...order,orderId:id,phase:'PENDING_SIGNATURE',signingStep:'CUSTOMER',signingReady:true,canCancel:true};
 const updates=[];
 const service={getMainCarOrder:async()=>current,updateMainCarOrder:async()=>updates.push('post')};
 const {page,visited}=screen('order',service);
 page.onLoad({id});await page.onShow();page.onHide();
 service.getMainCarOrder=()=>new Promise((_ok,reject)=>{deliver=reject;});
 const pending=page.onShow();
 service.getMainCarOrder=async()=>current;
 page.sign();assert.deepEqual(visited,[],'核对期间不使用旧签署入口');
 await page.cancel();assert.deepEqual(updates,[],'核对期间不沿用旧取消权限');
 deliver(Error('合成读取失败'));await pending;
 assert.ok(page.data.error);
 page.sign();await page.cancel();
 assert.deepEqual(visited,[]);assert.deepEqual(updates,[]);
 service.getMainCarOrder=async()=>({...current,signingStep:'RESUME',canCancel:false});
 await page.reload();page.sign();assert.equal(visited.length,1);
});

test('主驾订单 · 320 像素窄屏仍保留至少 44 像素高的签署和查看按钮',()=>{
 const styles=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxss'),'utf8').replace(/\s+/g,'');
 for(const kind of ['.solid','.outline']){
  const rule=styles.split('}').find(item=>item.split('{')[0].includes('.folio.progress'+kind));
  assert.ok(rule&&rule.includes('min-height:max(44px,94rpx)'),kind);
 }
});

test('主驾交接 · 异议时不重复确认，重发后只打开当前交接单，实交和两次确认分开显示到秒',async()=>{
 const d={handoverId:'h1',revision:1,status:'PUBLISHED',actualAt:'2026-12-21T02:07:10Z',readingKm:507};
 let current={...order,orderId:id,phase:'CONFIRM_HANDOVER',delivery:d};
 const service={getMainCarOrder:async()=>current};
 const {page,visited,stamp}=screen('order',service);
 page.onLoad({id});await page.onShow();
 assert.equal(page.data.order.deliveryTime,'2026-12-21 10:07:10');
 page.checkHandover();assert.deepEqual(visited,['/pages/handover/index?id=h1']);
 page.onHide();let deliver;
 service.getMainCarOrder=()=>new Promise(ok=>{deliver=ok;});
 const update=page.onShow();page.checkHandover();assert.equal(visited.length,1);
 current={...current,phase:'HANDOVER',delivery:{...d,status:'OBJECTION_SUBMITTED'}};
 deliver(current);await update;page.checkHandover();
 assert.equal(visited.length,1);
 current={...current,phase:'CONFIRM_HANDOVER',delivery:{...d,handoverId:'h2',revision:2}};
 service.getMainCarOrder=async()=>current;
 await page.reload();page.checkHandover();
 assert.deepEqual(visited.slice(1),['/pages/handover/index?id=h2']);
 current={...current,phase:'CONFIRM_START',delivery:{...current.delivery,status:'CUSTOMER_CONFIRMED',customerConfirmedAt:'2026-12-21T02:09:12Z'}};
 await page.reload();page.checkHandover();
 assert.equal(page.data.order.customerConfirmationTime,'2026-12-21 10:09:12');
 assert.equal(page.data.order.start,'');assert.equal(visited.length,2);
 current={...current,phase:'ACTIVE',activeSince:d.actualAt,confirmedAt:'2026-12-21T02:21:40Z',delivery:{...current.delivery,status:'COMPLETED'}};
 await page.reload();assert.equal(page.data.order.start,'2026-12-21 10:07:10');
 assert.equal(page.data.order.activationTime,'2026-12-21 10:21:40');
 current={...current,phase:'CONFIRM_HANDOVER',delivery:{...d,handoverId:'resume',actualAt:'2027-01-15T06:30:00Z',resumed:true}};
 await page.reload();
 assert.equal(page.data.order.deliveryTime,'2027-01-15 14:30:00');
 assert.equal(page.data.order.activationTime,'','首次运营确认时间不能用于本次恢复');
 assert.equal(page.data.order.start,'2026-12-21 10:07:10');
 assert.ok(page.data.order.canConfirmHandover);
 page.onHide();page.checkHandover();assert.equal(visited.length,2);
 service.getMainCarOrder=async()=>{throw Error('读取失败');};
 await page.onShow();page.checkHandover();assert.equal(visited.length,2);
 service.getMainCarOrder=async()=>current;
 current={...current,phase:'CONFIRM_HANDOVER',delivery:{...d,status:'SUPERSEDED'}};
 await page.reload();page.checkHandover();assert.equal(visited.length,2);
 current={...current,delivery:d};await page.reload();
 stamp.customerId='another';page.checkHandover();assert.equal(visited.length,2);assert.equal(page.data.order,null);
 const xml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 for(const title of ['本人确认','运营确认起租','首次交付','下单时里程','交车里程','按实际交付时间起算'])assert.ok(xml.includes(title),title);
});

test('主驾履约 · 余额和恢复预约与原单对应，只跳到本人同号记录，过期或异步重载不重复办理',async()=>{
 const day=86400000,asOf='2027-01-18T02:07:10Z',validUntil='2027-12-21T02:07:10Z';
 const usage={asOf,validUntil,remainingMs:80*day,prepaidRemainingMs:20*day,status:'PAUSED',nextDueAt:null};
 let current={...order,orderId:id,phase:'PAUSED',activeSince:'2026-12-21T02:07:10Z',usage};
 const service={getMainCarOrder:async()=>current};
 const {page,visited,stamp}=screen('order',service);
 page.onLoad({id});await page.onShow();
 assert.equal(page.data.order.balance.remaining,'80 天');
 assert.equal(page.data.order.balance.prepaid,'20 天');
 assert.equal(page.data.order.balance.due,'');
 assert.equal(page.data.order.balance.until,'2027-12-21 10:07:10');
 page.accounts();assert.deepEqual(visited,['/pages/record/index?type=orders&id='+id]);
 let deliver;
 service.getMainCarOrder=()=>new Promise(ok=>{deliver=ok;});
 const active=page.reload();page.accounts();
 assert.equal(visited.length,1);
 current={...current,phase:'ACTIVE',usage:{...usage,status:'ACTIVE',remainingMs:60*day+1,prepaidRemainingMs:1,nextDueAt:asOf}};
 deliver(current);await active;
 assert.equal(page.data.order.balance.prepaid,'不足 1 分钟');
 assert.equal(page.data.order.balance.due,'2027-01-18 10:07:10');
 current={...current,usage:{...usage,remainingMs:0,prepaidRemainingMs:1}};
 service.getMainCarOrder=async()=>current;await page.reload();
 assert.equal(page.data.order.balance,null,'余额倒置不显示估算时长');
 current={...current,usage:{...usage,status:'EXHAUSTED',remainingMs:0,prepaidRemainingMs:0}};
 await page.reload();assert.match(page.data.order.balance.remaining,/^0 /);
 page.onHide();page.accounts();assert.equal(visited.length,1);
 service.getMainCarOrder=async()=>{throw Error('合成状态变化');};
 await page.onShow();page.accounts();assert.equal(visited.length,1);
 service.getMainCarOrder=async()=>current;await page.reload();
 stamp.customerId='other';page.accounts();
 assert.equal(visited.length,1);assert.equal(page.data.order,null);
 const xml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 for(const title of ['剩余用车时长','其中已付未用','预约收车','预约恢复','本次交付车辆','下单时车辆','{{order.accountLabel}}'])assert.ok(xml.includes(title),title);
});

test('同号场景入口只从已实际交付的本单进入，暂停和结清可以查历史，旧单与换号不能沿用',async()=>{
 let row={...order,id,orderId:id,number:id,phase:'ACTIVE',activeSince:'2026-12-20T02:07:10Z'};
 const {page:p,visited,stamp}=screen('order',{getMainCarOrder:async()=>row});
 p.onLoad({id});await p.onShow();p.openScenes();
 assert.deepEqual(visited,['/pages/scene-booking/index?from=maincar&orderId='+id]);
 for(const phase of ['PAUSED','SETTLING','COMPLETED']){
  row={...row,phase};await p.reload();p.openScenes();assert.equal(visited.at(-1),visited[0]);
 }
 assert.equal(visited.length,4);
 for(const overrides of [{phase:'PENDING_REVIEW'},{phase:'EXCEPTION'},{orderId:'wrong'},{id:'wrong'},{activeSince:null}]){
  row={...order,id,orderId:id,number:id,phase:'ACTIVE',activeSince:'2026-12-20T02:07:10Z',...overrides};
  await p.reload();p.openScenes();
 }
 row={...row,activeSince:'2026-12-20T02:07:10Z'};await p.reload();p.onHide();p.openScenes();
 await p.onShow();stamp.customerId='another';p.openScenes();assert.equal(visited.length,4);assert.equal(p.data.order,null);
 const xml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 assert.ok(xml.includes('bindtap="openScenes"')&&xml.includes('本单场景换用')&&xml.includes('本单换用记录'));
});

const closingOrder=(state='PARTIAL')=>({...order,id,orderId:id,phase:'SETTLING',activeSince:'2026-12-20T02:07:10Z',
 refundProgress:{orderId:id,kind:'VOLUNTARY_TERMINATION',state,depositAppliedFen:3944900,
  rent:{dueFen:2599933,refundedFen:2599933},deposit:{dueFen:3854900,refundedFen:0},remainingFen:3854900}});
test('同单结算 • 区分两笔退款和已冲抵保证金，不能用首期总额替代已退金额',async()=>{
 const current=closingOrder();
 const {page:p,visited,stamp}=screen('order',{getMainCarOrder:async()=>current});
 p.onLoad({id});await p.onShow();
 assert.deepEqual({...p.data.order.refund},{label:'部分已退',rentDue:'¥25,999.33',rentReturned:'¥25,999.33',
  depositDue:'¥38,549.00',depositReturned:'¥0.00',applied:'¥39,449.00',remaining:'¥38,549.00'});
 assert.equal(p.data.order.fee.total,'¥116,997.00');
 await p.pay();p.accounts();assert.deepEqual(visited,['/pages/record/index?type=orders&id='+id+'&section=settlement']);
 Object.assign(current.refundProgress,{state:'REFUNDED',deposit:{dueFen:3854900,refundedFen:3854900},remainingFen:0});
 await p.reload();assert.equal(p.data.order.refund.label,'退款已核实');assert.equal(p.data.order.terminal,false);
 current.phase='COMPLETED';await p.reload();assert.equal(p.data.order.terminal,true);
 stamp.customerId='other';p.accounts();assert.equal(p.data.order,null);
 const xml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 for(const label of ['本次结算','保证金冲抵','应退','已退','待退合计','!error'])assert.ok(xml.includes(label),label);
});
test('同单结算 • 无退款和凭证未核实分开，旧单、其他订单、金额不平不显示错误数字',async()=>{
 let current=closingOrder('NO_REFUND');
 const {page:p}=screen('order',{getMainCarOrder:async()=>current});
 Object.assign(current.refundProgress,{kind:'MATURITY',depositAppliedFen:7799800,remainingFen:0,
  rent:{dueFen:0,refundedFen:0},deposit:{dueFen:0,refundedFen:0}});
 p.onLoad({id});await p.onShow();assert.equal(p.data.order.refund?.label,'本次无退款');
 for(const patch of [{orderId:'another'},{rent:{dueFen:1,refundedFen:2}},{remainingFen:-1},{depositAppliedFen:null},
   {state:'REFUNDED'},{state:'UNKNOWN'},{remainingFen:0},{rent:{dueFen:2599933,refundedFen:1.5}}]){
  current=closingOrder();Object.assign(current.refundProgress,patch);
  current.next='退款已核实，等待结清核对';
  await p.reload();assert.ok(!p.data.order.refund);assert.equal(p.data.order.refundIssue,true);
  assert.doesNotMatch(p.data.order.next,/退款已核实/);
 }
 current=closingOrder();current.phase='COMPLETED';await p.reload();
 assert.ok(!p.data.order.refund);assert.equal(p.data.order.refundIssue,true);
 current.refundProgress=undefined;await p.reload();assert.ok(!p.data.order.refund&&!p.data.order.refundIssue);
 current=closingOrder();current.phase='ACTIVE';await p.reload();assert.ok(!p.data.order.refund);
});

test('同单结算 • 仍在暂停的本单收到结算单后直接核对，不用恢复或提前付款',async()=>{
 const current={...order,id,orderId:id,phase:'PAUSED',activeSince:'2026-12-20T02:07:10Z',
  settlementStep:'CUSTOMER',label:'待核对结算',next:'请核对本单结算明细及保证金处理方式'};
 const {page:p,visited}=screen('order',{getMainCarOrder:async()=>current});
 p.onLoad({id});await p.onShow();assert.equal(p.data.order.accountLabel,'查看本单结算明细');
 await p.pay();p.accounts();assert.deepEqual(visited,['/pages/record/index?type=orders&id='+id+'&section=settlement']);
 current.phase='SETTLING';current.settlementStep='PLATFORM';
 await p.reload();assert.equal(p.data.order.accountLabel,'查看本单结算明细');assert.ok(!p.data.order.refund);
 current.settlementStep=undefined;current.phase='PAUSED';
 await p.reload();assert.equal(p.data.order.accountLabel,'本单用车与账单');
 const xml=fs.readFileSync(path.join(__dirname,'../src/pages/direct/order/index.wxml'),'utf8');
 assert.equal(xml.match(/{{order.accountLabel}}/g)?.length,2);
});

test('信用核验独立勾选，订单保留授权状态，隐私管理可在原订单之外按单撤回',async()=>{
 const pagePath=name=>fs.readFileSync(path.join(__dirname,'../src/pages',name,'index.wxml'),'utf8');
 const content=pagePath('direct/confirm');
 assert.equal((content.match(/class="tick"/g)||[]).length,3);
 assert.match(content,/data-key="credit"/);assert.match(content,/未勾选/);
 assert.doesNotMatch(content,/暂不同意|creditChoice/);
 assert.doesNotMatch(pagePath('direct/order'),/>撤回授权<|changeCredit/);
 assert.match(pagePath('mine'),/隐私与授权管理/);
 const card={id,revision:2,creditDecision:'ACCEPT',credit:{documentId:credit.id,version:credit.version},acceptedAt:'2026-12-17T10:15:00Z',canAuthorize:false};
 let current={...card},writes=[],finish;
 const service={getContext:()=>({authenticated:true}),getCreditAuthorizations:async()=>({items:[current],total:1,page:1}),
  updateMainCarOrder:async(r,name,data)=>{writes.push([r.id,r.revision,name,data.credit]);current={...r,creditDecision:'WITHDRAW',revision:3,withdrawnAt:'2026-12-19T18:07:00Z'};}};
 const {page:p,stamp}=screen('privacy',service);
 p.onLoad();await p.onShow();
 assert.equal(p.data.items[0].id,id);assert.equal(writes.length,0);
 await p.change(tap('id','stale'));assert.equal(writes.length,0);
 await Promise.all([p.change(tap('id',id)),p.change(tap('id',id))]);
 assert.deepEqual(JSON.parse(JSON.stringify(writes)),[[id,2,'credit',{...card.credit,decision:'WITHDRAW'}]]);
 assert.equal(p.data.items[0].creditDecision,'WITHDRAW');
 await p.change(tap('id',id));assert.equal(writes.length,1);
 service.getCreditAuthorizations=()=>new Promise(resolve=>finish=resolve);
 const stale=p.reload();stamp.token='changed';finish({items:[card],total:1,page:1});await stale;
 assert.equal(p.data.items.length,0);
});
test('授权管理独立接口按会话读取并拒收异常记录',async()=>{
 const row={id,revision:1,model:'合成车型',creditDecision:'ACCEPT',credit:{documentId:credit.id,version:1},
  acceptedAt:'2026-12-16T00:00:00Z',canAuthorize:false,createdAt:'2026-12-16T00:00:00Z'};
 const source=setup(r=>ok(r,{page:1,total:1,items:[row]}));
 assert.equal((await source.api.getCreditAuthorizations()).items[0].id,id);
 assert.ok(source.requests[0].url.endsWith(root+'/credit-authorizations?page=1'));
 assert.equal(source.requests[0].method,'GET');
 const wrong=setup(r=>ok(r,{page:1,total:1,items:[{...row,creditDecision:'bad'}]}));
 await assert.rejects(wrong.api.getCreditAuthorizations());
});

test('确认订阅、授权管理共用高对比度正文，三项单独勾选，保险电子件随交车提供',()=>{
 const src=file=>fs.readFileSync(path.resolve(__dirname,'../src/pages/direct/',file),'utf8');
 const styles=src('layout.wxss').replace(/\s+/g,'');
 assert.match(styles,/\.folio\{[^}]*color:#f6f6f4/);
 assert.match(styles,/min-height:max\(44px,94rpx\)/);
 const body=src('confirm/index.wxml');
 assert.equal((body.match(/aria-role="checkbox"/g)||[]).length,3);
 assert.equal((body.match(/aria-checked=/g)||[]).length,3);
 assert.match(body,/电子交接单.*保单/);
 assert.match(body,/可选/);
 assert.ok(body.indexOf('首期费用')<body.indexOf('须知与授权'));
});
