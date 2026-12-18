const test = require('node:test');
const assert = require('node:assert/strict');
const { offerView, requestView, createMainCarApi } = require('../src/services/maincar');
const ready = {ready:true,blockers:[]};
const rule = {documentId:'doc',version:1,contentHash:'f'.repeat(64)};
const snapshot = {
  schema:'LUXURY_MAINCAR_V1', offerId:'offer', offerVersionId:'v1', version:1, title:'主驾', description:'已核定车型',
  category:'BUSINESS',models:[{id:'m',brand:'品牌',name:'轿车',modelYear:2025}],modelDefinitionIds:['m'],
  yearMin:2024,yearMax:2026,conditionStandard:'车况已核验',specialRestrictions:'限约定地区',months:3,
  monthlyFeeAmount:2156700,depositAmount:6000000,depositKind:'FIXED',excessMileagePriceAmount:250,
  mileagePolicy:{policyVersion:'LUXURY_MAINCAR_QUARTER_V1',quarterMonths:3,quarterAllowanceKm:4500,document:rule},
  scenePolicy:{policyVersion:'LUXURY_SCENE_V1',document:rule},snapshotHash:'a'.repeat(64)
};
const offer = {...snapshot,id:'v1',status:'PUBLISHED',revision:1,canApply:true,applicationReadiness:ready,orderReadiness:ready};
const row = {id:'r',status:'SUBMITTED',revision:0,offerSnapshot:snapshot,requestedStartDate:'2027-01-01',canCancel:true,application:null,applicationId:null,orderReadiness:ready};
const body = {offerVersionId:'v1',requestedStartDate:row.requestedStartDate,consents:[{documentId:'d',version:1}],monthlyFeeAmount:0};
function fixture() {
  const config = {storageKey:'s',apiBase:'https://local.invalid'};
  const db = new Map([['s',{token:'one',customer:{id:'c'},expiresAt:'2099-01-01'}]]);
  const platform = {getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k)};
  const calls=[], replies=[];
  const make = () => createMainCarApi(config, o=>{calls.push(o);const reply=replies.shift();if(reply) o.success(reply);else o.fail();}, platform);
  return {db,api:make(),make,calls,replies};
}
const ok=data=>({statusCode:200,data});
test('public date lookup binds offer, immutable snapshot and calendar day, no auth or submission',async()=>{
 const {api,replies,calls}=fixture(),offerSnapshotHash='a'.repeat(64),requestedStartDate='2027-01-02';
 const answer={offerVersionId:'v1',offerSnapshotHash,requestedStartDate,available:false};
 const check=()=>api.checkMainCarFirstUse('v1',requestedStartDate,offerSnapshotHash);
 replies.push(ok(answer));assert.equal(await check(),false);
 assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].url,'https://local.invalid/api/public/luxury/maincar-offers/v1/first-use-availability');
 assert.deepEqual(calls[0].data,{requestedStartDate,offerSnapshotHash});
 assert.equal(calls[0].header.Authorization,undefined);
 for(const mismatch of [{requestedStartDate:'2027-01-03'},{offerSnapshotHash:'b'.repeat(64)},{offerVersionId:'v2'},{available:1}]){
  replies.push(ok({...answer,...mismatch}));await assert.rejects(check,{code:'RESPONSE'});
 }
 await assert.rejects(()=>api.checkMainCarFirstUse('v1','2027-02-29',offerSnapshotHash));
 assert.equal(calls.length,5);assert.equal(api.mainCarPending('submit'),null);
});

