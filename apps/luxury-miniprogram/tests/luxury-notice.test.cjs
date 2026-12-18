const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const read=rel=>fs.readFileSync(path.join(__dirname,rel),'utf8');

test('luxury notices match the registration drafts and explicitly separate eligibility and guarantee',()=>{
  const {notice}=require('../src/services/luxury-notice');
  const docs=JSON.parse(read('../../api/src/luxury-maincar/application-notices.json'));
  assert.equal(notice.type,'luxury-application');
  assert.deepEqual(notice,docs.application);
  assert.equal(require('node:crypto').createHash('sha256').update(notice.content).digest('hex'),'391fe38bdd81a1e495f6c5b7b7e49afdf266f1e5f4d6fce82c547e8749ca82eb');
  assert.match(notice.content,/履约保证金与订阅费分别核算/);
  assert.match(notice.content,/一次性.*全部履约保证金.*不予返还/);
  assert.match(notice.content,/信用核验不改变履约保证金金额/);
  assert.match(notice.content,/首次启用主驾.*合格可用档期.*申请当日.*不受.*提前3个工作日.*提前7个自然日/);
  assert.match(notice.content,/暂停后恢复或再次启用主驾、申请场景换用.*提前3个工作日.*提前7个自然日/);
  assert.match(notice.content,/提交申请不收费，不构成签约、锁车或交付承诺/);
  assert.match(notice.content,/30日/);assert.match(notice.content,/实际收回车辆/);
  assert.match(notice.content,/12个月/);assert.match(notice.content,/最低付费承诺均为三个月/);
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
