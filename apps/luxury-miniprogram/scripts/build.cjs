const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {applyNight,configureGallery,omitSourcePlate}=require('./night-edition.cjs');
const {validateConfig}=require('./config.cjs');
const ROOT=path.resolve(__dirname,'..'),BASE=path.resolve(ROOT,'../miniprogram');
function files(root){return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(root,e.name)).map(f=>e.name+'/'+f):[e.name]);}
function build(options={}){
 const config=validateConfig(options),output=path.join(ROOT,'.artifacts',options.reviewMedia?'design-review':'production');
 // Output is fixed inside this package; validate before touching generated content.
 if(!path.resolve(output).startsWith(path.resolve(ROOT,'.artifacts')+path.sep))throw Error('Invalid output boundary');
 fs.mkdirSync(output,{recursive:true});for(const entry of fs.readdirSync(output))fs.rmSync(path.join(output,entry),{recursive:true,force:true});
 const destination=path.join(output,'src');
 const sharedPages=['application-detail','contract-plan','electronic-contracts','handover','legal','order-detail','profile','record','records','service','settings','sign'];
 // Shared service modules form the dependency closure of authentication, signing, records and handover.
 const sharedServices=['addons','advertising-copy','api','contract-plan','mileage-pack-payment','native-face-bridge','native-signing','native-signing-policy','order-changes','order-renewals','paid-swap','swap','swap-fact-settlement','usage','vehicle-assignments'];
 const sharedUtils=['customer-contract','customer-handover','format','handover-location','offline-order','page','subscription-copy','tab-navigation'];
 const tabBar=JSON.parse(fs.readFileSync(path.join(ROOT,'src/app.json'),'utf8')).tabBar;
 const sharedImages=['assets/car-placeholder.png',...tabBar.list.flatMap(tab=>[tab.iconPath,tab.selectedIconPath])];
 const shared=['app.js','app.wxss','sitemap.json',...sharedImages,'pagesFace','custom-tab-bar',...sharedPages.map(p=>'pages/'+p),...sharedServices.map(n=>'services/'+n+'.js'),...sharedUtils.map(n=>'utils/'+n+'.js')];
 for(const file of shared) fs.cpSync(path.join(BASE,'src',file),path.join(destination,file),{recursive:true});
 fs.cpSync(path.join(ROOT,'src'),destination,{recursive:true,filter:file=>file!==path.join(ROOT,'src/assets/showroom')&&!omitSourcePlate(file)});
 const mediaDir=path.join(destination,'assets/showroom');
 const indexed=require('./showroom-media.cjs').packageMedia(mediaDir,!!options.reviewMedia);
 // The offline catalogue has all reference angles in addition to the magazine.
 // The offline review build has 29 extra reference images. Downsample only its
 // copy of secondary article art as well. Release files and cover art stay untouched.
 if(options.reviewMedia){
  const {execFileSync}=require('node:child_process');
  for(const name of indexed){
   const file=path.join(mediaDir,name);
   const webp=name.endsWith('.webp');
   const thumbnail=execFileSync('ffmpeg',['-v','error','-i',file,'-vf','scale=216:-2','-frames:v','1',
    ...(webp?['-c:v','libwebp','-quality','66']:['-c:v','mjpeg','-q:v','7']),'-f','image2pipe','pipe:1'],{windowsHide:true});
   fs.writeFileSync(file,thumbnail);
  }
  const stories=require('../src/services/drive-stories');
  const secondary=new Set(Object.values(stories).flatMap(item=>[item.detail,item.away?.photo]).filter(Boolean));
  for(const relative of secondary){
   if(!/^\/assets\/drive\/[a-z]+\.jpg$/.test(relative))throw Error('Invalid secondary artwork path');
   const file=path.join(destination,relative);
   const copy=execFileSync('ffmpeg',['-v','error','-i',file,'-vf','scale=480:-2','-frames:v','1',
    '-c:v','mjpeg','-q:v','9','-f','image2pipe','pipe:1'],{windowsHide:true});
   fs.writeFileSync(file,copy);
  }
 }
 fs.writeFileSync(path.join(destination,'services/showroom-assets.js'),
  'module.exports = '+JSON.stringify(indexed)+';\n');
 const detail=path.join(destination,'pages/application-detail'),patched=require('./application-detail.cjs').patchApplicationDetail(fs.readFileSync(path.join(detail,'index.js'),'utf8'),fs.readFileSync(path.join(detail,'index.wxml'),'utf8'));
 fs.writeFileSync(path.join(detail,'index.js'),patched.script);fs.writeFileSync(path.join(detail,'index.wxml'),patched.template);
 const apiFile=path.join(destination,'services/api.js');
 fs.writeFileSync(apiFile,require('./application-detail.cjs').patchLuxuryCreditApi(fs.readFileSync(apiFile,'utf8')));
 const {patchRecord,patchRecords,patchPrivacy,patchContractPlan,patchElectronicContracts}=require('./order-pages.cjs');
 const billLabels=path.join(destination,'utils/offline-order.js');
 const billSource=fs.readFileSync(billLabels,'utf8'),billAnchor="EXTRA_FEE:'附加费用'";
 if(billSource.split(billAnchor).length!==2)throw Error('Shared bill labels changed');
 fs.writeFileSync(billLabels,billSource.replace(billAnchor,"BLIND_BOX_RETENTION_RENT:'原车留用租金',BLIND_BOX_ROTATION_OVERDUE:'轮换超期费',"+billAnchor));
 const pageUtils=path.join(destination,'utils/page.js');
 fs.writeFileSync(pageUtils,patchPrivacy(fs.readFileSync(pageUtils,'utf8')));
 for(const [name,patch] of [['record',patchRecord],['records',patchRecords],['electronic-contracts',patchElectronicContracts]]){
  const folder=path.join(destination,'pages',name);
  const js=path.join(folder,'index.js'),xml=path.join(folder,'index.wxml');
  const updated=patch(fs.readFileSync(js,'utf8'),fs.readFileSync(xml,'utf8'));
  fs.writeFileSync(js,updated.script);fs.writeFileSync(xml,updated.template);
 }
 const planScript=path.join(destination,'pages/contract-plan/index.js'),planTemplate=path.join(destination,'pages/contract-plan/index.wxml'),planService=path.join(destination,'services/contract-plan.js');
 const plan=patchContractPlan(fs.readFileSync(planScript,'utf8'),fs.readFileSync(planTemplate,'utf8'),fs.readFileSync(planService,'utf8'));
 fs.writeFileSync(planScript,plan.script);fs.writeFileSync(planTemplate,plan.template);fs.writeFileSync(planService,plan.service);
 fs.writeFileSync(path.join(destination,'config.js'),'module.exports = Object.freeze('+JSON.stringify(config,null,2)+');\n');
 const app=JSON.parse(fs.readFileSync(path.join(destination,'app.json'),'utf8'));
 const tabsPath=path.join(destination,'utils/tab-navigation.js');
 const labels=app.tabBar.list.map(tab=>tab.text);
 const tabs=fs.readFileSync(tabsPath,'utf8').replace(/text: '(首页|选车|用车|我的)'/g,()=>`text: '${labels.shift()}'`);
 if(labels.length)throw Error('Shared tab navigation changed');
 fs.writeFileSync(tabsPath,tabs);
 applyNight(destination,sharedPages);
 const project=JSON.parse(fs.readFileSync(path.join(BASE,'project.config.json'),'utf8'));Object.assign(project,{appid:config.appId,projectname:'豪车订阅独立小程序',description:'独立豪车订阅入口'});
 configureGallery(project,destination);
 if(options.reviewMedia)project.projectname='豪车展厅 · 仅本地审阅';
 fs.writeFileSync(path.join(output,'project.config.json'),JSON.stringify(project,null,2));
 const sources=files(destination);for(const file of sources){if(/(^|\/)(mock|fixtures)(\.|\/)|private\.config|config\.local/i.test(file))throw Error('Forbidden source: '+file);if(/\.(js|json|wxml|wxss)$/.test(file)&&/setScenario|setFault|resetDemo|INTEGRATION_PENDING|mode\s*:\s*['"]mock['"]/.test(fs.readFileSync(path.join(destination,file),'utf8')))throw Error('Forbidden demo code: '+file);}
 // wcsc omits standalone imported styles from its table. Inline shared page
 // styles in the generated package so every requested WXSS file is verified.
 // Load the common controls once, not once per secondary page.
 const common=path.join(destination,'styles/luxury.wxss');
 fs.appendFileSync(path.join(destination,'app.wxss'),'\n'+fs.readFileSync(common,'utf8'));
 for(const name of ['luxury','product-detail','draw-art','drive','rotation']){
  const source='styles/'+name+'.wxss';
  const stylesheet=fs.readFileSync(path.join(destination,source),'utf8');
  const importLine='@import "../../'+source+'";';
  for(const file of sources.filter(file=>file.endsWith('.wxss')&&file!==source)){
   const target=path.join(destination,file),content=fs.readFileSync(target,'utf8');
   if(content.includes(importLine))fs.writeFileSync(target,content.replace(importLine,()=>name==='luxury'?'':stylesheet));
  }
  fs.rmSync(path.join(destination,source));sources.splice(sources.indexOf(source),1);
 }
 const compiled=require(path.join(BASE,'scripts/compile-templates.cjs')).compile(destination);
 const manifest={appId:config.appId,apiBase:config.apiBase,compiler:compiled.counts,scope:'Template compilation only; registered AppID/server allowlist, WeChat DevTools and device verification required before release.',files:sources.map(file=>({path:'src/'+file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(destination,file))).digest('hex')}))};
 const roots=app.subPackages.map(pkg=>pkg.root.replace(/\/$/,'')+'/');
 const bytes=files=>files.reduce((sum,file)=>sum+fs.statSync(path.join(destination,file)).size,0);
 manifest.mainSourceBytes=bytes(sources.filter(file=>!roots.some(root=>file.startsWith(root))));
 manifest.subSourceBytes=Object.fromEntries(roots.map(root=>[root,bytes(sources.filter(file=>file.startsWith(root)))]));
 for(const [root,size] of Object.entries(manifest.subSourceBytes)){
  if(!size||size>2*1024*1024)throw Error('Invalid luxury subpackage size for '+root);
 }
 manifest.version=require('../package.json').version;
 manifest.showroom={reviewOnly:!!options.reviewMedia,images:indexed.length};
 if(manifest.mainSourceBytes>2*1024*1024)throw Error('Luxury main package sources exceed the 2 MiB project budget.');
 fs.writeFileSync(path.join(output,'FILE-MANIFEST.json'),JSON.stringify(manifest,null,2));return {directory:output,files:sources.length,compiler:compiled.counts,mainSourceBytes:manifest.mainSourceBytes,showroom:manifest.showroom};
}
if(require.main===module)console.log(JSON.stringify(build({reviewMedia:process.argv.includes('--review-media')})));module.exports={build};
