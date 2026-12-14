const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createTransport } = require('../src/services/luxury');

const hash = 'a'.repeat(64);
const requestPath = '/api/customer/luxury/blind-box/requests';
const poolVersionId = 'performance-v2';
const requestInput = {
  poolVersionId, packageHash: hash, requestedStartDate: '2090-06-09', segmentMonths: 2,
  consents: [{ documentId: 'application-v3', version: 3 }],
};
const submitted = {
  id: 'bb-request1', revision: 0, status: 'SUBMITTED', packageKey: 'PERFORMANCE', packageName: '性能超跑',
  poolVersionId, packageHash: hash, requestedStartDate: requestInput.requestedStartDate, segmentMonths: 2,
  note: null, quote: null, quoteHash: null, applicationId: null, orderId: null,
  createdAt: '2090-01-01T00:00:00.000Z', updatedAt: '2090-01-01T00:00:00.000Z',
  actions: {cancel: true, confirm: false},
};

function apiFixture(replies) {
  const commands = [];
  const config = {appId: 'wxc7275031f0e23983', apiBase: 'https://example.test', storageKey: 'luxury'};
  const db = new Map();
  const setSession = (id, token = id) => db.set('luxury', {token, customer: {id}, expiresAt: '2099-12-01'});
  setSession('client1');
  const platform = {
    getStorageSync: key => db.get(key),
    setStorageSync: (key, value) => db.set(key, structuredClone(value)),
    removeStorageSync: key => db.delete(key),
    request(req) {
      commands.push({method:req.method, url:new URL(req.url).pathname, body:req.data, headers:req.header});
      const reply = replies.shift();
      assert.ok(reply, 'unexpected network request');
      if (reply === 'offline') return req.fail();
      if (typeof reply === 'function') return reply(req);
      req.success({statusCode: 200, data: reply});
    },
  };
  const transport = createTransport(config, platform);
  const { createBlindBoxRequestApi } = require('../src/services/blind-box-requests');
  const openApi = () => createBlindBoxRequestApi(config, transport.request, platform);
  return {api: openApi(), commands, openApi, setSession, logout: () => db.delete('luxury')};
}

test('anonymous customers make no private request', async () => {
  const f = apiFixture([]);
  f.logout();
  await assert.rejects(f.api.getBlindBoxRequests(), {code:'AUTH_REQUIRED'});
  await assert.rejects(f.api.submitBlindBoxRequest(requestInput), {code:'AUTH_REQUIRED'});
  assert.deepEqual(f.commands, []);
});

test('submission replays the original command after unknown outcome and only rereads after a receipt', async () => {
  const f = apiFixture(['offline', submitted, 'offline', {...submitted, revision: 1, status: 'IN_REVIEW'}]);
  await assert.rejects(f.api.submitBlindBoxRequest(requestInput), {code:'NETWORK'});
  const resumed = f.openApi();
  await assert.rejects(resumed.submitBlindBoxRequest({...requestInput, segmentMonths: 3}), {code:'NETWORK'});
  assert.equal(resumed.blindBoxPending().phase, 'readback');
  const row = await resumed.submitBlindBoxRequest();
  assert.equal(row.status, 'IN_REVIEW');
  assert.equal(resumed.blindBoxPending(), null);
  assert.deepEqual(f.commands.map(({method, url}) => [method, url]), [
    ['POST', requestPath], ['POST', requestPath],
    ['GET', requestPath + '/bb-request1'], ['GET', requestPath + '/bb-request1'],
  ]);
  const [first, second] = f.commands;
  assert.equal(typeof first.body.idempotencyKey, 'string');
  assert.deepEqual(first.body, {...requestInput, idempotencyKey:first.body.idempotencyKey});
  assert.deepEqual(first.body, second.body);
  assert.equal(first.headers.Authorization, 'Bearer client1');
  assert.equal(first.headers['X-Miniapp-Appid'], 'wxc7275031f0e23983');
});

test('the journal and any in-flight response remain isolated by customer session', async () => {
  let respond;
  const f = apiFixture([req => { respond = req.success; }]);
  const posting = f.api.submitBlindBoxRequest(requestInput);
  f.setSession('client2');
  assert.equal(f.api.blindBoxPending(), null);
  respond({statusCode:200, data:submitted});
  await assert.rejects(posting, {code:'SESSION_CHANGED'});
  assert.equal(f.api.blindBoxPending(), null);
  assert.equal(f.commands.length,1);
});

