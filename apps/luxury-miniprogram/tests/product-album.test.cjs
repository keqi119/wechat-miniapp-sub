const test=require('node:test');
const assert=require('node:assert/strict');
const {publishedAlbum}=require('../src/services/product-album');
const {showroomSlides}=require('../src/services/showroom');
const {offerView}=require('../src/services/maincar');
const {featureFor}=require('../src/services/vehicle-presentation');
const api='https://catalog.example';
const car={id:'p',name:'Portofino',brand:'法拉利',modelYear:2018};
const preset=featureFor([car]);
const remote='/public/luxury/album-images/cmimage0001';
const album={...preset,revision:2,headline:'弄堂里的晚风',credits:{cover:'AI',detail:'PHOTO',away:'AI'},detail:remote};
const ready={ready:true,blockers:[]};
const rule={documentId:'doc',version:1,contentHash:'f'.repeat(64)};
test('按运营指定的顺序读图，隐藏图片与文案不进入当前故事',()=>{
 const custom={...album,layout:['walk','opening'],features:[],detail:'',away:{photo:''},sections:[album.sections[0],{heading:'内部',body:'隐藏'}]};
 const result=publishedAlbum(custom,[car],api);
 assert.deepEqual(result.layout,custom.layout);
 assert.equal(result.walk,custom.walk);assert.equal(result.detail,'');assert.ok(!result.away);
 assert.equal(JSON.stringify(result).includes('隐藏'),false);
 for(const layout of [['detail'],['away'],['walk','walk'],['missing']])assert.equal(publishedAlbum({...custom,layout},[car],api),null);
});
test('the customer sees Portofino in display copy and can still submit the original signed offer identity',()=>{
 const old={...car,name:'Portorfino'};
 const dto={...offer,title:'法拉利 Portorfino 2018款',models:[old],sceneModels:[old],sceneModelDefinitionIds:[old.id]};
 const entry=offerView(dto,api);
 assert.equal(entry.title,'法拉利 Portofino 2018款');
 assert.equal(entry.modelText,'法拉利 Portofino');
 assert.equal(entry.sceneModelCards[0].label,'法拉利 Portofino');
 assert.equal(entry.sceneScopeText,'法拉利 Portofino 2018款');
 assert.equal(entry.snapshotHash,dto.snapshotHash);
 assert.equal(dto.models[0].name,'Portorfino');
 assert.equal(entry.models[0].name,'Portorfino');
 assert.equal(offerView({...dto,models:[{...old,brand:'其他'}]},api).modelText,'其他 Portorfino');
});
const offer={
 schema:'LUXURY_MAINCAR_V1',offerId:'offer',offerVersionId:'v1',version:1,title:'主驾',description:'已核定车型',
 category:'BUSINESS',models:[car],modelDefinitionIds:[car.id],yearMin:2018,yearMax:2018,conditionStandard:'已核验',specialRestrictions:'见合同',months:3,
 monthlyFeeAmount:2156700,depositAmount:6000000,depositKind:'FIXED',excessMileagePriceAmount:250,
 mileagePolicy:{policyVersion:'LUXURY_MAINCAR_QUARTER_V1',quarterMonths:3,quarterAllowanceKm:4500,document:rule},
 scenePolicy:{policyVersion:'LUXURY_SCENE_V1',document:rule},snapshotHash:'a'.repeat(64),
 id:'v1',status:'PUBLISHED',revision:1,canApply:true,applicationReadiness:ready,orderReadiness:ready
};
test('published content can only replace the matching editorial feature; commercial terms and the random draw never change',()=>{
 const entry=offerView({...offer,album:{...album,monthlyFeeAmount:1}},api);
 const slide=showroomSlides([entry],[]);
 assert.equal(entry.album.headline,album.headline);
 assert.equal(entry.album.monthlyFeeAmount,undefined);
 assert.equal(entry.monthlyFeeAmount,offer.monthlyFeeAmount);
 assert.equal(slide[0].priceFen,offer.monthlyFeeAmount);
 assert.equal(slide[0].feature.detail,api+'/api'+remote);
 assert.equal(slide[0].feature.credits.detail,'实拍');
 assert.equal(slide[0].feature.credits.cover,'AI 生成');
 assert.equal(slide.at(-1).kind,'draw');
 assert.equal(showroomSlides([offerView(offer,api)],[])[0].feature.headline,preset.headline);
});
test('invalid revisions, malformed content, cross-model local paths or external images fall back to the local story',()=>{
 for(const bad of [null,{},'x',{...album,revision:0},{...album,sections:[null,null]},{...album,features:[]},{...album,away:null},
  {...album,detail:'https://external.example/art.jpg'},{...album,cover:'/assets/drive/urus.webp'},
  {...album,detail:remote+'?token=private'},{...album,detail:'/admin/files/12345678'},{...album,credits:{...album.credits,cover:'PHOTO'}}]){
  assert.equal(publishedAlbum(bad,[car],api),null);
  assert.equal(showroomSlides([offerView({...offer,album:bad},api)],[])[0].feature.headline,preset.headline);
 }
});
test('a single-year album is never used for another year or model definition in a grouped listing',()=>{
 const entry=offerView({...offer,album},api);
 for(const model of [{...car,id:'other',modelYear:2021},{...car,id:'other'}]){
  const other={...entry,id:'v2',models:[model],album:null};
  assert.notEqual(showroomSlides([entry,other],[])[0].feature?.headline,album.headline);
  assert.notEqual(showroomSlides([other,entry],[])[0].feature?.headline,album.headline);
 }
 assert.equal(showroomSlides([entry,{...entry,id:'next'}],[])[0].feature.headline,album.headline);
});
test('a new model can use three photos provided through the published API without any hard-coded asset',()=>{
 const models=[{id:'new-model',name:'GT',brand:'测试',modelYear:2025}];
 const all={...album,cover:remote+'c',away:{...album.away,photo:remote+'a'}};
 const story=publishedAlbum(all,models,api);
 assert.equal(story.cover,api+'/api'+all.cover);
 assert.equal(story.away.photo,api+'/api'+all.away.photo);
 assert.equal(publishedAlbum(all,models,undefined),null);
});
test('a failed or withdrawn remote plate restores the correct local spread, never another car or previous release',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 let page;
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/pages/home/index.js'),'utf8'),{
  Page:p=>page=p,wx:{},require:id=>id.endsWith('/showroom')?require('../src/services/showroom'):{navigation:{}}
 });
 const entry=offerView({...offer,album},api);
 page.setData=data=>Object.assign(page.data,data);
 page.data.items=[entry];page.rebuild();
 const previous=page.data.active;
 assert.equal(previous.feature.headline,album.headline);
 const failure=(key,src)=>page.articleError({currentTarget:{dataset:{slot:'detail',key,src}}});
 failure('unrelated',previous.feature.detail);
 failure(previous.key,previous.feature.detail+'old');
 assert.equal(page.data.active,previous);
 failure(previous.key,previous.feature.detail);
 assert.equal(page.data.active.feature.headline,preset.headline);
 assert.equal(page.data.plates.detail,preset.detail);
 assert.equal(page.data.slides.at(-1).kind,'draw');
 page.rebuild();
 assert.equal(page.data.plates.detail,preset.detail);
 page.data.items=[offerView({...offer,album:{...album,cover:remote+'cover'}},api)];
 page.rebuild();
 page.artError({currentTarget:{dataset:{src:page.data.active.feature.cover}}});
 assert.equal(page.data.active.feature.cover,preset.cover);
});
