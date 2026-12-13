const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const read=rel=>fs.readFileSync(path.join(__dirname,rel),'utf8');

test('luxury notices match the registration drafts and explicitly separate eligibility and guarantee',()=>{
  const {notice}=require('../src/services/luxury-notice');
  const docs=JSON.parse(read('../../api/src/luxury-maincar/application-notices.json'));
  assert.equal(notice.type,'luxury-application');
  assert.deepEqual(notice,docs.application);
  assert.match(notice.content,/履约保证金.*单独/);
  assert.match(notice.content,/一次性.*全部履约保证金.*不予返还/);
  assert.match(notice.content,/30 天/);
  assert.match(notice.content,/实际收车/);
  assert.match(notice.content,/12 个月/);
  assert.match(notice.content,/最低.*3 个月/);
  assert.doesNotMatch(JSON.stringify(docs),/750|免押|倍月费|押金|严重违约金|两个签约月费/);
  assert.match(docs.credit.content,/单独.*同意/);
});
test('legal deep links never open generic EV application or credit rules, while historic previews remain exact',async()=>{
  const {notice}=require('../src/services/luxury-notice');
  const types=[];
  const services={getLegal:async type=>{types.push(type);return {...notice,type,id:'a',version:4,status:'PUBLISHED',confirmedAt:'2026-12-13T00:00:00Z'};},
    getLegalPreview:token=>({id:token,version:1,title:'历史文件',content:'历史正文'})};
  let page;
  vm.runInNewContext(read('../src/pages/legal/index.js'),{
    require:id=>id.endsWith('luxury-notice')?require('../src/services/luxury-notice'):id.endsWith('index')?services:{load:async(p,read)=>Object.assign(p.data,await read())},
    Page:p=>{page=p;},wx:{setNavigationBarTitle(){}},
  });
  await page.onLoad({luxuryNoticePreview:'1'});assert.match(page.data.intro,/预览/);assert.equal(types.length,0);
  assert.match(page.data.paragraphs.join(''),/履约保证金/);
  await page.onLoad({type:'application'});await page.onLoad({type:'credit-verification'});
  assert.deepEqual(types,['luxury-application','luxury-credit-verification']);
  await page.onLoad({preview:'owner-scoped'});assert.deepEqual([...page.data.paragraphs],['历史正文']);
});
test('the offer itself links to the notice when no stock or pricing is available',async()=>{
  const {notice}=require('../src/services/luxury-notice');
  assert.match(read('../src/pages/maincar-detail/index.wxml'),/bindtap="openNotice"/);
  const service={getLegal:async t=>{assert.equal(t,notice.type);throw Object.assign(Error('须知未发布'),{statusCode:404,code:'NOT_FOUND'});}};
  let page;
  vm.runInNewContext(read('../src/pages/legal/index.js'),{
    require:id=>id.endsWith('luxury-notice')?require('../src/services/luxury-notice'):id.endsWith('index')?service:{load:async(p,read)=>Object.assign(p.data,await read())},
    Page:p=>{page=p;},wx:{setNavigationBarTitle(){}},
  });
  await page.onLoad({type:'luxury-application'});
  assert.match(page.data.intro,/预览/);
  assert.equal(page.data.chapters.map(ch=>ch.heading+'\n'+ch.body).join('\n\n'),notice.content);
});
test('the shared API can only authorize the product-specific credit document',()=>{
  const {patchLuxuryCreditApi}=require('../scripts/application-detail.cjs');
  const api=patchLuxuryCreditApi(read('../../miniprogram/src/services/api.js'));
  assert.match(api,/raw.type === 'luxury-credit-verification'/);
  assert.doesNotMatch(api,/raw.type === 'credit-verification'|押金0元|押金为最终方案中/);
});
test('no score table, deposit multiplier or generic consent remains on application surfaces',()=>{
  const dir='../../miniprogram/src/pages/application-detail/index.';
  const {template}=require('../scripts/application-detail.cjs').patchApplicationDetail(read(dir+'js'),read(dir+'wxml'));
  assert.doesNotMatch(template,/750分|650分|确定押金|免押|押金规则|押金依据/);
  assert.match(template,/履约保证金/);
  for(const key of ['maincar-application','blind-box-apply','luxury-apply','maincar-detail']){
    const source=read('../src/pages/'+key+'/index.js')+read('../src/pages/'+key+'/index.wxml');
    assert.doesNotMatch(source,/getLegal\(['"]application|两个月费|两个锁定月费|免押|押金/);
  }
  assert.match(read('../src/pages/maincar-detail/index.wxml'),/item.depositText/);
});
