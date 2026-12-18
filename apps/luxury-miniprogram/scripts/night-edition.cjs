// Only transform the luxury client's build output. The other mini program keeps its own palette.
const fs=require('node:fs'),path=require('node:path');
const stories=require('../src/services/drive-stories');
const edits=Object.values(stories).flatMap(s=>[s.cover,s.detail,s.away?.photo]).concat('/assets/drive/mystery.jpg').filter(Boolean);
function omitSourcePlate(file){
 return path.extname(file)==='.webp'&&path.basename(path.dirname(file))==='drive'&&edits.includes('/assets/drive/'+path.basename(file,'.webp')+'.jpg');
}
function configureGallery(project,root){
 const files=new Set([...edits,
  '/assets/drive/cabin.jpg','/assets/drive/pass.jpg','/assets/drive/coast.jpg']);
 const included=[];
 for(const relative of files){
  if(!/^\/assets\/drive\/[a-z]+\.(webp|jpg)$/.test(relative))throw Error('Unsafe artwork path');
  const file=path.join(root,relative);
  if(!fs.existsSync(file))throw Error('Missing artwork '+relative);
  const b=fs.readFileSync(file);
  if(b.length<1024||(file.endsWith('.jpg')?b.readUInt16BE(0)!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9:b.toString('ascii',8,12)!=='WEBP'))
   throw Error('Invalid artwork '+relative);
  included.push({type:'file',value:relative.slice(1)});
 }
 // These live local paths are bound via data, not literal references in the WXML.
 project.setting.ignoreUploadUnusedFiles=false;
 project.setting.ignoreDevUnusedFiles=false;
 project.packOptions={...project.packOptions,include:[...project.packOptions.include,...included]};
}
function replaceOnce(s,needle,repl){
 if(!s.includes(needle)||s.indexOf(needle)!==s.lastIndexOf(needle))throw Error('Shared layout changed: '+needle.slice(0,39));
 return s.replace(needle,()=>repl);
}
const head=(asset,inside='')=>`<view class="edition-lead"><image aria-hidden="true" class="edition-image" src="${asset}" mode="aspectFill"/><view class="edition-shade"></view>${inside}</view>`;
// Keep the original authentication, consent-version, save and identity reads.
// A reader/attachment preserves the page generation. On that path, avoid
// replacing the populated form with an incomplete context or a loading row.
function profileController(source){
 let s=source.replace(/\r\n/g,'\n');
 s=replaceOnce(s,'onShow() { this._hidden=false;return this.refresh(); }',
  'onShow() { const returning=this._hidden;this._hidden=false;return this.refresh(returning); }');
 s=replaceOnce(s,'async refresh() {','async refresh(returning=false) {');
 s=replaceOnce(s,'    this._readinessSession = stamp;',`    const steady=returning===true && !!this._legalDocumentsSession &&
      this.isCurrentSession(this._legalDocumentsSession) && context.authenticated===this.data.authenticated &&
      (this.data.previewRefreshing===true ||
       (this.data.legalDocumentsReady && !this.data.profileLoading && !this.data.identityLoading));
    this._readinessSession = stamp;`);
 s=replaceOnce(s,'authenticated: context.authenticated, profile: classifiedProfile(context.profile), error:',
  'previewRefreshing: steady, ...(steady?{}:{authenticated: context.authenticated, profile: classifiedProfile(context.profile)}), error:');
 s=replaceOnce(s,'authenticated: updated.authenticated, profile: classifiedProfile(updated.profile), consentCurrent:',
  '...(steady && updated.authenticated===this.data.authenticated?{}:{authenticated: updated.authenticated, profile: classifiedProfile(updated.profile)}), consentCurrent:');
 s=replaceOnce(s,'    const error=patch.error||patch.profileError;',
  `    if ((patch.previewRefreshing ?? this.data.previewRefreshing) && patch.identityLoading && !patch.identityError) delete patch.identityStatusText;
    const error=patch.error||patch.profileError;`);
 s=replaceOnce(s,'      // A 401 may clear storage',
  `      if (!this._disposed && this._refreshRevision === revision && this.data.previewRefreshing) this.setData({previewRefreshing:false});
      // A 401 may clear storage`);
 s=replaceOnce(s,'async verifyIdentity(){','async verifyIdentity(){\n    if(this.data.identityLoading||!this.data.legalDocumentsReady)return;');
 return s;
}
function profileTemplate(s){
 const edits=[
  ['wx:if="{{profileLoading}}" class="muted small"','wx:if="{{profileLoading && !previewRefreshing}}" class="muted small"'],
  ['wx:if="{{!legalDocumentsReady}}" class="login-hint','wx:if="{{!legalDocumentsReady && !previewRefreshing}}" class="login-hint'],
  ['!identityVerified && !identityLoading}}','!identityVerified && (!identityLoading || previewRefreshing)}}'],
  ["{{identityLoading ? '正在读取…'","{{identityLoading && !previewRefreshing ? '正在读取…'"],
  ['wx:if="{{!identityLoading && identityPolicy','wx:if="{{(!identityLoading || previewRefreshing) && identityPolicy'],
  ['wx:elif="{{identityLoading}}" class="muted small"','wx:elif="{{identityLoading && !previewRefreshing}}" class="muted small"'],
  ["{{identityLoading ? '加载中'","{{identityLoading && !previewRefreshing ? '加载中'"],
  ["<block wx:if=\"{{identityPolicy !== 'MANUAL_REVIEW' && !identityLoading}}", "<block wx:if=\"{{identityPolicy !== 'MANUAL_REVIEW' && (!identityLoading || previewRefreshing)}}"],
  ['data-field="idCardNo" bindinput="input" disabled="{{busy || profileLoading}}"','data-field="idCardNo" bindinput="input" disabled="{{busy || identityLoading || profileLoading}}"'],
  ['checked="{{identityAccepted}}" disabled="{{busy}}"','checked="{{identityAccepted}}" disabled="{{busy || identityLoading}}"'],
  ['bindtap="verifyIdentity" disabled="{{busy || dirty','bindtap="verifyIdentity" disabled="{{busy || identityLoading || dirty'],
 ];
 for(const [before,after] of edits)s=replaceOnce(s,before,after);
 return s.replaceAll('bindtap="queryIdentity" disabled="{{busy}}"','bindtap="queryIdentity" disabled="{{busy || identityLoading}}"');
}
function nightTemplate(s,name){
 s=s.replace(/\r\n/g,'\n');
 if(name==='profile'){
  s=profileTemplate(s);
  const title='<view class="title">{{authenticated ? \'个人资料\' : \'登录账户\'}}</view>';
  s=replaceOnce(s,title,head('/assets/drive/coast.jpg','<view class="edition-caption">{{authenticated ? \'身份与证件\' : \'登录账户\'}}</view>'));
 }
 if(name==='records'){
  const signing='<button wx:if="{{type === \'contracts\'}}" class="secondary" bindtap="openElectronicContracts">电子合同 / 签署与历史</button>';
  s=replaceOnce(s,signing,'');
  s=replaceOnce(s,'<view class="eyebrow">{{type === \'addons\' ? \'订阅加购\' : \'我的记录\'}}</view>','');
  s=replaceOnce(s,'<view class="title">{{title}}</view>',`<view class="record-lead {{items.length || type === 'addons' || usage || swap ? 'compact' : ''}}">
    ${head("{{type === 'contracts' ? '/assets/drive/stitch.jpg' : type === 'bills' ? '/assets/drive/cabin.jpg' : '/assets/drive/pass.jpg'}}")}
    <button wx:if="{{type === 'orders'}}" class="signing-link" bindtap="directOrders"><text>主驾订单 · 审核与交付</text><text aria-hidden="true">↗</text></button>
    <button wx:if="{{type === 'contracts'}}" class="signing-link" bindtap="openElectronicContracts"><text>电子合同 · 签署与历史</text><text aria-hidden="true">↗</text></button>
  </view>`);
  s=replaceOnce(s,`<view class="section-title">暂无{{title}}</view>
    <view class="muted">相关业务发生后，记录会出现在这里。</view>
    <button class="secondary" bindtap="openMine">返回我的</button>`,`<view class="ledger-empty">
      <view class="ledger-title">{{type === 'orders' ? '暂无生效订阅记录' : type === 'contracts' ? '暂无合同文件' : type === 'bills' ? '暂无账单' : '暂无' + title}}</view>
      <view class="muted">{{type === 'orders' ? '待审核、补件和签约进度请在「主驾订单」查看。' : type === 'contracts' ? '合同归档后可在这里查看。待签文件请前往电子合同。' : type === 'bills' ? '出账后，可在这里核对费用和付款状态。' : '有新记录时，会显示在这里。'}}</view>
      <button class="secondary" bindtap="openMine">返回我的</button>
    </view>`);
 }
 return s.replace(/(\bcolor=")#[a-f0-9]{6}(")/gi,'$1#26292b$2');
}
// Preserve all responsive and transactional layouts. Recolour the shared source tokens
// per CSS property so a border and a text label never inherit the same value.
function nightStyles(source,name){
 const ink='#f6f5f2',quiet='#bec3c8',accent='#e7cda3';
 const css=source.replace(/(\b[\w-]+\s*:\s*[^{};]*)/g,(rule)=>{
  const prop=rule.split(':')[0].trim();
  if(!/^(?:color|border(?:-[\w-]+)?|background(?:-color)?|box-shadow|outline)$/.test(prop))return rule;
  return rule.replace(/rgba\([^)]+\)|#[\da-f]{8}\b|#[\da-f]{6}\b|#[\da-f]{3}\b|\bwhite\b|\bblack\b/gi,value=>{
   const token=value.toLowerCase();
   if(token.startsWith('rgba'))return /^rgba\(\s*255/.test(token)?'rgba(14,16,18,.95)':value;
   if(token==='#23181580')return 'rgba(0,0,0,.72)';
   const gold=/^#(?:fcc900|ffc900|ffe477|ffdb55|d9a400|d7c991|f7c600|715300|725c26|625536|62553a|783c1b|51462e)$/.test(token);
   if(prop==='color'){
    if(gold)return accent;
    if(token==='#a53c24'||token==='#926758')return '#ffb19f';
    return /^(?:#231815|#231f17|#4b4743|#fff(?:fff)?|#fffdf5|black|white)$/.test(token)?ink:quiet;
   }
   if(prop.startsWith('border')||prop==='outline')return gold?accent:'#363a3f';
   if(prop==='box-shadow')return 'transparent';
   if(gold||/^#fff(?:2bd|5c2|5cf|6ce|6d8|9e6)$/.test(token))return '#352f26';
   if(token==='#231815'||token==='#231f17')return '#2a2e32';
   if(token==='#f5f6f7')return '#070809';
   if(/^#(?:e[0-9a-f]{5}|d[0-9a-f]{5}|cccac7)$/.test(token))return '#303338';
   return '#141619';
  });
 });
 const extra=['profile','records'].includes(name)?fs.readFileSync(path.join(__dirname,'night-'+name+'.wxss'),'utf8'):'';
 return css+'\n'+extra;
}
// The three subscriptions share history templates. Only the luxury bundle
// routes a direct order's first two receivables to the joint payment screen.
function directNavigation(source,name){
 let s=source.replace(/\r\n/g,'\n');
 const orderId=/^MC[0-9]{8}[A-F0-9]{16}$/;
 if(name==='records'){
  return replaceOnce(s,'  openRecord(e) {',`  directOrders(){go('/pages/direct/order/index');},
  openRecord(e) {
    const key=e.currentTarget.dataset.id;
    if(this.data.type==='orders'&&${orderId}.test(key))return go('/pages/direct/order/index?id='+encodeURIComponent(key));`);
 }
 if(name==='record'){
  const predicate=`function directInitial(row){
  return ${orderId}.test(row.orderId)&&((row.billType==='SUBSCRIPTION'&&row.sequence===1)||(row.billType==='DEPOSIT'&&row.sequence===0));
}
`;
  s=replaceOnce(s,"if(this.data.type==='bills')record.billDetails=billDetails(record);",`if(this.data.type==='bills'){
        record.billDetails=billDetails(record);
        if(directInitial(record))record.actions=(record.actions||[]).map(a=>a.id==='pay'?{...a,label:'首期合计支付'}:a);
      }`);
  return predicate+replaceOnce(s,'    if(!same()){clear();return;}\n    this.setData({ busy: true, message: \'\' });',`    if(!same()){clear();return;}
    if(action.id==='pay'&&recordType==='bills'&&directInitial(this.data.record))
      return go('/pages/direct/order/index?id='+encodeURIComponent(this.data.record.orderId));
    this.setData({ busy: true, message: '' });`);
 }
 return s;
}
function applyNight(root,pages){
 const apply=(file,fn)=>{const f=path.join(root,file);fs.writeFileSync(f,fn(fs.readFileSync(f,'utf8')))};
 apply('app.wxss',s=>nightStyles(s,'app')+fs.readFileSync(path.join(__dirname,'night-shared.wxss'),'utf8'));
 for(const name of pages){
  const file='pages/'+name+'/index.';
  if(['record','records'].includes(name))apply(file+'js',s=>directNavigation(s,name));
  if(name==='profile')apply(file+'js',profileController);
  apply(file+'wxss',s=>nightStyles(s,name));
  apply(file+'wxml',s=>nightTemplate(s,name));
 }
}
module.exports={directNavigation,applyNight,nightStyles,nightTemplate,configureGallery,omitSourcePlate,profileController};
