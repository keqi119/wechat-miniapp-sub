const test=require('node:test'), assert=require('node:assert/strict');
const {bookingWindow,quoteCommand,sceneView}=require('../src/services/scenes');
const {settlementDecision}=require('../src/services/compensation');
const H='a'.repeat(64);
test('预约仅接受 3 至 14 个完整 24 小时，使用北京时间',()=>{
  assert.deepEqual(bookingWindow('2027-01-30','18:45',3),{startAt:'2027-01-30T10:45:00.000Z',endAt:'2027-02-02T10:45:00.000Z'});
  for(const d of [2,15,3.5,'3']) assert.throws(()=>bookingWindow('2027-01-30','18:45',d));
  assert.throws(()=>bookingWindow('2027-02-30','18:45',3));
});
test('确认只能使用当前服务端开放且未过期的报价',()=>{
 const q={id:'q',commercialHash:H,status:'PUBLISHED',expiresAt:'2035-12-10T01:00:00Z'};
 const s={availableActions:['CONFIRM'],revision:7,quote:q};
 assert.deepEqual(quoteCommand(s,'CONFIRM'),{revision:7,quoteId:'q',commercialHash:H});
 assert.throws(()=>quoteCommand({...s,availableActions:[]},'CONFIRM'));
 assert.throws(()=>quoteCommand({...s,quote:{...q,expiresAt:'2000-01-01'}},'CONFIRM'));
});
test('异议及追回须匹配本次预览及明确同意',()=>{
 const s={id:'s',revision:4,sourceHash:H,availableActions:['respond','recovery-preview'],calculation:{lines:[{key:'k'}]}};
 const p={settlementId:'s',revision:4,disputedLineKeys:['k'],sourceHash:H,recoveryHash:H,totalAmountFen:110};
 assert.throws(()=>settlementDecision(s,['k'],p,false));
 assert.throws(()=>settlementDecision(s,[],p,true));
 assert.equal(settlementDecision(s,['k'],p,true).acceptedRecoveryHash,H);
 assert.equal(settlementDecision(s,['k'],{...p,totalAmountFen:0},false).acceptedRecoveryHash,undefined);
});

