const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(base,file),'utf8');
const stories=require('../src/services/drive-stories');
const {showroomSlides}=require('../src/services/showroom');
const inputs=[['法拉利','Portofino',2018],['宾利','欧陆 GT',2020],['兰博基尼','Urus',2018],['法拉利','488 Spider',2018]]
 .map(([brand,name,year],i)=>({id:'car'+i,models:[{brand,name,modelYear:year}],yearMin:year,yearMax:year}));
const paths=Object.values(stories).flatMap(s=>[s.detail,s.away.photo]);
test('all eight in-article images are local JPEGs and keep their size without lazy-loading inside the reader',()=>{
 assert.equal(new Set(paths).size,8);
 for(const file of paths){
  assert.match(file,/^\/assets\/drive\/[a-z]+\.jpg$/);
  const jpg=fs.readFileSync(path.join(base,'src',file));
  assert.equal(jpg.readUInt16BE(0),0xffd8);assert.equal(jpg.readUInt16BE(jpg.length-2),0xffd9);
 }
 const article=read('src/pages/home/index.wxml').split('id="article"')[1];
 assert.doesNotMatch(article,/lazy-load|!broken\[active\.feature/);
 assert.match(article,/binderror="articleError"/);
 assert.match(read('src/pages/home/index.wxss'),/\.plate-frame\s*\{[^}]*height:\s*422rpx/);
 assert.match(read('src/pages/home/index.wxss'),/\.travel-frame\s*\{[^}]*height:\s*500rpx/);
});
test('a stale image error cannot break the next model or mislabel a fallback as the city',()=>{
 let page;
 vm.runInNewContext(read('src/pages/home/index.js'),{wx:{},Page:p=>page=p,require:n=>n.endsWith('showroom')?{showroomSlides}:{}});
 page.setData=(d,cb)=>{Object.assign(page.data,d);cb?.()};
 page.data.items=inputs;page.rebuild();
 const first=page.data.active,firstPhoto=first.feature.away.photo;
 const fail=(key,slot,src)=>page.articleError({currentTarget:{dataset:{key,slot,src}}});
 assert.equal(page.data.plates.away,firstPhoto);
 fail(first.key,'away',firstPhoto);
 assert.equal(page.data.plates.away,first.feature.cover);
 assert.equal(page.data.plates.detail,first.feature.detail);
 fail(first.key,'away',firstPhoto);assert.equal(page.data.plates.away,first.feature.cover);
 fail(first.key,'away',first.feature.cover);assert.equal(page.data.plates.away,'');
 page.retryPlate({currentTarget:{dataset:{slot:'away'}}});
 assert.equal(page.data.plates.away,firstPhoto);
 page.showSlide(2);fail(first.key,'away',firstPhoto);
 assert.equal(page.data.plates.away,page.data.active.feature.away.photo);
 assert.notEqual(page.data.plates.away,firstPhoto);
 page.showSlide(4);assert.equal(page.data.plates.away,'');
});
test('release packaging explicitly includes the gallery and rejects missing art',()=>{
 const {configureGallery}=require('../scripts/night-edition.cjs');
 const project={setting:{urlCheck:true},packOptions:{ignore:[],include:[]}};
 configureGallery(project,path.join(base,'src'));
 assert.ok(project.setting.urlCheck);
 assert.equal(project.setting.ignoreUploadUnusedFiles,false);
 for(const asset of paths)assert.ok(project.packOptions.include.some(x=>x.type==='file'&&x.value===asset.slice(1)),asset);
 assert.throws(()=>configureGallery(project,__dirname),/artwork/);
});
test('the shell, shared pages and application progress use dark chrome and useful empty states',()=>{
 const app=require('../src/app.json');
 assert.equal(app.window.navigationBarBackgroundColor,'#070809');assert.equal(app.window.navigationBarTextStyle,'white');
 assert.equal(app.window.backgroundColor,'#070809');assert.equal(app.tabBar.backgroundColor,'#070809');
 const {nightTemplate,nightStyles}=require('../scripts/night-edition.cjs');
 for(const name of ['application-detail','contract-plan','electronic-contracts','handover','legal','order-detail','profile','record','records','service','settings','sign']){
  const file='../miniprogram/src/pages/'+name+'/index.';
  const shared=read(file+'wxss');
  const css=nightStyles(shared,name);
  assert.doesNotMatch(css,/background(-color)?:\s*(?:#fff(?:fff)?|#f5f6f7|#fcc900|white)\b/i,name);
 }
 const w=nightTemplate(read('../miniprogram/src/pages/records/index.wxml'),'records');
 assert.match(w,/暂无账单/);assert.match(w,/暂无生效订阅记录/);assert.match(w,/主驾订单 · 审核与交付/);assert.match(w,/暂无合同文件/);
 assert.doesNotMatch(w,/相关业务发生后/);
 assert.match(read('src/pages/maincar-progress/index.wxml'),/浏览主驾车型/);
 assert.doesNotMatch(read('src/styles/luxury.wxss'),/#f6f4ef/);
});
