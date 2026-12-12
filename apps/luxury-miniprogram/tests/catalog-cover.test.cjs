const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../src',name),'utf8');

test('each product card and corresponding detail binds its own cover',()=>{
 for(const [page,row] of [['home','item'],['catalog','item'],['scene-booking','entry']]){
  const dir='pages/'+page+'/index';
  const config=JSON.parse(read(dir+'.json'));
  assert.equal(config.usingComponents['vehicle-stage'],'/components/vehicle-stage/index');
  assert.ok(read(dir+'.wxml').includes(`models="{{${row}.models}}"`),page);
 }
});

test('a failed image has a neutral fallback and stale failures cannot hide a new cover',()=>{
 let component;
 vm.runInNewContext(read('components/model-cover/index.js'),{Component:definition=>{component=definition;}});
 const first='https://api.evsub.ndacar.com/api/public/media/first';
 const next='https://api.evsub.ndacar.com/api/public/media/next';
 const instance={data:{...component.data,imageUrl:first},setData(values){Object.assign(this.data,values);}};
 const fail=imageUrl=>component.methods.coverFailed.call(instance,{currentTarget:{dataset:{imageUrl}}});
 fail(first);
 assert.equal(instance.data.failedUrl,first);
 instance.data.imageUrl=next;
 component.observers.imageUrl.call(instance);
 fail(first);
 assert.equal(instance.data.failedUrl,'');
 fail(next);
 assert.equal(instance.data.failedUrl,next);
 const template=read('components/model-cover/index.wxml');
 assert.match(template,/imageUrl && failedUrl !== imageUrl/);
 assert.match(template,/binderror="coverFailed"/);
 assert.match(template,/车型参考图/);
 assert.match(template,/暂无车型照片/);
});

test('main-car detail uses official model presentations in compact tiles for each allowed scene model',()=>{
 const page=read('pages/maincar-detail/index.wxml');
 assert.match(page,/wx:for="{{entry\.sceneModelCards}}" wx:key="id"/);
 assert.match(page,/<vehicle-stage models="{{item\.presentationModels}}" compact="{{true}}"\/>/);
 assert.match(page,/{{item\.label}}/);
 assert.match(page,/{{item\.yearText}}/);
 assert.match(page,/wx:else[^>]*>{{entry\.sceneScopeText}}/);
 const template=read('components/model-cover/index.wxml');
 assert.match(template,/model-cover--thumbnail/);
 assert.match(template,/wx:if="{{!thumbnail}}"[^>]*>车型参考图/);
 assert.match(read('components/model-cover/index.wxss'),/\.model-cover--thumbnail\s*\{[^}]*height:\s*92rpx/);
});