const {createSceneApi}=require('../src/services/scenes');
const {caseView,financeView,recoveryView}=require('../src/services/compensation');
const startAt='2030-02-01T10:00:00.000Z',endAt='2030-02-04T10:00:00.000Z';
const s={id:'S',reason:'CUSTOMER_SCENE',customerId:'customer',orderId:'O',revision:0,sceneOfferVersionId:'V',address:'交接点',startAt,endAt,serviceEndAt:endAt,returnDisposition:'RESTORE_MAINCAR',effectiveReturnDisposition:'END_SUBSCRIPTION',status:'DRAFT',availableActions:['CANCEL'],blockers:[],fulfillmentCaseId:'C'};
const spec={kind:'create',path:'/customer/luxury/scenarios',body:{orderId:'O',revision:4,sceneOfferVersionId:'V',address:'交接点',startAt,endAt}};
function harness(){
 const store=new Map([['session',{token:'t',customer:{id:'customer'},expiresAt:'2099-01-01'}]]),requests=[],replies=[];
 const make=()=>createSceneApi({storageKey:'session',apiBase:'https://local.invalid'},o=>{requests.push(o);const r=replies.shift();if(!r)return o.fail();o.success(r);},
 {getStorageSync:k=>store.get(k),removeStorageSync:k=>store.delete(k),setStorageSync:(k,v)=>store.set(k,structuredClone(v))});
 return {make,api:make(),requests,replies,store};
}
const ok=data=>({statusCode:200,data});
test('未知写入跨重开按同一完整正文；回执后的操作只回读',async()=>{
 const h=harness();await assert.rejects(h.api.sceneCommand('booking',spec));
 h.replies.push(ok(s),null);
 await assert.rejects(h.make().sceneCommand('booking',{...spec,body:{...spec.body,orderId:'new-selection',revision:10,address:'不同地点'}}));
 assert.deepEqual(h.requests[0].data,h.requests[1].data);
 assert.equal(h.api.scenePending('booking').phase,'readback');
 h.replies.push(ok({...s,orderId:'other'}));await assert.rejects(h.make().sceneCommand('booking'));
 h.replies.push(ok(s));assert.equal((await h.make().sceneCommand('booking')).id,'S');
 assert.deepEqual(h.requests.map(r=>r.method),['POST','POST','GET','GET','GET']);
});
test('预约订单读取验证本人、版本和唯一订单号',async()=>{
 const h=harness(),row={id:'A',title:'GT',customerId:'customer',revision:8};
 h.replies.push(ok({items:[row,{...row,id:'B'}]}));const choices=await h.api.sceneOrders();
 assert.deepEqual(choices.map(r=>r.label),['GT · A','GT · B']);assert.match(h.requests[0].url,/customer\/luxury\/scene-orders$/);
 for(const items of [[{...row,customerId:'other'}],[{...row,revision:-1}],[row,row]]){
  h.replies.push(ok({items}));await assert.rejects(h.api.sceneOrders());
 }
});
test('换用目录绑定本人订单，并分开显示整次服务费、按天升级费和运输口径',async()=>{
 const h=harness(),pricing={serviceFeeFen:80000,dailyUpgradeFen:15000,insideTransportFen:0,outsideTransportPerKmFen:750};
 h.replies.push(ok({page:1,pageSize:20,total:1,items:[{id:'488',sceneOfferVersionId:'488',title:'Ferrari',monthlyFeeAmount:4099900,availableActions:['REQUEST_SCENE'],bookingPricing:pricing}]}));
 const [offer]=await h.api.sceneOrderOffers('order-with-scope');
 assert.match(h.requests[0].url,/customer\/luxury\/scene-orders\/order-with-scope\/offers$/);
 assert.equal(h.requests[0].header.Authorization,'Bearer t');
 assert.equal(offer.canRequest,true);
 const {bookingFees}=require('../src/services/scenes');
 assert.deepEqual(bookingFees(offer.bookingPricing,4),{service:'¥800.00',upgrade:'¥600.00',dailyUpgrade:'¥150.00',insideTransport:'¥0.00',outsideTransport:'¥7.50/公里'});
 assert.throws(()=>bookingFees({...pricing,dailyUpgradeFen:-1},4));
});
test('新版场景费用显示临租日价和主驾抵扣，并核对冻结差额',async()=>{
 const h=harness();
 const pricing={pricingRule:'SCENE_DAILY_RENT_V1',sceneDailyRentFen:300000,mainDailyCreditFen:100000,dailyUpgradeFen:200000,serviceFeeFen:80000,insideTransportFen:0,outsideTransportPerKmFen:750};
 h.replies.push(ok({page:1,pageSize:20,total:1,items:[{id:'B',sceneOfferVersionId:'B',title:'场景车型',monthlyFeeAmount:6000000,sceneDailyRentFen:300000,bookingPricing:pricing}]}));
 const [offer]=await h.api.sceneOrderOffers('order-with-scope');
 assert.equal(offer.sceneDailyRentText,'¥3,000.00');
 const {bookingFees}=require('../src/services/scenes');
 assert.deepEqual(bookingFees(offer.bookingPricing,3),{service:'¥800.00',upgrade:'¥6,000.00',dailyUpgrade:'¥2,000.00',insideTransport:'¥0.00',outsideTransport:'¥7.50/公里',sceneDailyRent:'¥3,000.00',mainDailyCredit:'¥1,000.00'});
 assert.throws(()=>bookingFees({...pricing,mainDailyCreditFen:100001},3));
 assert.throws(()=>bookingFees({...pricing,pricingRule:'unknown'},3));
});
test('场景目录区分平台关闭与无库存；历史订单不带出新日价',async()=>{
 const h=harness();
 const car={id:'A',sceneOfferVersionId:'A',title:'Urus',monthlyFeeAmount:4099900,sceneDailyRentFen:210000,
  inventory:{earliestBookableDate:'2030-02-18'},availableActions:['REQUEST_SCENE'],
  blockers:[{code:'SCENE_TRANSACTIONS_DISABLED',message:'场景预约尚未开放'}]};
 const response=row=>ok({page:1,pageSize:20,total:1,items:[row]});
 h.replies.push(response(car),response({...car,bookingPricing:{serviceFeeFen:80000,dailyUpgradeFen:15000}}));
 const [publicOffer]=await h.api.sceneOffers();
 assert.equal(publicOffer.canRequest,false);
 assert.match(publicOffer.availabilityHint,/平台暂未开放/);
 assert.equal(publicOffer.sceneDailyRentText,'¥2,100.00');
 const [old]=await h.api.sceneOrderOffers('signed-before-daily-rent');
 assert.equal(old.sceneDailyRentText,'');
});
test('public and order-scoped scene cards each use their own approved cover',async()=>{
 const h=harness();
 const row={id:'488',sceneOfferVersionId:'488',title:'Ferrari',monthlyFeeAmount:4099900,availableActions:['REQUEST_SCENE']};
 const catalogue=row=>ok({page:1,pageSize:20,total:1,items:[row]});
 h.replies.push(
  catalogue({...row,coverImageUrl:'/api/public/media/preview-488'}),
  catalogue({...row,coverImageUrl:'/api/public/media/order-488'}),
  ok({...row,coverImageUrl:'/api/public/media/detail-488'}),
  catalogue({...row,coverImageUrl:'/api/customer/files/private'}),
 );
 assert.equal((await h.api.sceneOffers())[0].coverImageUrl,'https://local.invalid/api/public/media/preview-488');
 assert.equal((await h.api.sceneOrderOffers('order'))[0].coverImageUrl,'https://local.invalid/api/public/media/order-488');
 assert.equal((await h.api.sceneOffer(row.id)).coverImageUrl,'https://local.invalid/api/public/media/detail-488');
 const [missing]=await h.api.sceneOrderOffers('order');
 assert.equal(missing.coverImageUrl,null);
 assert.equal(missing.canRequest,true);
});
test('409 后不可直接重试，切换账户丢弃旧命令',async()=>{
 const h=harness();h.replies.push({statusCode:409,data:{error:{code:'REVISION_CONFLICT'}}});
 await assert.rejects(h.api.sceneCommand('booking',spec));await assert.rejects(h.api.sceneCommand('booking',spec));
 assert.equal(h.requests.length,1);assert.equal(h.api.scenePending('booking').phase,'refresh');
 h.store.set('session',{token:'other',customer:{id:'two'},expiresAt:'2099-01-01'});
 assert.equal(h.api.scenePending('booking'),null);
});
test('有效终局优先，案例、结算、追回及收款资料验证所属和来源',()=>{
 assert.match(sceneView(s,'S','O','customer').arrangement,/到期直接/);
 assert.throws(()=>sceneView(s,'other','O','customer'));
 assert.throws(()=>caseView({id:'C',bookingId:'other',orderId:'O'},s));
 const r={id:'R',sourceHash:H,revision:3};
 const f={settlementId:'R',sourceHash:H,revision:3,payouts:[{id:'p',revision:0,amount:55,cancelledAmount:0,status:'RECORDED',maskedAccount:'****6789',availableActions:[],blockers:[]}],lines:[],refunds:[]};
 assert.equal(financeView(f,r,String,String).payouts[0].statusText,'转账记录待核验');
 assert.throws(()=>financeView({...f,sourceHash:'b'.repeat(64)},r,String,String));
 assert.throws(()=>financeView({...f,payouts:[{...f.payouts[0],maskedAccount:'123456789012'}]},r,String,String));
 assert.throws(()=>recoveryView({customerId:'other',sourceHash:H,recoveryHash:H,totalAmountFen:0,recoveryLines:[]},r,[],'customer',String));
});
test('银行卡明文只保留于本次会话内存，失败重放保持原请求',async()=>{
 const h=harness(),bank={kind:'payout-account',sceneId:'S',orderId:'O',settlementId:'R',sourceHash:H,path:'/customer/luxury/settlements/R/payout-account',body:{payoutId:'p',revision:2,accountNumber:'123456789012',accountName:'测试',accepted:true}};
 await assert.rejects(h.api.sceneCommand('case:S',bank));
 assert.equal(JSON.stringify(h.store.get('session:scenes')).includes(bank.body.accountNumber),false);
 await assert.rejects(h.api.sceneCommand('case:S'));
 assert.deepEqual(h.requests[0].data,h.requests[1].data);
 const again=h.make();assert.equal(again.scenePending('case:S').needsAccount,true);
 await assert.rejects(again.sceneCommand('case:S'));assert.equal(h.requests.length,2);
 const wrong={...bank.body,accountNumber:'222222222222'};
 await assert.rejects(again.sceneCommand('case:S',{body:wrong}));assert.equal(h.requests.length,2);
 const {accountFingerprint}=require('../src/utils/account-fingerprint'),payload=h.requests[0].data;
 const expected=require('node:crypto').createHash('sha256').update(encodeURIComponent(JSON.stringify([payload.idempotencyKey,payload.accountName,payload.accountNumber]))).digest('hex');
 assert.equal(accountFingerprint(payload),expected);
 await assert.rejects(again.sceneCommand('case:S',{body:bank.body}));assert.deepEqual(h.requests[0].data,h.requests[2].data);
});