test('readback discards mismatched source and does not clear receipt on a malformed detail', async () => {
  const f = apiFixture([submitted, {...submitted, packageHash: 'e'.repeat(64)}, submitted]);
  await assert.rejects(f.api.submitBlindBoxRequest(requestInput), {code:'BLIND_BOX_RESPONSE_INVALID'});
  assert.equal(f.api.blindBoxPending().phase,'readback');
  assert.equal((await f.api.submitBlindBoxRequest()).id,'bb-request1');
  assert.equal(f.api.blindBoxPending(),null);
  assert.deepEqual(f.commands.map(row=>row.method),['POST','GET','GET']);
});

function pageFixture(name, services) {
  let page;
  const routes = [];
  const source = path.join(__dirname, '../src/pages', name, 'index.js');
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), {
    Page: value => { page = value; },
    require(id) {
      if (id.includes('/services/index')) return services;
      if (id.includes('/utils/page')) return {
        go: url => routes.push(url),
        toastError: error => { throw error; },
        confirm: async () => true,
        load: async (page, read) => {
          try { const value = await read(); page.setData({...value, loading:false, error:''}); return value; }
          catch (error) { page.setData({loading:false, error:error.message}); return null; }
        },
      };
      return require(path.resolve(path.dirname(source), id));
    },
  });
  page.setData = value => Object.assign(page.data, value);
  return {page, routes};
}

test('a package detail opens the application page only for the freshly verified capability', async () => {
  let entry = {id: poolVersionId, canApply: false};
  const {page, routes} = pageFixture('blind-box-package', {getBlindBoxPackage: async () => entry});
  page.onLoad({id:poolVersionId});
  await page.onShow();
  page.apply();
  assert.deepEqual(routes, []);
  entry = {...entry, canApply:true, packageHash:hash};
  await page.onShow();
  page.apply();
  assert.deepEqual(routes, ['/pages/blind-box-apply/index?id=performance-v2']);
});

const legal = {id:'application-v3', type:'luxury-application', confirmedAt:'2026-12-13T00:00:00Z', status:'PUBLISHED', version:3, title:'申请说明', content:'说明正文'};
const loginDocs = [{id:'terms-v5', type:'terms', status:'PUBLISHED', title:'用户协议', version:5, content:'用户协议'}, {id:'privacy-v6', type:'privacy', status:'PUBLISHED', title:'隐私政策', version:6, content:'隐私政策'}];
const loginContext = {authenticated:true, consents:[{documentId:'terms-v5', version:5},{documentId:'privacy-v6', version:6}]};

test('applying requires a current account, exact package, eligibility and fresh disclosure consent', async () => {
  const calls = [];
  let owner = null, applicationDoc = legal, context = loginContext;
  const services = {
    blindBoxRequestOwner: () => owner, blindBoxPending: () => null, clearBlindBoxRefresh: () => {},
    getLoginDocuments: async () => loginDocs, refreshContext: async () => context,
    getBlindBoxRequests: async () => ({items:[]}),
    getBlindBoxPackage: async id => ({id, packageHash:hash, canApply:true, minimumSegmentMonths:1, validityMonths:12}),
    getLegal: async type => { assert.equal(type,'luxury-application'); return applicationDoc; },
    submitBlindBoxRequest: async body => { calls.push(body); return submitted; },
  };
  const {page, routes} = pageFixture('blind-box-apply', services);
  page.onLoad({id:poolVersionId});
  await page.onShow();
  await page.submit();
  assert.equal(calls.length,0);
  owner = 'login-one';
  context = {authenticated:true, consents:[]};
  await page.onShow();
  assert.equal(page.data.consentsCurrent,false);
  context = loginContext;
  await page.onShow();
  page.chooseDate({detail:{value:requestInput.requestedStartDate}});
  page.chooseMonths({detail:{value:'1'}});
  page.accept({detail:{value:['read']}});
  applicationDoc = {...legal, version:4};
  await page.onShow();
  await page.submit();
  assert.equal(calls.length,0);
  page.accept({detail:{value:['read']}});
  await page.submit();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {...requestInput, consents:[{documentId:'application-v3',version:4}]});
  assert.deepEqual(routes, ['/pages/blind-box-progress/index?id=bb-request1']);
});

