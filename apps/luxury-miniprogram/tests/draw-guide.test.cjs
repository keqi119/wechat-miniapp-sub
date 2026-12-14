const test=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'../src');
function page(pathname,services={}){
 let p;
 const routes=[],sandbox={Page:v=>p=v,require:id=>id.endsWith('/services/index')?services:{
  load:async(rec,read)=>{const data=await read();rec.setData({...data,loading:false,error:''});},go:url=>routes.push(url)}};
 vm.runInNewContext(fs.readFileSync(path.join(root,pathname,'index.js'),'utf8'),sandbox);
 p.setData=state=>Object.assign(p.data,state);
 return {p,routes};
}
test('the guide is available without an active catalogue or order and does not simulate an application',async()=>{
 let n=0;
 const {p,routes}=page('pages/blind-box-showroom',{getBlindBoxPackages:async()=>{
  n++;throw Object.assign(Error('unopened'),{statusCode:404});}});
 await p.onShow();assert.equal(p.data.unopened,true);
 p.openGuide();assert.deepEqual(routes,['/exchange/guide/index']);
 p.open({currentTarget:{dataset:{id:'unknown'}}});assert.equal(routes.length,1);
 const source=fs.readFileSync(path.join(root,'pages/blind-box-showroom/index.wxml'),'utf8');
 assert.match(source,/bindtap="openGuide"/);assert.match(source,/暂未开放/);
 assert.equal(n,1);
});
test('normal rotation, designation and retention stay separate and cannot create a transaction',()=>{
 const {p,routes}=page('exchange/guide');
 const select=key=>p.choose({currentTarget:{dataset:{key}}});
 assert.equal(p.data.article.key,'rotate');select('retain');assert.equal(p.data.article.key,'retain');
 select('submit');assert.equal(p.data.article.key,'retain');select('specify');assert.equal(p.data.article.key,'specify');
 const seen=new Set();
 for(const key of ['rotate','specify','retain']){
  select(key);const row=p.data.article;
  assert.ok(fs.existsSync(path.join(root,row.photo)));seen.add(row.photo);
  const copy=JSON.stringify(row);
  if(key==='rotate'){assert.match(copy,/720/);assert.match(copy,/72 小时/);assert.match(copy,/首次.*免费/);assert.doesNotMatch(copy,/999|800/);}
  if(key==='specify'){assert.match(copy,/3.*14/);assert.match(copy,/999/);assert.match(copy,/800/);assert.match(copy,/3,797/);}
  if(key==='retain'){assert.match(copy,/分钟/);assert.match(copy,/83.25/);assert.match(copy,/确认/);assert.doesNotMatch(copy,/800/);}
 }
 assert.equal(seen.size,3);assert.deepEqual(routes,[]);
 const source=fs.readFileSync(path.join(root,'exchange/guide/index.js'),'utf8');
 assert.doesNotMatch(source,/requestPayment|wx\.request|require\(['"].*services/);
});
