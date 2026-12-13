const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const vm=require('node:vm');
const {createLuxuryPointsApi}=require('../src/services/points');

const expiresAt=Date.parse('2027-12-09T16:30:00Z');
const at=Date.parse('2026-12-09T16:30:00Z');
const account=(token)=>({token,customer:{id:'customer-'+token},expiresAt:'2099-01-01T00:00:00Z'});
const event=(id,revision,kind='GRANT')=>({id,revision,kind,at,points:1,amountFen:0,expiresAt,pendingReversal:false});
const raw=(extra={})=>({
  revision:3,availablePoints:1,pendingReversalPoints:0,netConsumptionFen:1_500_000,thresholdPoints:1,
  progressFen:500_000,nextPointRequiresFen:500_000,expiredUnpostedPoints:0,
  expiring:[{expiresAt,points:1}],events:[event('newest',3)],nextBeforeRevision:2,...extra,
});
function apiFixture(read,withSession=true){
  let current=withSession?account('a'):undefined;
  let cleared=0;
  const requests=[];
  const api=createLuxuryPointsApi({storageKey:'luxury',apiBase:'https://example.test'},
    req=>{requests.push(req);read(req);},
    {getStorageSync:()=>current,removeStorageSync:()=>{cleared++;current=undefined;}},
  );
  return {api,requests,switchAccount:token=>{current=account(token);},cleared:()=>cleared};
}

test('reads only the authenticated points endpoint and formats Beijing expiry and 10,000 yuan progress',async()=>{
  const f=apiFixture(req=>req.success({statusCode:200,data:raw({
    pendingReversalPoints:2,events:[
      {...event('debt',3,'REVERSE'),pendingReversal:true,feeKind:'MAINCAR_SCENE_UPGRADE'},
      {...event('deposit',3,'SETTLEMENT'),points:0,feeKind:'DEPOSIT'},
    ],
  })}));
  const view=await f.api.getLuxuryPoints();
  assert.equal(f.requests[0].method,'GET');
  assert.equal(f.requests[0].url,'https://example.test/api/customer/luxury/points');
  assert.deepEqual(f.requests[0].data,{limit:20});
  assert.equal(f.requests[0].header.Authorization,'Bearer a');
  assert.equal(view.summary.availablePoints,1);
  assert.equal(view.summary.pendingReversalPoints,2);
  assert.equal(view.summary.progressAmount,'¥5,000.00');
  assert.equal(view.summary.remainingAmount,'¥5,000.00');
  assert.equal(view.summary.progressPercent,50);
  assert.equal(view.summary.expiring[0].expiresText,'2027-12-10 00:30');
  assert.equal(view.events[0].label,'退款后待冲回');
  assert.equal(view.events[0].time,'2026-12-10 00:30');
  assert.equal(view.events[0].change,'1 分');
  assert.equal(view.events[0].feeLabel,'场景换用补差');
  assert.equal(view.events[1].feeLabel,'保证金');
});

test('fee history names designated and retention rents and separates transportation refunds',async()=>{
 const types=['BLIND_BOX_DESIGNATION','SWAP_SERVICE','BLIND_BOX_RETENTION_RENT','TRANSPORT','BLIND_BOX_ROTATION_OVERDUE'];
 const f=apiFixture(req=>req.success({statusCode:200,data:raw({events:types.map((feeKind,i)=>({
  ...event('line-'+i,3,i===3?'REFUND':'SETTLEMENT'),feeKind,points:0,amountFen:[299700,80000,99900,0,0][i],
 }))})}));
 const list=(await f.api.getLuxuryPoints()).events;
 assert.deepEqual(list.map(e=>e.feeLabel),['车型指定费','换用服务费','原车留用附加租金','运输费','轮换超期责任款']);
 assert.equal(list[0].change,'+¥2,997.00');
 assert.equal(list[3].label,'本笔退款未影响积分');
 assert.equal(list[4].label,'本笔结算未计入积分');
});
test('rejects bad cursors, mismatched query pagination, duplicates and inconsistent account totals',async()=>{
  for(const malformed of [
    raw({nextBeforeRevision:4}),raw({events:[event('duplicate',3),event('duplicate',3)]}),
    raw({availablePoints:2}),raw({nextPointRequiresFen:500_001}),
    raw({events:[event('out-of-order-older',2),event('out-of-order-newer',3)]}),
  ]){
    const f=apiFixture(req=>req.success({statusCode:200,data:malformed}));
    await assert.rejects(f.api.getLuxuryPoints(),error=>error.code==='POINTS_SOURCE_INVALID');
  }
  const f=apiFixture(req=>req.success({statusCode:200,data:raw()}));
  await assert.rejects(f.api.getLuxuryPoints(0),error=>error.code==='POINTS_SOURCE_INVALID');
  assert.equal(f.requests.length,0);
  await assert.rejects(f.api.getLuxuryPoints(3),error=>error.code==='POINTS_SOURCE_INVALID');
  assert.deepEqual(f.requests[0].data,{limit:20,beforeRevision:3});
});

