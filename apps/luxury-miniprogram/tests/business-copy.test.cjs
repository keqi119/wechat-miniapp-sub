const fs=require('node:fs'),path=require('node:path'),test=require('node:test'),assert=require('node:assert/strict');
test('四个标签及场景流程使用本应用页面，保留真实合同、交接、资金入口',()=>{
 const app=require('../src/app.json'),base=path.join(__dirname,'../src/pages');
 assert.deepEqual(app.tabBar.list.map(v=>v.text),['主驾','场景','用车','我的']);
 for(const n of ['catalog','scene-booking','scene-order','return-guarantee','use']){
  assert.ok(app.pages.includes('pages/'+n+'/index'));
  const xml=fs.readFileSync(path.join(base,n,'index.wxml'),'utf8');
  assert.doesNotMatch(xml,/月度清零|换车次数|月里程清零|等待主驾再交付/);
 }
 const src=fs.readFileSync(path.join(base,'scene-order/index.js'),'utf8');
 assert.match(src,/electronic-contracts\/index\?orderId=/);
 assert.match(src,/record\/index\?type=orders&id=/);
});
