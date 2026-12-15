const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const vm=require('node:vm');
const {createTransport}=require('../src/services/luxury');
const {createBlindBoxCatalogueApi}=require('../src/services/blind-box-catalogue');

const pkg={
  id:'performance-v2',key:'PERFORMANCE',version:2,name:'性能超跑',monthlyFen:3_699_900,
  depositFen:7_399_800,minimumRentFen:11_099_700,validityMonths:12,minimumMonths:3,minimumSegmentMonths:1,
  kilometersPerMonth:1500,excessMileageFen:1500,
  models:[{key:'URUS',label:'兰博基尼 Urus',years:[2018,2021,2022],scarce:false},{key:'STO',label:'兰博基尼 STO',years:[2021],scarce:true}],
};

function apiFixture(items){
  const config={appId:'wxc7275031f0e23983',apiBase:'https://example.test',storageKey:'luxury'};
  const calls=[];
  let view=items;
  const platform={
    getStorageSync:()=>({token:'synthetic-session',customer:{id:'synthetic-user'},expiresAt:'2099-01-01'}),
    removeStorageSync:()=>assert.fail('public catalogue never clears login'),
    request(req){calls.push(req);req.success({statusCode:200,data:{items:view}});},
  };
  const transport=createTransport(config,platform);
  return {calls,api:createBlindBoxCatalogueApi(config,transport.request,platform),setItems:value=>{view=value;}};
}

test('公开抽卡图册仅使用已发布的本站图片，编辑文案不能覆盖费用、车池或资格',async()=>{
 const photo=id=>'/public/luxury/album-images/preview-'+id;
 const album={headline:'午后出发',city:'南京',walk:'秦淮河',walkNote:'河畔',revision:5,cover:photo('cover'),detail:photo('detail'),
  sections:[{heading:'入夜',body:'路灯刚刚亮起。'},{heading:'拐角',body:'巷子里有家书店。'}],features:['城市','周末','长途'],
  away:{city:'上海',walk:'淮海路',caption:'梧桐树下。',photo:photo('away')},credits:{cover:'PHOTO',detail:'ILLUSTRATION',away:'AI'},
  monthlyFen:1,canApply:true,models:[]};
 const fixture=apiFixture([{...pkg,album}]);
 const entry=await fixture.api.getBlindBoxPackage(pkg.id);
 assert.equal(entry.album.headline,album.headline);
 assert.equal(entry.editorial.photo,'https://example.test/api'+album.cover);
 assert.equal(entry.editorial.credit,'实拍');assert.equal(entry.album.credits.detail,'效果图');
 assert.equal(entry.album.canApply,undefined);assert.equal(entry.monthlyFeeText,'¥36,999.00');assert.equal(entry.canApply,false);
 assert.equal(entry.models.length,2);
 for(const cover of [album.detail,'https://evil.test/other','/private/preview.jpg','/public/luxury/album-images/../../secret']){
  fixture.setItems([{...pkg,album:{...album,cover}}]);const next=await fixture.api.getBlindBoxPackage(pkg.id);
  assert.ok(!next.album);assert.notEqual(next.editorial?.photo,cover);assert.equal(next.id,pkg.id);
 }
});
test('public catalogue uses the app-bound GET and displays only published amounts and model groups',async()=>{
  const f=apiFixture([pkg]);
  const {items:[row]}=await f.api.getBlindBoxPackages();
  const [request]=f.calls;
  assert.equal(request.method,'GET');
  assert.equal(request.url,'https://example.test/api/public/luxury/blind-box/packages');
  assert.equal(request.header['X-Miniapp-Appid'],'wxc7275031f0e23983');
  assert.equal(request.header.Authorization,undefined);
  assert.deepEqual([row.monthlyFeeText,row.depositText,row.minimumRentText,row.excessText],
    ['¥36,999.00','¥73,998.00','¥110,997.00','¥15.00']);
  assert.deepEqual(row.models.map(model=>[model.label,model.yearsText,model.scarce]),[
    ['兰博基尼 Urus','2018、2021、2022 款',false],
    ['兰博基尼 STO','2021 款',true],
  ]);
});

