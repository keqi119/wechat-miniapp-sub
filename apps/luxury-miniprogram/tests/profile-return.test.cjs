const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {nightTemplate,profileController}=require('../scripts/night-edition.cjs');
const read=ext=>fs.readFileSync(path.resolve(__dirname,'../../miniprogram/src/pages/profile/index.'+ext),'utf8').replace(/\r\n/g,'\n');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function setup(verified=true){
 let page,documents=['terms','privacy'].map(type=>({type,id:type,version:1,content:type}));
 let account='member',block=null;
 const stats=[],links=[],opened=[],sent=[];
 const profile={name:'示例',revision:1,drivingYears:6,identity:verified?{verified:true,locked:true,name:'示例',maskedIdCardNo:'***'}:null,
  readiness:{identityPolicy:'PROVIDER_REQUIRED',readyForApplication:verified},
  files:{identityFront:{id:'sample',mimeType:'image/png'}}};
 const context=()=>({authenticated:!!account,customer:account?{id:account}:null,profile:null,consents:['terms','privacy'].map(documentId=>({documentId,version:1}))});
 const services={
  getContext:context,
  getLoginDocuments:async()=>documents,
  refreshContext:async()=>context(),
  getProfile:async()=>{if(block)await block;return profile;},
  getESignReadiness:async()=>({verified,realNameStatus:verified?'VERIFIED':'NOT_STARTED'}),
  getSigningConfig:async()=>({enabled:true,signProviderConfigured:true}),
  previewLegalDocument:d=>'/pages/legal/index?type='+d.type,
  openPrivateFile:async id=>opened.push(id),
  acceptConsents:()=>sent.push('consent'),startESignIdentity:()=>sent.push('identify'),
 };
 const modules={'../../services/index':services,'../../config':{storageKey:'example'},
  '../../utils/page':{go:url=>links.push(url)},'../../utils/handover-location':{initialLocationData:()=>({}),createLocationEditor:()=>({hide(){},dispose(){}})}};
 const js=typeof profileController==='function'?profileController(read('js')):read('js');
 vm.runInNewContext(js,{require:k=>modules[k],wx:{getStorageSync:()=>({token:account})},Page:def=>{page=def;},clearInterval});
 page.setData=(patch)=>{Object.assign(page.data,patch);stats.push({...page.data});};
 page.onLoad();
 return {page,stats,links,opened,sent,hold(){let release;block=new Promise(r=>release=r);return release;},
  changeVersion(){documents=documents.map(d=>({...d,version:2}));},logout(){account=null;},failRead(){services.getProfile=async()=>{throw Error('暂不可读');};}};
}

test('弱网重复查看证件和协议，旧请求完成时不会取消新一轮布局保护',async()=>{
 const {page:p,hold,stats,opened}=setup();
 await p.onShow();
 const open=async()=>{await p.openAttachment({currentTarget:{dataset:{id:'sample'}}});p.onHide();};
 await open();stats.length=0;
 const first=hold(),earlier=p.onShow();await tick();
 assert.equal(p.data.previewRefreshing,true);
 await open();
 const second=hold(),latest=p.onShow();await tick();
 first();await earlier;
 assert.equal(p.data.previewRefreshing,true);
 assert.equal(p.data.profileLoading,true);
 assert.equal(p.data.profile.identity.verified,true);
 second();await latest;
 assert.deepEqual(opened,['sample','sample']);
 assert.ok(stats.every(x=>!x.profileLoading&&!x.identityLoading||x.previewRefreshing));
 assert.equal(p.data.previewRefreshing,false);
});