test('回读必须找到本次临代、本人推迟或退出的对应事实',async()=>{
 const cases=[
 ['temporary-response',{offerId:'offer',offerHash:H,decision:'ACCEPT'},{kind:'TEMPORARY_ACCEPTED',offerId:'offer'}],
 ['defer-handover',{notice:{id:'notice',hash:H},startAt,endAt},{kind:'CUSTOMER_DEFERRED',noticeId:'notice',startAt:Date.parse(startAt),endAt:Date.parse(endAt)}],
 ['exit-request',{settlementId:'R',sourceHash:H},{kind:'EXIT_REQUESTED',settlementId:'R'}]];
 for(const [kind,input,fact] of cases){
  const h=harness(),cmd={kind,orderId:'O',sceneId:'S',path:'/customer/luxury/fulfillment-cases/C/'+kind,body:{revision:4,...input}};
  const dto={id:'C',bookingId:'S',orderId:'O',revision:5,settlements:[],facts:[{...fact,id:'f',sourceHash:H,revision:5,availableActions:[]}]};
  h.replies.push(ok({id:'C',revision:5,fact:{id:'f',kind:fact.kind,sourceHash:H}}),ok(s),ok({...dto,bookingId:'another'}));
  await assert.rejects(h.api.sceneCommand('case:S',cmd));
  h.replies.push(ok(s),ok(dto));assert.equal((await h.api.sceneCommand('case:S')).id,'S');
  assert.equal(h.requests.filter(o=>o.method==='POST').length,1);
 }
});
test('整次报价与已签补充确认均按对应来源回读',async()=>{
 const quote=confirmedQuote();
 const row={...s,revision:6,quote,acceptedQuote:quote,confirmedOutboundQuoteHash:H,confirmedOutboundQuoteId:'Q'};
 const h=harness(),body={revision:5,quoteId:'Q',commercialHash:H};
 h.replies.push(ok(row),ok(row));const out=await h.api.sceneCommand('scene:S',{kind:'confirm',sceneId:'S',orderId:'O',path:'/customer/luxury/scenarios/S/confirm',body});
 assert.match(out.quote.fees.at(-1).value,/1,400.00/);
 const a={id:'A',bookingId:'S',revision:7,quoteId:'AQ',commercialHash:H,status:'AWAITING_SIGNATURE',quoteStatus:'CONFIRMED',availableActions:[],template:{version:1,body:'补充协议'},previousReturnAt:endAt};
 h.replies.push(ok(a),ok({...row,revision:7}),ok({items:[a]}));
 await h.api.sceneCommand('scene:S',{kind:'amendment',sceneId:'S',orderId:'O',path:'/customer/luxury/scenarios/S/amendments/A/confirm',body:{revision:6,quoteId:'AQ',commercialHash:H}});
 assert.equal(h.requests.at(-1).url.endsWith('/scenarios/S/amendments'),true);
});