const sharingNotice = {id:'sharing', version:1, title:'出租方信息共享告知', content:'共享信息用途与范围', contentHash:'b'.repeat(64)};
const quote = {
  requestId:submitted.id, reservationId:'reservation', reservationRevision:0, poolVersionId, packageHash:hash,
  packageKey:submitted.packageKey, packageName:submitted.packageName, packageVersion:2, ruleVersionId:'rule-v2',
  monthlyFen:3_699_900, depositFen:7_399_800, minimumMonths:3, minimumRentFen:11_099_700,
  validityMonths:12, kilometersPerMonth:1500, excessMileageFen:1500, segmentMonths:2,
  segmentRentFen:7_399_800, totalFen:14_799_600,
  startsAt:'2090-06-09T02:00:00.000Z', endsAt:'2090-08-09T02:00:00.000Z', expiresAt:'2090-06-08T10:00:00.000Z',
  lessorName:'已核定出租人', platformName:'服务运营方', sharingNotice,
  documents:Object.fromEntries(['subscription','allocation','crossLessor','designated','return'].map(role =>
    [role,{id:role+'-doc',type:role,version:1,contentHash:'c'.repeat(64)}])),
};
const quoted = {...submitted, revision:4, status:'QUOTED', quote, quoteHash:'d'.repeat(64), applicationId:'credit-app',
  actions:{cancel:true, confirm:true, creditReview:true}};
const confirmed = {...quoted, revision:5, status:'CONFIRMED', orderId:'confirmed-order',
  actions:{cancel:false, confirm:false, creditReview:false}};

test('quote confirmation sends the exact version and sharing notice hash, then verifies the confirmed order', async () => {
  const f = apiFixture([confirmed, confirmed]);
  const confirmInput = {revision:4, quoteHash:quoted.quoteHash, ownerSharing:{accepted:true, noticeHash:sharingNotice.contentHash}};
  await assert.rejects(f.api.confirmBlindBoxRequest(quoted.id, {...confirmInput, ownerSharing:null}), {code:'VALIDATION'});
  const row = await f.api.confirmBlindBoxRequest(quoted.id, confirmInput);
  assert.equal(row.status, 'CONFIRMED');
  assert.equal(row.orderId, 'confirmed-order');
  assert.equal(row.quote.totalText,'¥147,996.00');
  assert.equal(row.quote.startsAtText,'2090-06-09 10:00');
  assert.deepEqual(f.commands.map(({method,url})=>[method,url]), [
    ['POST', requestPath+'/bb-request1/confirm'], ['GET', requestPath+'/bb-request1'],
  ]);
  assert.deepEqual(f.commands[0].body, {...confirmInput, idempotencyKey:f.commands[0].body.idempotencyKey});
});

test('a quote must belong to this request and a confirmed order must match its accepted receipt', async () => {
  const f = apiFixture([{...quoted,quote:{...quote,requestId:'foreign'}}, confirmed,
    {...confirmed,orderId:'another-order'}, confirmed]);
  await assert.rejects(f.api.getBlindBoxRequest(quoted.id), {code:'BLIND_BOX_RESPONSE_INVALID'});
  const input = {revision:4, quoteHash:quoted.quoteHash, ownerSharing:{accepted:true, noticeHash:sharingNotice.contentHash}};
  await assert.rejects(f.api.confirmBlindBoxRequest(quoted.id,input), {code:'BLIND_BOX_RESPONSE_INVALID'});
  assert.equal(f.api.blindBoxPending(quoted.id).phase,'readback');
  assert.equal((await f.api.confirmBlindBoxRequest(quoted.id)).orderId,'confirmed-order');
});

test('progress only offers quote confirmation with explicit consent for that exact notice version', async () => {
  const fromServer = {...quoted, quote:{sharingNotice, expired:false}, statusText:'待确认首段方案'};
  let current = fromServer;
  const calls = [];
  const {page, routes} = pageFixture('blind-box-progress', {
    blindBoxRequestOwner: () => 'client1', blindBoxPending: () => null, clearBlindBoxRefresh: () => {},
    getBlindBoxRequest: async () => current,
    getCreditReview: async id => ({applicationId:id, status:'VERIFIED'}),
    confirmBlindBoxRequest: async (id, body) => { calls.push([id, body]); return {...confirmed, quote:{sharingNotice}}; },
  });
  page.onLoad({id:quoted.id});
  await page.onShow();
  await page.confirmOffer();
  assert.deepEqual(calls, []);
  page.acceptOffer({detail:{value:['confirm']}});
  current = {...current, revision:5, quoteHash:'e'.repeat(64), quote:{sharingNotice:{...sharingNotice, contentHash:'f'.repeat(64)}, expired:false}};
  await page.onShow();
  await page.confirmOffer();
  assert.deepEqual(calls, []);
  page.acceptOffer({detail:{value:['confirm']}});
  await page.confirmOffer();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[quoted.id,{revision:5, quoteHash:'e'.repeat(64), ownerSharing:{accepted:true, noticeHash:'f'.repeat(64)}}]]);
  assert.deepEqual(routes, []);
});