test('detail uses exact fresh published version and rejects wrong, withdrawn or invalid records',async()=>{
  const f=apiFixture([pkg]);
  assert.equal((await f.api.getBlindBoxPackage(pkg.id)).id,pkg.id);
  await assert.rejects(f.api.getBlindBoxPackage('performance-v1'),{code:'BLIND_BOX_NOT_FOUND'});
  f.setItems([]);
  await assert.rejects(f.api.getBlindBoxPackage(pkg.id),{code:'BLIND_BOX_NOT_FOUND'});
  f.setItems([{...pkg,depositFen:6_000_000}]);
  await assert.rejects(f.api.getBlindBoxPackages(),{code:'BLIND_BOX_RESPONSE_INVALID'});
  f.setItems([{...pkg,models:[{...pkg.models[0],years:[2021,2021]}]}]);
  await assert.rejects(f.api.getBlindBoxPackages(),{code:'BLIND_BOX_RESPONSE_INVALID'});
  f.setItems([pkg,{...pkg,id:'performance-v3',version:3}]);
  await assert.rejects(f.api.getBlindBoxPackages(),{code:'BLIND_BOX_RESPONSE_INVALID'});
});

const src=path.join(__dirname,'../src');

test('街区图只随已发布车池、匹配车型和精确年款展示，未知款与跨包不借图',async()=>{
  function sample(key,model,year){
    return {...pkg,id:key,key,models:[{key:model,label:model,years:[year],scarce:false}]};
  }
  const packages=[sample('PERFORMANCE','PORTOFINO',2018),sample('BUSINESS','CONTINENTAL_GT',2020)];
  const f=apiFixture(packages);
  const {items}=await f.api.getBlindBoxPackages();
  assert.deepEqual(items.map(item=>item.editorial.city),['深圳 · 华侨城','广州 · 东山口']);
  for(const item of items){
    assert.equal(item.canApply,false);
    assert.ok(item.editorial.walk && item.editorial.caption);
    assert.deepEqual((await f.api.getBlindBoxPackage(item.id)).editorial,item.editorial);
    assert.equal(fs.readFileSync(path.join(__dirname,'../src',item.editorial.photo)).readUInt16BE(0),0xffd8);
  }
  for(const other of [sample('PERFORMANCE','PORTOFINO',2021),sample('BUSINESS','CONTINENTAL_GT',2022),
    sample('BUSINESS','PORTOFINO',2018),sample('PERFORMANCE','CONTINENTAL_GT',2020)]){
    f.setItems([other]);
    assert.equal((await f.api.getBlindBoxPackage(other.id)).editorial,null);
  }
  f.setItems([]);
  assert.deepEqual((await f.api.getBlindBoxPackages()).items,[]);
});

test('套餐页和列表可降级，延迟到达的报错不移除其他版本图片或开放未发布套餐',async()=>{
 const image={photo:'/assets/drive/loft.webp',city:'深圳 · 华侨城'};
 const entry={...pkg,editorial:image};
 const {page,routes}=pageFixture('blind-box-showroom',{getBlindBoxPackages:async()=>({items:[entry]})});
 await page.reload();
 page.coverFailed({currentTarget:{dataset:{id:entry.id,src:'/old.webp'}}});
 assert.equal(page.data.items[0].editorial.photo,image.photo);
 page.coverFailed({currentTarget:{dataset:{id:entry.id,src:image.photo}}});
 assert.equal(page.data.items[0].editorial,null);
 page.open({currentTarget:{dataset:{id:'absent'}}});
 assert.deepEqual(routes,[]);
 const detail=pageFixture('blind-box-package',{getBlindBoxPackage:async()=>entry});
 detail.page.onLoad({id:entry.id});
 await detail.page.reload();
 detail.page.coverFailed({currentTarget:{dataset:{id:entry.id,src:'/old.webp'}}});
 assert.equal(detail.page.data.entry.editorial.photo,image.photo);
 detail.page.coverFailed({currentTarget:{dataset:{id:entry.id,src:image.photo}}});
 assert.equal(detail.page.data.entry.editorial,null);
 detail.page.apply();
 assert.deepEqual(detail.routes,[]);
 for(const file of ['blind-box-package','blind-box-showroom']){
   const wxml=fs.readFileSync(path.join(__dirname,'../src/pages',file,'index.wxml'),'utf8');
   assert.match(wxml,/binderror="coverFailed"/);
   assert.match(wxml,/AI 生成/);
 }
});