function confirmedQuote(){ return {id:'Q',status:'CONFIRMED',commercialHash:H,document:{version:1,body:'条款'},vehicles:[{role:'OUTBOUND',vehicleId:'V',modelYear:2025,vin:'SYNTHETICVIN'}],returnDisposition:'END_SUBSCRIPTION',price:{returnDisposition:'END_SUBSCRIPTION',serviceFeeFen:80000,dailyUpgradeFen:20000,upgradeFen:60000,transportFen:0,totalFen:140000},region:'INSIDE_OUTER_RING',distanceMeters:0,startAt,endAt,expiresAt:startAt};}

const proof={factId:'F',factHash:H,terminationId:'T',effectiveAt:Date.parse(startAt)+86400000};
const terminated={...s,effectiveReturnDisposition:'TERMINATED',effectiveReturnAt:new Date(proof.effectiveAt).toISOString(),terminationProof:proof,availableActions:[]};
const pageOf=(...items)=>ok({page:1,pageSize:20,total:items.length,items});
test('目录、用车、详情及履约案例核对终止凭证与生效事实',async()=>{
 const h=harness(),expected='2030-02-02 18:00';
 h.replies.push(pageOf(terminated,{...s,id:'second'}),pageOf(terminated),ok(terminated));
 assert.equal((await h.api.scenes())[0].endText,expected);
 assert.equal((await h.api.scenes('O'))[0].serviceEndText,expected);
 const scene=await h.api.scene('S','O');assert.match(scene.statusText,/终止/);
 const fact={kind:'TERMINATION_EXIT',revision:2,id:'F',sourceHash:H,effectiveAt:proof.effectiveAt,terminationId:'T',availableActions:[]};
 const c={id:'C',bookingId:'S',orderId:'O',revision:2,facts:[{id:'EX',sourceHash:'b'.repeat(64),kind:'EXIT_REQUESTED',revision:1,availableActions:[]},fact],settlements:[]};
 h.replies.push(ok(c));assert.match((await h.api.sceneCase(scene)).facts[1].label,/终止/);
 for(const bad of [{sourceHash:'c'.repeat(64)},{id:'other'},{effectiveAt:0},{terminationId:'wrong'}]){
  h.replies.push(ok({...c,facts:[{...fact,...bad}]}));await assert.rejects(h.api.sceneCase(scene));
 }
 for(const bad of [{terminationProof:null},{effectiveReturnAt:endAt},{terminationProof:{...proof,factHash:'bad'}}]){
  h.replies.push(ok({...terminated,...bad}));await assert.rejects(h.api.scene('S','O'));
 }
});
test('每个客户的列表、详情、创建回执及成功后的回读均核对当前客户',async()=>{
 for(const owner of [undefined,'foreign']){
  const h=harness(),other={...s,customerId:owner};
  h.replies.push(pageOf(s,other),ok(other));
  await assert.rejects(h.api.scenes());await assert.rejects(h.api.scene('S','O'));
  h.replies.push(ok(other),ok(s));await assert.rejects(h.api.sceneCommand('booking',spec));
  const fresh=harness();fresh.replies.push(ok(s),ok(other));await assert.rejects(fresh.api.sceneCommand('booking',spec));
  assert.equal(fresh.api.scenePending('booking').phase,'readback');
  fresh.replies.push(ok(s));assert.equal((await fresh.api.sceneCommand('booking')).customerId,'customer');
  fresh.store.set('session',{token:'next',customer:{id:'other-customer'},expiresAt:'2099-01-01'});
  fresh.replies.push(pageOf(s));await assert.rejects(fresh.api.scenes());
  fresh.replies.push(pageOf({...s,customerId:'other-customer'}));assert.equal((await fresh.api.scenes())[0].customerId,'other-customer');
 }
});
test('R4 场景报价按各版独立展示保险及说明，确认不暗示签收，缺项不能确认',()=>{
 const insurance={insuranceDetails:'保险',insuranceReference:'保单编号',explanationReference:'说明编号',internalNote:'内部备注'};
 const acceptedQuote={...confirmedQuote(),r4Disclosure:insurance};
 const q={...acceptedQuote,id:'Q2',commercialHash:'d'.repeat(64),status:'PUBLISHED',expiresAt:'2099-12-10T00:00:00Z',r4Disclosure:{...insurance,insuranceDetails:'改期保险'}};
 const row={...s,documentRelease:'R4',acceptedQuote,quote:q,availableActions:['CONFIRM']};
 const view=quote=>sceneView({...row,quote},'S','O','customer');
 const monthly=quote=>sceneView({...row,documentRelease:'R7',quote},'S','O','customer');
 assert.ok(monthly(q).canConfirm);
 assert.equal(monthly({...q,r4Disclosure:undefined}).canConfirm,false);
 const result=view(q);
 assert.deepEqual(result.quoteCards.map(c=>c.disclosure.rows.map(r=>r.value)),[['保险','保单编号','说明编号'],['改期保险','保单编号','说明编号']]);
 assert.equal(result.quote.durationText,'3 天（72 小时）');
 assert.equal(result.quote.totalText,'¥1,400.00');
 assert.equal(result.quote.fees.find(f=>f.label==='整次合计').value,result.quote.totalText);
 assert.equal(view({...q,endAt:'2030-02-04T10:30:00.000Z'}).quote.durationText,'72 小时 30 分钟');
 assert.doesNotMatch(JSON.stringify(result),/内部备注/);
 assert.deepEqual(quoteCommand(result,'CONFIRM'),{revision:s.revision,quoteId:q.id,commercialHash:q.commercialHash});
 for(const data of [undefined,{...insurance,insuranceDetails:' '}]) {
   const incomplete=view({...q,r4Disclosure:data});
   assert.equal(incomplete.canConfirm,false);
   assert.throws(()=>quoteCommand(incomplete,'CONFIRM'),/披露/);
 }
});
test('双报价分开呈现完整现行和待确认条款，只有当前未过期的新版本能确认',()=>{
 const acceptedQuote=confirmedQuote(),q={...acceptedQuote,id:'Q2',commercialHash:'d'.repeat(64),status:'PUBLISHED',document:{version:2,body:'改期条款'},expiresAt:'2099-12-10T00:00:00Z',price:{...acceptedQuote.price,totalFen:98000}};
 const row={...s,acceptedQuote,quote:q,availableActions:['CONFIRM']};
 const view=r=>sceneView(r,'S','O','customer');
 const result=view(row);assert.deepEqual(result.quoteCards.map(x=>x.id),['Q','Q2']);
 assert.deepEqual(result.quoteCards.map(x=>x.confirmable),[false,true]);assert.equal(result.quoteCards[1].document.body,'改期条款');
 assert.equal(quoteCommand(result,'CONFIRM').quoteId,'Q2');
 assert.deepEqual(view({...row,quote:{...q,expiresAt:'2000-01-01'}}).quoteCards.map(x=>x.confirmable),[false,false]);
 assert.equal(view({...row,quote:acceptedQuote}).quoteCards.length,1);
});
test('混合冲正按后端原额分开展示释放抵扣、撤销现金及反向调整',()=>{
 const r={id:'R',sourceHash:H,revision:5};
 const line={id:'L',direction:-1,kind:'TEMPORARY_COMPENSATION',amount:222,credits:[],adjustments:[{id:'a',billId:'bill',amount:115,direction:-1}],releasedCredits:[{id:'release',creditId:'credit',amount:64}],cancelledPayouts:[{payoutId:'pay',amount:43}]};
 const v=financeView({settlementId:'R',sourceHash:H,revision:5,lines:[line],payouts:[],refunds:[]},r,String,String).lines[0];
 assert.equal(v.releasedCredits[0].amountText,'64');assert.equal(v.cancelledPayouts[0].amountText,'43');assert.match(v.adjustments[0].directionText,/恢复/);
});
test('返程同摘要不同报价行保持 readback，仅重查原报价 ID',async()=>{
 const h=harness(),body={revision:2,quoteId:'Q',commercialHash:H};
 const ret={id:'Q',quoteId:'Q',commercialHash:H,vehicleIdentification:'合成实车',vehicle:{vin:'SYNTHETIC'},agreementMode:'INHERITED_OUTBOUND',status:'CONFIRMED'};
 const row={...s,revision:3,returnQuote:ret,effectiveReturnDisposition:'RESTORE_MAINCAR'};
 h.replies.push(ok(row),ok({...row,returnQuote:{...ret,id:'Q2',quoteId:'Q2'}}));
 await assert.rejects(h.api.sceneCommand('scene:S',{kind:'confirm-return',sceneId:'S',orderId:'O',path:'/customer/luxury/scenarios/S/confirm-return',body}));
 assert.equal(h.api.scenePending('scene:S').phase,'readback');h.replies.push(ok(row));await h.api.sceneCommand('scene:S');
 assert.deepEqual(h.requests.map(v=>v.method),['POST','GET','GET']);
});