test('signed-out requests never hit the endpoint and stale 401 cannot clear a different session',async()=>{
  const signedOut=apiFixture(()=>assert.fail('unauthenticated request'),false);
  await assert.rejects(signedOut.api.getLuxuryPoints(),error=>error.code==='AUTH_REQUIRED');
  const f=apiFixture(()=>{});
  const pending=f.api.getLuxuryPoints();
  f.switchAccount('b');
  f.requests[0].success({statusCode:401,data:{error:{code:'SESSION_EXPIRED'}}});
  await assert.rejects(pending,error=>error.code==='SESSION_CHANGED');
  assert.equal(f.cleared(),0);
});

function pointsPage(services){
  let definition;
  const file=path.join(__dirname,'../src/pages/points/index.js');
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    require:name=>name.includes('services')?services:{go(){}},
    Page(value){definition=value;},
  });
  return {...definition,data:{...definition.data},setData(update){Object.assign(this.data,update);}};
}
const deferred=()=>{
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
};
const view=(revision,ids,nextBeforeRevision)=>({
  revision,nextBeforeRevision,events:ids.map(id=>({id})),summary:{availablePoints:revision},
});

test('new account read wins and hiding the page removes its private view',async()=>{
  let owner='a';
  const a=deferred(),b=deferred();
  const page=pointsPage({luxuryPointsOwner:()=>owner,getLuxuryPoints:()=>owner==='a'?a.promise:b.promise});
  const first=page.onShow();
  owner='b';
  const second=page.onShow();
  b.resolve(view(8,['b'],null));
  await second;
  a.resolve(view(3,['a'],null));
  await first;
  assert.equal(page.data.points.summary.availablePoints,8);
  assert.deepEqual(page.data.points.events.map(event=>event.id),['b']);
  page.onHide();
  assert.equal(page.data.points,null);
});

test('load more appends one request and refuses to mix account revisions or duplicate history',async()=>{
  const after=deferred();
  let calls=0;
  const page=pointsPage({
    luxuryPointsOwner:()=> 'a',
    getLuxuryPoints:before=>{
      calls++;
      if(calls===1)return view(10,['first'],8);
      if(calls===2){assert.equal(before,8);return after.promise;}
      if(calls===3){assert.equal(before,6);return view(10,['first'],5);}
      assert.equal(before,6);return view(11,['newer-revision'],5);
    },
  });
  await page.onShow();
  const pending=page.loadMore();
  await page.loadMore();
  assert.equal(calls,2);
  after.resolve(view(10,['second'],6));
  await pending;
  assert.deepEqual(Array.from(page.data.points.events,event=>event.id),['first','second']);
  await page.loadMore();
  assert.equal(page.data.points.events.length,2);
  assert.ok(page.data.historyError);
  await page.loadMore();
  assert.equal(page.data.points,null);
  assert.match(page.data.error,/重新/);
});

test('first view handles signed-out, loading, failed read, retry, and stale refresh as separate states',async()=>{
  let owner=null,current=deferred(),calls=0;
  const page=pointsPage({
    luxuryPointsOwner:()=>owner,getLuxuryPoints:()=>{calls++;return current.promise;},
  });
  await page.onShow();
  assert.equal(page.data.authRequired,true);
  assert.equal(calls,0);
  owner='a';
  const loading=page.onShow();
  assert.equal(page.data.loading,true);
  current.reject(Error('网络连接中断'));
  await loading;
  assert.equal(page.data.points,null);
  assert.equal(page.data.error,'网络连接中断');
  current=deferred();
  const retry=page.reload();
  current.resolve(view(5,['current'],null));
  await retry;
  assert.equal(page.data.points.revision,5);
  current=deferred();
  const stale=page.reload();
  current.resolve(view(4,['older'],null));
  await stale;
  assert.equal(page.data.points,null);
  assert.match(page.data.error,/版本已变化/);
});

test('points are a native child page of mine with four existing tabs',()=>{
  const miniapp=path.join(__dirname,'../src');
  const app=JSON.parse(fs.readFileSync(path.join(miniapp,'app.json'),'utf8'));
  assert.deepEqual(app.tabBar.list.map(tab=>tab.pagePath),['pages/home/index','pages/catalog/index','pages/use/index','pages/mine/index']);
  assert.ok(app.pages.includes('pages/points/index'));
  const mine=fs.readFileSync(path.join(miniapp,'pages/mine/index.wxml'),'utf8');
  assert.match(mine,/bindtap="openPoints">我的积分/);
});