function pageFixture(name,services){
  let page;
  const routes=[];
  const load=async(page,read,options={})=>{
    try{const data=await read();page.setData({...data,loading:false,error:''});}
    catch(error){
      page.setData({loading:false,error:error.message,...Object.fromEntries((options.clearOnError||[]).map(key=>[key,null]))});
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(src,'pages',name,'index.js'),'utf8'),{
    Page(value){page=value;},
    require(id){
      if(id==='../../services/showroom')return require('../src/services/showroom');
      if(id.includes('services'))return services;
      if(id.includes('tab-navigation'))return {navigation:{onShow(){},onHide(){}}};
      return {load,go:url=>routes.push(url)};
    },
  });
  page.setData=value=>Object.assign(page.data,value);
  return {page,routes};
}

test('showroom identifies an unopened public draw catalogue and keeps transport failures retryable',async()=>{
 const {page}=pageFixture('blind-box-showroom',{getBlindBoxPackages:async()=>{throw Object.assign(Error('HTTP 404'),{statusCode:404});}});
 await page.reload();
 assert.equal(page.data.unopened,true);
 assert.equal(page.data.items.length,0);
 const broken=pageFixture('blind-box-showroom',{getBlindBoxPackages:async()=>{throw Error('网络中断');}});
 await broken.page.reload();
 assert.equal(broken.page.data.error,'网络中断');
});

test('home shows maincar independently when the blind-box read is pending, empty or fails',async()=>{
  let reject;
  const next=new Promise((_,no)=>{reject=no;});
  const maincar={id:'model-v1',title:'已发布的主驾'};
  const services={getMainCarOffers:async()=>({items:[maincar],total:1}),getBlindBoxPackages:()=>next};
  const {page}=pageFixture('home',services);
  const pending=page.onShow();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(page.data.items[0]?.id,maincar.id);
  reject(Error('network failure'));
  await pending;
  assert.equal(page.data.error,'');
  assert.equal(page.data.drawState,'failed');
  assert.equal(page.data.blindBoxItems.length,0);
  services.getBlindBoxPackages=async()=>({items:[]});
  await page.onShow();
  assert.equal(page.data.blindBoxItems.length,0);
  assert.equal(page.data.drawState,'empty');
  services.getBlindBoxPackages=async()=>{throw Object.assign(Error('not open'),{statusCode:404});};
  await page.onShow();
  assert.equal(page.data.drawState,'unopened');
  assert.equal(page.data.items[0]?.id,maincar.id);
});

test('home opens a verified blind-box record and detail clears it when no longer published',async()=>{
  const f=apiFixture([pkg]);
  const {page:home,routes}=pageFixture('home',{
    ...f.api,getMainCarOffers:async()=>{throw Error('maincar unavailable');},
  });
  await home.onShow();
  assert.equal(home.data.blindBoxItems[0].id,pkg.id);
  home.openBlindBox();
  assert.deepEqual(routes,['/pages/blind-box-showroom/index']);
  const {page:collection,routes:products}=pageFixture('blind-box-showroom',f.api);
  await collection.onShow();
  collection.open({currentTarget:{dataset:{id:'invalid'}}});
  collection.open({currentTarget:{dataset:{id:pkg.id}}});
  assert.deepEqual(products,['/pages/blind-box-package/index?id=performance-v2']);
  const {page:detail}=pageFixture('blind-box-package',f.api);
  detail.onLoad({id:pkg.id});
  await detail.onShow();
  assert.equal(detail.data.entry.id,pkg.id);
  f.setItems([]);
  await detail.onShow();
  assert.equal(detail.data.entry,null);
  assert.match(detail.data.error,/暂不可查看/);
  assert.equal((await f.api.getBlindBoxPackages()).items.length,0);
});