test('请求发出后切换账户也不能把返回记录交给新会话',async()=>{
 const store=new Map([['session',{token:'first',customer:{id:'old'},expiresAt:'2099-01-01'}]]);
 let resolve;
 const api=createSceneApi({storageKey:'session',apiBase:'https://local.invalid'},o=>{resolve=o.success;},
  {getStorageSync:k=>store.get(k),setStorageSync:(k,v)=>store.set(k,v),removeStorageSync:k=>store.delete(k)});
 const inflight=api.scene('S','O');
 store.set('session',{token:'new',customer:{id:'new'},expiresAt:'2099-01-01'});
 resolve(ok({...s,customerId:'new'}));
 await assert.rejects(inflight,{code:'SESSION_CHANGED'});
});

test('异常成功回执重开后从本人订单查找唯一原预约，忽略外单 ID 与版本',async()=>{
 for(const customerId of [undefined,'foreign']){
  const h=harness();
  h.replies.push(ok({...s,id:'foreign-scene',revision:100,customerId}));
  await assert.rejects(h.api.sceneCommand('booking',spec));
  assert.ok(!JSON.stringify(h.store.get('session:scenes')).includes('foreign-scene'));
  h.replies.push(pageOf({...s,id:'not-it',address:'其他地址'},s),ok(s));
  const recovered=await h.make().sceneCommand('booking');
  assert.equal(recovered.id,s.id);assert.equal(h.api.scenePending('booking'),null);
  assert.deepEqual(h.requests.map(o=>o.method),['POST','GET','GET']);
  assert.equal(h.requests[1].data.orderId,s.orderId);
  assert.ok(h.requests.every(o=>!o.url.includes('foreign-scene')));
 }
});
test('候选为空、重复、已关闭或来源不符时保留人工核实入口，后续仍可只读查询',async()=>{
 const h=harness();h.replies.push(ok({id:'foreign-scene'}));await assert.rejects(h.api.sceneCommand('booking',spec));
 for(const rows of [[],[s,{...s,id:'S2'}],[{...s,closedAt:endAt}],[{...s,reason:'PROVIDER_REPLACEMENT'}],[{...s,sceneOfferVersionId:'changed'}]]){
  h.replies.push(pageOf(...rows));await assert.rejects(h.make().sceneCommand('booking'),/人工核实/);
  assert.equal(h.api.scenePending('booking').manualReview,true);
 }
 h.replies.push(pageOf({...s,orderId:'foreign-order'}));await assert.rejects(h.make().sceneCommand('booking'));
 h.replies.push(pageOf(s),ok({...s,address:'已变更'}));await assert.rejects(h.make().sceneCommand('booking'));
 h.replies.push(pageOf(s),ok(s));assert.equal((await h.make().sceneCommand('booking')).id,'S');
 assert.equal(h.requests.filter(r=>r.method==='POST').length,1);
});
test('已有场景的异常成功回执只按原场景、版本和操作结果核实',async()=>{
 const h=harness(),bad={...s,id:'foreign',customerId:'other',revision:99};
 const cmd={kind:'cancel',sceneId:'S',orderId:'O',path:'/customer/luxury/scenarios/S/cancel',body:{revision:2}};
 h.replies.push(ok(bad));await assert.rejects(h.api.sceneCommand('scene:S',cmd));
 h.replies.push(ok({...s,revision:3,closedAt:endAt,status:'APPLIED'}));await assert.rejects(h.api.sceneCommand('scene:S'),/人工核实/);
 h.replies.push(ok({...s,revision:3,closedAt:endAt,status:'CANCELLED'}));
 assert.equal((await h.api.sceneCommand('scene:S')).status,'CANCELLED');
 assert.deepEqual(h.requests.map(o=>o.method),['POST','GET','GET']);assert.ok(h.requests.every(o=>!o.url.includes('foreign')));
});

