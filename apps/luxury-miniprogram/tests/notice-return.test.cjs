const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {patchPrivacy}=require('../scripts/order-pages.cjs');
const read=p=>fs.readFileSync(path.resolve(__dirname,p),'utf8');
const base='../src/pages/maincar-application/index.';
const notice=require('../src/services/luxury-notice');

function visit(published){
 let page,session={token:'active',customer:{id:'self'}},posts=0;
 const mod={exports:{}},links=[],frames=[];
 const wx={getStorageSync:()=>session};
 vm.runInNewContext(patchPrivacy(read('../../miniprogram/src/utils/page.js')),{module:mod,require:()=>({storageKey:'test'}),wx});
 const legal={id:'n',title:'申请须知',confirmedAt:'2026-12-01T00:00:00Z',version:1,content:'甲',type:'luxury-application',status:'PUBLISHED'};
 const offer={id:'card',segmented:true,canApply:true,monthlyApplication:true,snapshotHash:'f'.repeat(64),
  termMonthlyFees:{3:300000,6:280000,12:250000},termPrices:[3,6,12].map(months=>({months,monthlyFeeText:'月费'+months,depositText:'保证金'+months}))};
 const api={getContext:()=>({authenticated:!!session}),mainCarPending:()=>null,getMainCarOffer:async()=>offer,
  getLegal:async()=>{if(published)return legal;throw Object.assign(Error('预览'),{statusCode:404,code:'NOT_FOUND'});},
  previewLegalDocument:()=>'/pages/legal/index?preview=frozen',submitMainCar:async()=>{posts++;}};
 vm.runInNewContext(read(base+'js'),{Page:p=>{page=p;},require:id=>id.endsWith('luxury-notice')?notice:
  id.endsWith('utils/page')?{...mod.exports,go:url=>links.push(url)}:api});
 page.setData=patch=>{Object.assign(page.data,patch);frames.push({...page.data});};
 page.onLoad({id:'card'});
 return {page,offer,legal,links,api,frames,posts:()=>posts,logout(){session=null;}};
}
const choose=(p,months)=>p.chooseMonths({currentTarget:{dataset:{months}}});
test('周期单选只由所选月数控制高亮，返回核验不触发微信原生按钮的 disabled 底色',()=>{
 const wxml=read(base+'wxml'),wxss=read(base+'wxss');
 const head=wxml.match(/<\w+\b[^>]*bindtap="chooseMonths"[^>]*>/)?.[0]||'';
 assert.match(head,/^<view\s/);
 assert.match(head,/aria-role="radio"/);
 assert.match(head,/aria-checked="{{subscriptionMonths === item}}"/);
 assert.match(head,/aria-disabled="{{busy}}"/);
 assert.doesNotMatch(head,/\sdisabled=|class="[^"]*busy/);
 assert.doesNotMatch(wxss,/\.period\[disabled\]/);
 assert.match(wxss,/\.period\s*{[^}]*background:\s*#111315/);
 assert.match(wxss,/\.period\.selected\s*{[^}]*background:\s*#f7f7f5/);
});
for(const published of [false,true])test('返回'+(published?'正式须知':'须知预览')+'保持周期与日期，延迟核验期间拦截改选与提交',async()=>{
 const h=visit(published),p=h.page;
 await p.onShow();
 for(const months of [3,6,12]){
  choose(p,months);p.choose({detail:{value:'2027-01-03'}});p.accept({detail:{value:['yes']}});
  p.openLegal();assert.equal(h.links.at(-1),published?'/pages/legal/index?preview=frozen':'/pages/legal/index?luxuryNoticePreview=1');
  let release;h.api.getMainCarOffer=()=>new Promise(ok=>{release=()=>ok(h.offer);});
  h.frames.length=0;
  const refresh=p.onShow();assert.equal(p.data.busy,true);
  choose(p,months===3?6:3);p.choose({detail:{value:'2027-02-04'}});await p.submit();
  assert.equal(h.posts(),0);release();await refresh;
  assert.equal(p.data.busy,false);
  for(const frame of h.frames){
   assert.equal(frame.loading,false);assert.equal(frame.entry.id,'card');
   assert.equal(frame.subscriptionMonths,months);assert.equal(frame.requestedStartDate,'2027-01-03');
   assert.equal(frame.firstMonthRentFen,h.offer.termMonthlyFees[months]);assert.equal(frame.rentText,'月费'+months);
   assert.equal(frame.guaranteeText,'保证金'+months);assert.equal(frame.accepted,published);
  }
 }
 h.api.getMainCarOffer=async()=>h.offer;h.api.getLegal=async()=>({...h.legal,content:'乙'});
 await p.onShow();assert.equal(p.data.accepted,false);
 h.logout();await p.onShow();assert.equal(p.data.subscriptionMonths,3);assert.equal(p.data.requestedStartDate,'');
});