test('Home renders a nonempty catalogue and package detail gates its application entry',()=>{
  const home=fs.readFileSync(path.join(src,'pages/home/index.wxml'),'utf8');
  assert.match(home,/<swiper[\s>]/);
  assert.match(home,/bindtap="openBlindBox"/);
  const detail=fs.readFileSync(path.join(src,'pages/blind-box-package/index.wxml'),'utf8');
  assert.match(detail,/wx:if="{{entry.canApply}}"[^>]+bindtap="apply"/);
  assert.doesNotMatch(detail,/bindtap="(?:purchase|draw|reserve)"/i);
  assert.ok(require('../src/app.json').pages.includes('pages/blind-box-package/index'));
});

test('public action requires an explicit availability flag and a valid current package hash',async()=>{
  const f=apiFixture([{...pkg,canApply:true,packageHash:'a'.repeat(64)}]);
  assert.equal((await f.api.getBlindBoxPackage(pkg.id)).canApply,true);
  f.setItems([{...pkg,canApply:false,packageHash:'a'.repeat(64)}]);
  assert.equal((await f.api.getBlindBoxPackage(pkg.id)).canApply,false);
  f.setItems([{...pkg,canApply:true,packageHash:'unknown'}]);
  assert.equal((await f.api.getBlindBoxPackage(pkg.id)).canApply,false);
});

test('draw tiers require all verified deadlines, no hardcoded twelve-month label for the annual plan',async()=>{
 const tiers=[3,6,12].map(subscriptionMonths=>({subscriptionMonths,entitlementDays:subscriptionMonths*30,
  validityMonths:subscriptionMonths===12?15:12,minimumMonths:3,daysPerMonth:30,payment:'MONTHLY_ADVANCE',
  pauseNoticeHours:72,minimumPauseDays:7}));
 const data={...pkg,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',tiers};
 const [{flex,tiers:selected}]=(await apiFixture([data]).api.getBlindBoxPackages()).items;
 const designatedModels=[{label:'法拉利 488 Spider',year:2018,modelId:'never-public'}];
 const next={...data,randomYearCount:4,designatedModels};
 const [version]=(await apiFixture([next]).api.getBlindBoxPackages()).items;
 assert.equal(version.randomYearCount,4);
 assert.deepEqual(version.designatedModels,['法拉利 488 Spider 2018 款']);
 assert.ok(!JSON.stringify(version).includes('never-public'));
 assert.equal(version.models.length,2);
 await assert.rejects(apiFixture([{...next,randomYearCount:2}]).api.getBlindBoxPackages());
 await assert.rejects(apiFixture([{...next,designatedModels:[{year:1800,label:'车型'}]}]).api.getBlindBoxPackages());
 assert.equal(flex,true);assert.deepEqual(selected,[3,6,12]);
 await assert.rejects(apiFixture([{...data,tiers:tiers.slice(0,2)}]).api.getBlindBoxPackages());
 await assert.rejects(apiFixture([{...data,tiers:tiers.map(t=>({...t,validityMonths:12}))}]).api.getBlindBoxPackages());
 const markup=fs.readFileSync(path.join(src,'pages/blind-box-package/index.wxml'),'utf8');
 assert.doesNotMatch(markup,/class="detail-price-note">{{entry.validityMonths}}/);
});