test('出返程异常回执按本人的原场景核对准确报价行、摘要和增长版本',async()=>{
 const q=confirmedQuote(),r={...s,revision:5,acceptedQuote:q,quote:q,
  returnQuote:{id:'Q',quoteId:'Q',commercialHash:H,status:'CONFIRMED',vehicleIdentification:'合成',vehicle:{vin:'synthetic'},agreementMode:'INHERITED_OUTBOUND'}};
 for(const kind of ['confirm','confirm-return']){
  const h=harness(),cmd={kind,sceneId:'S',orderId:'O',path:'/customer/luxury/scenarios/S/'+kind,body:{revision:4,quoteId:'Q',commercialHash:H}};
  h.replies.push(ok({...r,id:'other-scene',customerId:'foreign',revision:100}));await assert.rejects(h.api.sceneCommand('scene:S',cmd));
  h.replies.push(ok({...r,revision:4}));await assert.rejects(h.make().sceneCommand('scene:S'));
  const wrong=kind==='confirm'?{...r,acceptedQuote:{...q,id:'other-quote'}}:{...r,returnQuote:{...r.returnQuote,id:'other-quote',quoteId:'other-quote'}};
  h.replies.push(ok(wrong));await assert.rejects(h.make().sceneCommand('scene:S'));
  h.replies.push(ok(r));assert.equal((await h.make().sceneCommand('scene:S')).id,'S');
  assert.deepEqual(h.requests.map(o=>o.method),['POST','GET','GET','GET']);assert.ok(h.requests.every(o=>!o.url.includes('other-scene')));
 }
});

test('新段结束保留年度资格且不沿用整单退押说明',()=>{
 const value={...s,mainCarSchema:'LUXURY_MAINCAR_SEGMENTED_V1',serviceScope:'SEGMENT',luxurySegmentId:'segment',returnDisposition:'END_SEGMENT',effectiveReturnDisposition:'END_SEGMENT'};
 const v=sceneView(value,'S','O','customer');assert.match(v.arrangement,/年度资格保留/);assert.equal(v.segmented,true);assert.equal(v.canReturn,false);
 assert.throws(()=>sceneView({...value,serviceScope:undefined,luxurySegmentId:undefined},'S','O','customer'));
 assert.match(sceneView(s,'S','O','customer').arrangement,/保证金/);
});