test('electronic contract navigation requires a current confirmed request and its matching safe workspace', async () => {
  const view = {...confirmed, actions:{...confirmed.actions,electronicWorkspace:true}, quote:{sharingNotice}};
  const task = {id:'initial-task',orderId:view.orderId,kind:'SUBSCRIPTION',status:'SIGNING',revision:3,
    archiveVersionId:'archive-version',archive:{sourceKind:'BLIND_BOX_SUBSCRIPTION'},sourceSha256:'c'.repeat(64)};
  let allowed = false;
  let workspaceOrder = 'different-order';
  let detail = {...task,kind:'VEHICLE_SWAP'};
  const calls = [];
  const {page, routes} = pageFixture('blind-box-progress', {
    blindBoxRequestOwner: () => 'client1', blindBoxPending: () => null, clearBlindBoxRefresh: () => {},
    getBlindBoxRequest: async () => ({...view,actions:{...view.actions,electronicWorkspace:allowed}}),
    getElectronicWorkspace: async id => {
      calls.push(id);
      return {orderId:workspaceOrder,contractMode:'ELECTRONIC',
        readiness:[{kind:'SUBSCRIPTION',resourceId:workspaceOrder,businessHash:view.quoteHash}]};
    },
    getElectronicDocuments: async ({orderId}) => ({items:orderId === view.orderId ? [task] : [],total:1}),
    getElectronicDocument: async id => id === task.id ? detail : null,
    getRecord: () => assert.fail('must not resolve a generic order detail'),
  });
  page.onLoad({id:view.id});
  await page.onShow();
  await page.openElectronicWorkspace();
  assert.deepEqual(calls, []);
  allowed = true;
  await page.onShow();
  await page.openElectronicWorkspace();
  assert.deepEqual(routes, []);
  workspaceOrder = view.orderId;
  await page.openElectronicWorkspace();
  assert.deepEqual(routes, []);
  detail = task;
  await page.openElectronicWorkspace();
  assert.deepEqual(calls, [view.orderId, view.orderId, view.orderId]);
  assert.deepEqual(routes, ['/pages/electronic-contracts/index?orderId=confirmed-order&taskId=initial-task&blindBoxRequestId=bb-request1']);
});

test('the luxury signing page returns a blind-box document to the dedicated request without a generic order link', () => {
  const {patchElectronicContracts} = require('../scripts/order-pages.cjs');
  const shared = path.join(__dirname,'../../miniprogram/src/pages/electronic-contracts');
  const patched = patchElectronicContracts(fs.readFileSync(path.join(shared,'index.js'),'utf8'),
    fs.readFileSync(path.join(shared,'index.wxml'),'utf8'));
  const originalRoutes = [];
  let page;
  vm.runInNewContext(patched.script, {
    Page: value => { page = value; },
    require: id => id.endsWith('/utils/page') ? {go:route=>originalRoutes.push(route)} : {},
  });
  page.orderId = 'order-1';
  page.blindBoxRequestId = 'request-1';
  page.openOrder();
  page.blindBoxRequestId = '';
  page.data.task = {archive:{sourceKind:'BLIND_BOX_SUBSCRIPTION'}};
  page.openOrder();
  page.data.task = {archive:{sourceKind:'MAIN_CAR_SUBSCRIPTION'}};
  page.openOrder();
  assert.deepEqual(originalRoutes,[
    '/pages/blind-box-progress/index?id=request-1',
    '/pages/blind-box-progress/index',
    '/pages/record/index?type=orders&id=order-1',
  ]);
});