test('首车待确认不阻断申请；真实申请限制单独展示',()=>{
  const orderReadiness={ready:false,blockers:[{code:'MAINCAR_TRANSACTION_NOT_READY',message:'请先选定首车并审核逐单交易来源'}]};
  const view=offerView({...offer,orderReadiness});
  assert.equal(view.canApply,true);
  assert.match(view.orderReadiness.blockers[0].message,/提交申请后/);
  assert.equal(orderReadiness.blockers[0].message,'请先选定首车并审核逐单交易来源');
  const blocked=offerView({...offer,canApply:false,orderReadiness,applicationReadiness:{ready:false,blockers:[{code:'MAINCAR_OFFER_UNAVAILABLE',message:'不可申请'}]}});
  assert.equal(blocked.canApply,false);
  assert.match(blocked.applicationReadiness.blockers[0].message,/车源/);
  assert.equal(blocked.sceneDailyRentText,'');
});
test('published prices and promised models require complete frozen sources',()=>{
  assert.equal(offerView(offer).monthlyFeeText,'¥21,567.00');
  for(const patch of [{monthlyFeeAmount:null},{models:[]},{modelDefinitionIds:['other']},{scenePolicy:{}},{status:'DRAFT'},{orderReadiness:{ready:false,blockers:[]}}]) assert.throws(()=>offerView({...offer,...patch}));
});
test('main-car list and detail resolve only the approved public cover route',async()=>{
  const {api,replies}=fixture(), cover='/api/public/media/model-photo_1';
  const listing=(...items)=>ok({items,page:1,pageSize:20,total:items.length});
  replies.push(listing({...offer,coverImageUrl:cover}),ok({...offer,coverImageUrl:cover}));
  assert.equal((await api.getMainCarOffers()).items[0].coverImageUrl,'https://local.invalid'+cover);
  assert.equal((await api.getMainCarOffer(offer.id)).coverImageUrl,'https://local.invalid'+cover);
  for(const value of [undefined,null,'//other.example/image.png','https://other.example/api/public/media/pic','/api/customer/files/private','/api/public/media/../private','/api/public/media/pic?value=1',cover+'\n']){
    replies.push(ok({...offer,coverImageUrl:value}));
    const detail=await api.getMainCarOffer(offer.id);
    assert.equal(detail.coverImageUrl,null);
    assert.equal(detail.canApply,true);
    assert.equal(detail.monthlyFeeText,'¥21,567.00');
  }
});
test('main-car detail binds public thumbnails by the exact allowed model and preserves the configured order',async()=>{
  const {api,replies,calls}=fixture();
  const modelA={id:'target-a',brand:'法拉利',name:'Portofino',modelYear:2020};
  const modelB={id:'target-b',brand:'阿斯顿·马丁',name:'Vantage',modelYear:2021};
  const modelC={id:'target-c',brand:'保时捷',name:'911',modelYear:null};
  const allowed={...offer,sceneModelDefinitionIds:[modelB.id,modelA.id,modelC.id],sceneModels:[modelB,modelA,modelC]};
  const media={'target-a':'/api/public/media/portofino','target-b':'/api/customer/files/private','unlisted':'/api/public/media/unlisted'};
  replies.push(ok({...allowed,sceneModelCoverImages:media}));
  const detail=await api.getMainCarOffer(offer.id);
  assert.deepEqual(detail.sceneModelCards,[
    {id:'target-b',label:'阿斯顿·马丁 Vantage',yearText:'2021 款',coverImageUrl:null},
    {id:'target-a',label:'法拉利 Portofino',yearText:'2020 款',coverImageUrl:'https://local.invalid/api/public/media/portofino'},
    {id:'target-c',label:'保时捷 911',yearText:'',coverImageUrl:null},
  ]);
  assert.equal(calls.length,1);
  for(const covers of [undefined,null,[],Object.create({'target-a':'/api/public/media/inherited'})]){
    replies.push(ok({...allowed,sceneModelCoverImages:covers}));
    assert.deepEqual((await api.getMainCarOffer(offer.id)).sceneModelCards.map(card=>card.coverImageUrl),[null,null,null]);
  }
  replies.push(ok({...offer,sceneModelCoverImages:media}),ok({...offer,sceneModelDefinitionIds:[],sceneModels:[],sceneModelCoverImages:media}));
  const legacy=await api.getMainCarOffer(offer.id),mainCarOnly=await api.getMainCarOffer(offer.id);
  assert.deepEqual(legacy.sceneModelCards,[]);
  assert.equal(legacy.sceneScopeText,'');
  assert.deepEqual(mainCarOnly.sceneModelCards,[]);
  assert.equal(mainCarOnly.sceneScopeText,'仅主驾');
});
test('paired application determines actual progress, including released assignment',()=>{
  const application={id:'a',revision:2,status:'REJECTED',statusText:'申请已拒绝',vehicle:{id:'v',title:'历史首车'},order:null,finalPlan:null};
  const pair={...row,status:'FIRST_VEHICLE_CONFIRMED',canCancel:false,applicationId:'a',application};
  assert.equal(requestView(pair).statusText,'申请已拒绝');
  assert.equal(requestView(pair).closed,true);
  assert.throws(()=>requestView({...pair,applicationId:'b'}));
});
test('uncertain post keeps original command across relaunch, successful receipt retries only GET',async()=>{
  const {api,make,replies,calls}=fixture();
  await assert.rejects(api.submitMainCar(body),{code:'NETWORK'});
  replies.push(ok(row),null);
  await assert.rejects(make().submitMainCar({...body,requestedStartDate:'2030-02-03'}),{code:'NETWORK'});
  assert.deepEqual(calls[0].data,calls[1].data);
  assert.deepEqual(Object.keys(calls[1].data).sort(),['consents','idempotencyKey','offerVersionId','requestedStartDate','revision']);
  replies.push(ok(row));assert.equal((await api.submitMainCar(body)).id,row.id);
  assert.deepEqual(calls.map(c=>c.method),['POST','POST','GET','GET']);
});
test('change of account discards old intent; stale cancel cannot repost before fresh matching detail',async()=>{
  const {api,db,calls,replies}=fixture();
  await assert.rejects(api.submitMainCar(body));db.set('s',{...db.get('s'),token:'two',customer:{id:'other'}});
  assert.equal(api.mainCarPending('submit'),null);
  replies.push({statusCode:409,data:{error:{code:'REVISION_CONFLICT',message:'版本变化'}}});
  await assert.rejects(api.cancelMainCar('r',0,'时间变更'));
  await assert.rejects(api.cancelMainCar('r',0,'时间变更'),{code:'REFRESH_REQUIRED'});
  assert.equal(calls.length,2);
  replies.push(ok({...row,revision:1}));await api.getMainCarRequest('r');
  replies.push(ok({...row,status:'CANCELLED',revision:2,canCancel:false}),ok({...row,status:'CANCELLED',revision:2,canCancel:false}));
  assert.equal((await api.cancelMainCar('r',1,'时间变更')).status,'CANCELLED');
});
