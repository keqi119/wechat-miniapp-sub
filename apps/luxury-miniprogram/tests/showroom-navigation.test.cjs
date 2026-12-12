const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {showroomSlides}=require('../src/services/showroom');

const model=(brand,name,modelYear)=>({brand,name,modelYear});
const offer=(id,models,amount=3000000)=>({id,models,title:id,yearMin:2018,yearMax:2020,monthlyFeeAmount:amount,monthlyFeeText:String(amount/100)});
const urus=model('兰博基尼','Urus',2018),spider=model('法拉利','488 Spider',2018);

test('a product with several possible models is reachable from each model, without repeating a product for each year or page',()=>{
 const combined=offer('multi',[urus,{...urus,modelYear:2019},spider]),single=offer('one',[{...spider,modelYear:2019}],2500000);
 const slides=showroomSlides([combined,single,combined],[]);
 assert.deepEqual(slides.map(s=>s.name),['Urus','488 Spider','随机抽卡']);
 assert.deepEqual(slides[0].models,[urus,{...urus,modelYear:2019}]);
 assert.deepEqual(slides[1].models,[spider,{...spider,modelYear:2019}]);
 assert.deepEqual(slides[0].offers.map(s=>s.id),['multi']);
 assert.deepEqual(slides[1].offers.map(s=>s.id),['multi','one']);
 assert.equal(slides[1].hasPriceRange,true);
 assert.equal(slides[1].price,'25000');
});

function pageWith(service){
 let config;const visits=[];
 const js=fs.readFileSync(path.join(__dirname,'../src/pages/home/index.js'),'utf8');
 vm.runInNewContext(js,{Page(p){config=p;},require(id){
  if(id.endsWith('/showroom'))return {showroomSlides};
  if(id.endsWith('/page'))return {go:url=>visits.push(url)};
  if(id.endsWith('/tab-navigation'))return {navigation:{onShow(){},onHide(){}}};
  return service;
 }});
 config.setData=function(value){Object.assign(this.data,value);};
 return {page:config,visits};
}

test('returning from a later-page detail keeps its showroom model after either refresh finishes first',async()=>{
 const rows=Array.from({length:20},(_,i)=>offer('offer'+i,[urus]));
 const final=offer('later',[spider]);const pages=[];
 const api={getMainCarOffers:async page=>{pages.push(page);return {items:page===1?rows:[final],total:21};},getBlindBoxPackages:async()=>({items:[]})};
 const {page,visits}=pageWith(api);
 await page.onShow();assert.deepEqual(pages,[1,2]);assert.equal(page.data.current,0);
 page.change({detail:{current:1}});
 page.open({currentTarget:{dataset:{key:page.data.slides[1].key}}});
 assert.deepEqual(visits,['/pages/maincar-detail/index?id=later']);
 page.onHide();
 let finishCars;
 const delayed=new Promise(resolve=>{finishCars=resolve;});
 api.getMainCarOffers=async n=>{if(n===1)await delayed;return {items:n===1?rows:[final],total:21};};
 const refreshing=page.onShow();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(page.data.slides[page.data.current].name,spider.name);
 finishCars();await refreshing;assert.equal(page.data.slides[page.data.current].name,spider.name);
 page.onHide();
 let finishPackages;api.getBlindBoxPackages=()=>new Promise(resolve=>{finishPackages=resolve;});
 const last=page.onShow();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(page.data.slides[page.data.current].name,spider.name);
 finishPackages({items:[]});await last;assert.equal(page.data.slides[page.data.current].name,spider.name);
});