const flexVersion='BLIND_BOX_FLEX_30D_V1';
const selectedTier={subscriptionMonths:12,entitlementDays:360,validityMonths:15,daysPerMonth:30,
  minimumMonths:3,payment:'MONTHLY_ADVANCE',pauseNoticeHours:72,minimumPauseDays:7};
test('flex does not reuse the maincar notice and preserves selection across preview',async()=>{
 let doc={...legal,type:'luxury-draw-application'},body;
 const services={
  blindBoxRequestOwner:()=> 'current', blindBoxPending:()=> null,clearBlindBoxRefresh:()=>{},
  getLoginDocuments:async()=>loginDocs,refreshContext:async()=>loginContext,
  getBlindBoxRequests:async()=>({items:[]}),
  getBlindBoxPackage:async id=>({id,packageHash:hash,canApply:true,flex:true,ruleVersionId:flexVersion,tiers:[3,6,12]}),
  getLegal:async type=>{assert.equal(type,doc.type);return doc;},
  submitBlindBoxRequest:async input=>{body=input;return submitted;},
 };
 const {page}=pageFixture('blind-box-apply',services);
 page.onLoad({id:poolVersionId});await page.onShow();
 assert.equal(page.data.error,'');
 page.chooseTier({currentTarget:{dataset:{index:2}}});
 page.chooseDate({detail:{value:requestInput.requestedStartDate}});
 page.accept({detail:{value:['read']}});
 page.onHide();await page.onShow();
 assert.equal(page.data.monthIndex,2);
 assert.equal(page.data.subscriptionMonths,12);
 assert.equal(page.data.accepted,true);
 doc={...doc,version:4};await page.onShow();
 assert.equal(page.data.accepted,false);
 page.accept({detail:{value:['read']}});await page.submit();
 assert.equal(body.subscriptionMonths,12);assert.equal(body.ruleVersionId,flexVersion);
 assert.equal(body.segmentMonths,undefined);assert.equal(body.consents[0].version,4);
});
test('flex replay keeps signed tier and rejects conflicting quotes or duplicate month inputs',async()=>{
 const current={...submitted,segmentMonths:12,ruleVersionId:flexVersion};
 const {api,commands}=apiFixture([current,current]);
 const {segmentMonths,...input}=requestInput;
 const flex={...input,ruleVersionId:flexVersion,subscriptionMonths:12};
 await assert.rejects(async()=>api.submitBlindBoxRequest({...flex,segmentMonths}),/订阅周期/);
 assert.equal(commands.length,0);
 const saved=await api.submitBlindBoxRequest(flex);
 assert.equal(saved.flex,true);assert.equal(commands[0].body.segmentMonths,undefined);
 assert.equal(commands[0].body.subscriptionMonths,12);
 const documents={...quote.documents};
 for(const role of ['drawRules','settlement','handoverRules'])documents[role]={...documents.subscription,id:role,type:role};
 const terms={totalMonths:12};
 for(const k of ['customerAddress','handoverLocation','payee','refundPayer','collectionAgent','refundAgent','channel','platformContact','authorityReference'])terms[k]='已核定';
 const offered={...quote,ruleVersionId:flexVersion,segmentMonths:12,subscription:selectedTier,validityMonths:15,
  segmentRentFen:quote.monthlyFen,totalFen:quote.monthlyFen+quote.depositFen,documents,orderTerms:terms,endsAt:'2090-07-09T02:00:00.000Z'};
 const q={...quoted,ruleVersionId:flexVersion,segmentMonths:12,quote:offered};
 assert.equal((await apiFixture([q]).api.getBlindBoxRequest(q.id)).quote.validityMonths,15);
 assert.equal((await apiFixture([q]).api.getBlindBoxRequest(q.id)).statusText,'待确认订阅方案');
 const final={...q,status:'CONFIRMED',orderId:'order',actions:{cancel:false,confirm:false}};
 assert.equal((await apiFixture([final]).api.getBlindBoxRequest(q.id)).statusText,'已确认订阅方案');
 for(const change of [{validityMonths:12},{segmentRentFen:quote.monthlyFen*12},{ruleVersionId:'BLIND_BOX_R4'},
  {subscription:{...selectedTier,entitlementDays:350}},{orderTerms:{...terms,totalMonths:6}},{documents:quote.documents}]){
  await assert.rejects(apiFixture([{...q,quote:{...offered,...change}}]).api.getBlindBoxRequest(q.id));
 }
});
