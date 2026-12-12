const test=require('node:test');
const assert=require('node:assert/strict');
const {showroomSlides}=require('../src/services/showroom');
const {presentationFor}=require('../src/services/vehicle-presentation');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const model={brand:'法拉利',name:'488 Spider',modelYear:2018};
const offer=(id,year)=>({id,models:[{...model,modelYear:year}],yearMin:year,yearMax:year,title:'费率 '+id,monthlyFeeAmount:3000000,monthlyFeeText:'¥30,000.00'});
test('one slide per model, all current offers remain selectable and random draw is last',()=>{
 const slides=showroomSlides([offer('a',2018),offer('b',2019),offer('a',2018)],[]);
 assert.equal(slides.length,2);assert.deepEqual(slides[0].offers.map(i=>i.id),['a','b']);assert.equal(slides.at(-1).kind,'draw');
 assert.equal(showroomSlides([],[])[0].kind,'draw');
});
test('official asset lookup does not substitute another trim or an incidental model photo',()=>{
 assert.ok(presentationFor([model])?.source);
 assert.equal(presentationFor([{...model,name:'488 Pista Spider'}]),null);
 assert.equal(presentationFor([{...model,modelYear:2001}]),null);
 assert.equal(presentationFor([{...model,brand:'其他品牌'}]),null);
});
test('review media requires an included photograph and uses separate home and detail compositions',()=>{
 const absent=presentationFor([model],[]);
 assert.equal(absent.poster,null);
 const included=presentationFor([model],['spider.jpg','spider-stage.jpg']);
 assert.equal(included.poster,'/assets/showroom/spider.jpg');
 assert.equal(included.stagePoster,'/assets/showroom/spider-stage.jpg');
});
test('published Portorfino catalogue spelling resolves to the 2018 Portofino picture and product',()=>{
 const product={...offer('origin',2018),models:[{...model,name:'Portorfino'}]};
 assert.equal(presentationFor(product.models,['portofino.jpg'])?.label,'法拉利 Portofino');
 const [slide]=showroomSlides([product],[]);
 assert.equal(slide.name,'Portofino');
 assert.equal(slide.offers[0].id,'origin');
});

test('two photographed angles are available only for the exact curated model with both files packaged',()=>{
 for(const [key,brand,name,modelYear] of [['urus','兰博基尼','Urus',2018],['bentley','宾利','欧陆 GT',2020]]){
  const models=[{brand,name,modelYear}],front=key+'-front.jpg',side=key+'.jpg';
  assert.equal(presentationFor(models,[side,front]).frontPoster,'/assets/showroom/'+front);
  assert.equal(presentationFor(models,[side]).frontPoster,null);
  assert.equal(presentationFor(models,[front]).frontPoster,null);
 }
 assert.equal(presentationFor([model],['spider.jpg','spider-front.jpg']).frontPoster,null);
});

test('only the main-car hero enables angle selection; a failed alternate returns to the default image',()=>{
 const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
 const detail=read('pages/maincar-detail/index.wxml'), home=read('pages/home/index.wxml');
 assert.match(detail,/<vehicle-stage[^>]*models="{{entry.models}}"[^>]*multi-angle="{{true}}"/);
 assert.doesNotMatch(detail,/<vehicle-stage[^>]*compact="{{true}}"[^>]*multi-angle/);
 assert.doesNotMatch(home,/multi-angle/);
 let component;
 vm.runInNewContext(read('components/vehicle-stage/index.js'),{Component(value){component=value;},require:()=>({presentationFor})});
 const source=presentationFor([{brand:'宾利',name:'欧陆 GT',modelYear:2020}],['bentley.jpg','bentley-front.jpg']);
 const instance={data:{...component.data,source,multiAngle:false},setData(delta){Object.assign(this.data,delta);}};
 const pick=angle=>component.methods.selectAngle.call(instance,{currentTarget:{dataset:{angle}}});
 pick('front');assert.equal(instance.data.angle,'side');
 instance.data.multiAngle=true;pick('front');assert.equal(instance.data.angle,'front');
 pick('side');assert.equal(instance.data.angle,'side');
 pick('front');
 component.methods.failed.call(instance,{currentTarget:{dataset:{src:source.frontPoster}}});
 assert.equal(instance.data.angle,'side');assert.equal(instance.data.failed,false);
 pick('front');assert.equal(instance.data.angle,'side');
});