for(const verified of [true,false]){
 for(const source of ['terms','privacy','attachment'])test('个人资料预览返回不插入占位行或收起原有内容 '+source+' '+verified,async()=>{
  const {page:p,stats,hold,links,opened,sent}=setup(verified);
  await p.onShow();
  assert.equal(p.data.identityVerified,verified);
  p.setData({dirty:true,drivingYears:'8',idCardNo:'sensitive-draft'});
  if(source==='attachment'){
   await p.openAttachment({currentTarget:{dataset:{id:'sample'}}});assert.deepEqual(opened,['sample']);
  }else{
   p.openLegal({currentTarget:{dataset:{type:source}}});assert.equal(links[0],'/pages/legal/index?type='+source);
  }
  p.onHide();stats.length=0;
  assert.equal(p.data.idCardNo,'');
  const unblock=hold(),loading=p.onShow();await tick();
  assert.equal(p.data.profileLoading,true);
  assert.equal(p.data.previewRefreshing,true);
  assert.equal(p.data.identityLoading,true);
  assert.equal(p.data.identityVerified,verified);
  assert.equal(!!p.data.profile?.identity?.verified,verified);
  assert.equal(p.data.drivingYears,'8');
  unblock();await loading;
  assert.ok(stats.every(x=>!x.profileLoading&&!x.identityLoading||x.previewRefreshing));
  assert.equal(p.data.previewRefreshing,false);assert.equal(p.data.drivingYears,'8');
  assert.equal(p.data.identityVerified,verified);assert.equal(p.data.consentCurrent,true);
  assert.deepEqual(sent,[]);
 });
}

test('重新读取当前协议，发布版本变化后清除同意；切换会话丢弃旧资料',async()=>{
 const {page:p,changeVersion,logout}=setup();
 await p.onShow();
 p.setData({termsAccepted:true,privacyAccepted:true});
 p.openLegal({currentTarget:{dataset:{type:'terms'}}});p.onHide();changeVersion();await p.onShow();
 assert.equal(p.data.consentCurrent,false);assert.equal(p.data.termsAccepted,false);
 assert.equal(p.data.privacyAccepted,false);assert.equal(p.data.legalDocuments[0].version,2);
 assert.throws(()=>p.consentSnapshot());
 p.openLegal({currentTarget:{dataset:{type:'privacy'}}});p.onHide();logout();await p.onShow();
 assert.equal(p.data.authenticated,false);assert.equal(p.data.profile,null);
 assert.equal(p.data.maskedIdCardNo,'');assert.equal(p.data.name,'');assert.equal(p.data.previewRefreshing,false);
});

test('普通返回、读取失败与旧请求晚到，不能让新页面永久处于预览恢复态',async()=>{
 const {page:p,stats,hold,logout}=setup();
 await p.onShow();p.onHide();stats.length=0;await p.onShow();
 assert.ok(stats.some(x=>x.profileLoading&&!x.previewRefreshing));
 await p.openAttachment({currentTarget:{dataset:{id:'sample'}}});p.onHide();const unblock=hold(),old=p.onShow();await tick();
 logout();await p.refresh();unblock();await old;
 assert.equal(p.data.authenticated,false);assert.equal(p.data.previewRefreshing,false);
 assert.equal(p.data.profile,null);assert.equal(p.data.name,'');
 const retry=setup();await retry.page.onShow();retry.page.openLegal({currentTarget:{dataset:{type:'terms'}}});
 retry.page.onHide();retry.failRead();await retry.page.onShow();
 assert.equal(retry.page.data.profileError,'暂不可读');assert.equal(retry.page.data.previewRefreshing,false);
});

test('资料回读时被临时禁用的文字入口和未上传的证件行不带微信默认白底',()=>{
 const css=fs.readFileSync(path.resolve(__dirname,'../scripts/night-profile.wxss'),'utf8');
 assert.match(css,/\.profile-page button\.text-button\[disabled\]\{background-color:transparent/);
 assert.match(css,/\.profile-page button\.document-label\[disabled\]\{opacity:1/);
});

test('预览时已存在的登录、实名与资料结构保持占位，敏感操作仍受读取状态约束',()=>{
 const xml=nightTemplate(read('wxml'),'profile');
 assert.match(xml,/profileLoading && !previewRefreshing/);
 assert.match(xml,/!legalDocumentsReady && !previewRefreshing/);
 assert.match(xml,/!identityLoading \|\| previewRefreshing/);
 assert.match(xml,/bindtap="verifyIdentity" disabled="{{busy \|\| identityLoading/);
 assert.match(xml,/bindtap="queryIdentity" disabled="{{busy \|\| identityLoading/);
});
