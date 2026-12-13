// Only transform the luxury client's build output. The other mini program keeps its own palette.
const fs=require('node:fs'),path=require('node:path');
const stories=require('../src/services/drive-stories');
const edits=Object.values(stories).flatMap(s=>[s.detail,s.away?.photo]).filter(Boolean);
function omitSourcePlate(file){
 return path.extname(file)==='.webp'&&path.basename(path.dirname(file))==='drive'&&edits.includes('/assets/drive/'+path.basename(file,'.webp')+'.jpg');
}
function configureGallery(project,root){
 const files=new Set([...edits,...Object.values(stories).map(s=>s.cover),'/assets/drive/mystery.webp',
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
function nightTemplate(s,name){
 s=s.replace(/\r\n/g,'\n');
 if(name==='profile'){
  const title='<view class="title">{{authenticated ? \'个人资料\' : \'登录账户\'}}</view>';
  s=replaceOnce(s,title,head('/assets/drive/coast.jpg','<view class="edition-caption">{{authenticated ? \'身份与证件\' : \'登录账户\'}}</view>'));
 }
 if(name==='records'){
  const signing='<button wx:if="{{type === \'contracts\'}}" class="secondary" bindtap="openElectronicContracts">电子合同 / 签署与历史</button>';
  s=replaceOnce(s,signing,'');
  s=replaceOnce(s,'<view class="eyebrow">{{type === \'addons\' ? \'订阅加购\' : \'我的记录\'}}</view>','');
  s=replaceOnce(s,'<view class="title">{{title}}</view>',`<view class="record-lead {{items.length || type === 'addons' || usage || swap ? 'compact' : ''}}">
    ${head("{{type === 'contracts' ? '/assets/drive/stitch.jpg' : type === 'bills' ? '/assets/drive/cabin.jpg' : '/assets/drive/pass.jpg'}}")}
    <button wx:if="{{type === 'contracts'}}" class="signing-link" bindtap="openElectronicContracts"><text>电子合同 · 签署与历史</text><text aria-hidden="true">↗</text></button>
  </view>`);
  s=replaceOnce(s,`<view class="section-title">暂无{{title}}</view>
    <view class="muted">相关业务发生后，记录会出现在这里。</view>
    <button class="secondary" bindtap="openMine">返回我的</button>`,`<view class="ledger-empty">
      <view class="ledger-title">{{type === 'orders' ? '暂无订阅与订单' : type === 'contracts' ? '暂无合同文件' : type === 'bills' ? '暂无账单' : '暂无' + title}}</view>
      <view class="muted">{{type === 'orders' ? '订阅确认后，可在这里查看订单和交车安排。' : type === 'contracts' ? '合同归档后可在这里查看。待签文件请前往电子合同。' : type === 'bills' ? '出账后，可在这里核对费用和付款状态。' : '有新记录时，会显示在这里。'}}</view>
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
function applyNight(root,pages){
 const apply=(file,fn)=>{const f=path.join(root,file);fs.writeFileSync(f,fn(fs.readFileSync(f,'utf8')))};
 apply('app.wxss',s=>nightStyles(s,'app')+fs.readFileSync(path.join(__dirname,'night-shared.wxss'),'utf8'));
 for(const name of pages){
  const file='pages/'+name+'/index.';
  apply(file+'wxss',s=>nightStyles(s,name));
  apply(file+'wxml',s=>nightTemplate(s,name));
 }
}
module.exports={applyNight,nightStyles,nightTemplate,configureGallery,omitSourcePlate};
