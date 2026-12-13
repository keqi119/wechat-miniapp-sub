const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const read=f=>fs.readFileSync(path.join(__dirname,'../src',f),'utf8');
const {showroomSlides}=require('../src/services/showroom');
const cars=[['法拉利','Portorfino',2018,'portofino'],['法拉利','488 Spider',2018,'spider'],['兰博基尼','Urus 4.0T V8',2018,'urus'],['宾利','欧陆GT',2020,'gt']];
const row=([brand,name,modelYear],i)=>({id:'live'+i,models:[{brand,name,modelYear}],yearMin:modelYear,yearMax:modelYear,monthlyFeeText:'¥9,800.00',monthlyFeeAmount:980000});
test('only matching published products get an illustrated feature and live prices',()=>{
 const slides=showroomSlides(cars.map(row),[]);
 for(const [i,car] of cars.entries()){
  const feature=slides[i].feature;
  assert.equal(feature.cover,'/assets/drive/'+car[3]+'.webp');
  assert.ok(feature.walk && feature.walkNote && feature.walkNote.length <= 64);
  assert.doesNotMatch(feature.walk,/镗钯街/);
  assert.equal(feature.sections.length,2);assert.equal(feature.features.length,3);
  assert.equal(slides[i].price,'¥9,800.00');
  assert.ok(feature.away.city && feature.away.walk && feature.away.caption);
  assert.equal(fs.readFileSync(path.join(__dirname,'../src',feature.cover)).toString('ascii',8,12),'WEBP');
  for(const file of [feature.detail,feature.away.photo])assert.equal(fs.readFileSync(path.join(__dirname,'../src',file)).readUInt16BE(0),0xffd8);
 }
 assert.equal(slides.at(-1).poster,'/assets/drive/mystery.webp');
 assert.equal(showroomSlides([],[]).length,1);
});
test('no guessing by name, another year, or a different model in a multi-model product',()=>{
 const a=row(cars[0],1);a.title='Urus';
 const b=row(['法拉利','Portofino',2022],2);b.coverImageUrl='https://example.invalid/cover';
 const [unmatched]=showroomSlides([a,b],[]);
 assert.equal(unmatched.feature,null);
 assert.equal(showroomSlides([{...a,models:[{...a.models[0],brand:'其他'}]}],[])[0].feature,null);
 assert.equal(showroomSlides([{...a,models:[]}],[])[0].feature,null);
});
test('the cover swipes horizontally, the selected car article scrolls vertically with an accessible CTA',()=>{
 const w=read('pages/home/index.wxml');
 for(const part of ['scroll-y','<swiper ','id="article"','active.feature','AI 生成','bindtap="open"','bindtap="openBlindBox"','bindtap="readStory"'])assert.ok(w.includes(part),part);
 assert.match(read('pages/maincar-detail/index.wxml'),/feature.cover/);
});
test('opening an article, returning to the car and switching models keeps the same price and feature paired',async()=>{
 const vm=require('node:vm');let page;const visited=[];
 const api={getMainCarOffers:async()=>({items:cars.map(row),total:4}),getBlindBoxPackages:async()=>({items:[]})};
 vm.runInNewContext(read('pages/home/index.js'),{Page:p=>page=p,wx:{},require(id){
  if(id.endsWith('/showroom'))return {showroomSlides};
  if(id.endsWith('/page'))return {go:url=>visited.push(url)};
  if(id.endsWith('/tab-navigation'))return {navigation:{onShow(){},onHide(){}}};
  return api;
 }});
 page.setData=(v,cb)=>{Object.assign(page.data,v);cb?.();};
 page.onLoad();await page.onShow();page.jump({currentTarget:{dataset:{index:2}}});page.readStory();
 const {active}=page.data;assert.equal(page.data.anchor,'article');assert.match(active.feature.walk,/太古里/);
 page.open({currentTarget:{dataset:{key:active.key}}});page.onHide();await page.onShow();
 assert.deepEqual(visited,['/pages/maincar-detail/index?id=live2']);
 assert.equal(page.data.active.key,active.key);assert.equal(page.data.anchor,'article');
 page.returnTop();assert.equal(page.data.anchor,'exhibit');
 page.change({detail:{current:3}});assert.match(page.data.active.feature.walk,/桃叶渡/);assert.equal(page.data.anchor,'');
 page.artError({currentTarget:{dataset:{src:active.feature.cover}}});
 assert.equal(page.data.broken[active.feature.cover],true);assert.equal(page.data.broken[page.data.active.feature.cover],undefined);
});
test('compact scene thumbnails only use matching illustrations with a working fallback',()=>{
 const vm=require('node:vm');let c;
 vm.runInNewContext(read('components/vehicle-stage/index.js'),{Component:v=>c=v,require:()=>require('../src/services/vehicle-presentation')});
 const o={data:{...c.data,compact:true},setData(v){Object.assign(this.data,v);}};
 const first=row(cars[0],0).models,other=row(cars[2],2).models;
 const watch=models=>c.observers['models,fallback'].call(o,models,'');
 watch(first);const src=o.data.illustration;assert.match(src,/portofino.webp$/);
 watch(other);const fail=src=>c.methods.failed.call(o,{currentTarget:{dataset:{src}}});
 fail(src);assert.match(o.data.illustration,/urus.webp$/);
 fail(o.data.illustration);assert.equal(o.data.illustration,'');
 watch([...first,...other]);assert.equal(o.data.illustration,'');
});
