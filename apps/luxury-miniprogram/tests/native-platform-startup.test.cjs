const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const overlay=path.resolve(__dirname,'../src'),shared=path.resolve(__dirname,'../../miniprogram/src');
const config={mode:'api',appId:'wxc7275031f0e23983',apiBase:'https://api.evsub.ndacar.com',storageKey:'native-startup:session',requestTimeout:15000};
const session={token:'synthetic-token',customer:{id:'synthetic-customer'},expiresAt:'2099-01-01'};

// Device WASubContext condomWX wraps APIs with descriptor-backed accessors.
// Its setter updates a captured descriptor regardless of the receiver. A write
// through Object.create(wx) therefore replaces the original wx API as well.
// Model that native boundary; load the real service dependency tree below.
function deviceAccessors(wx){
 for(const key of Object.keys(wx)){
  let value=wx[key],cached;
  Object.defineProperty(wx,key,{enumerable:true,configurable:true,
   get(){if(cached)return cached;return cached=typeof value==='function'?function(...args){return Reflect.apply(value,this,args);}:value;},
   set(next){value=next;cached=undefined;},
  });
 }
}
function fixture(initial,accessors=true){
 const storage=new Map(initial||[]),calls=[],writes=[],removals=[],modules=new Map();let app,page;
 const wx={
  getAccountInfoSync(){return{miniProgram:{appId:config.appId}};},
  getStorageSync(key){return storage.get(key);},
  setStorageSync(key,value){assert.equal(this,wx);writes.push(key);storage.set(key,value);},
  removeStorageSync(key){assert.equal(this,wx);removals.push(key);storage.delete(key);},
  request(options){calls.push({kind:'request',options});const login=options.url.endsWith('/auth/sms/login');options.success({statusCode:200,data:login?session:{items:[],total:0,page:1,pageSize:20}});},
  uploadFile(options){assert.equal(this,wx);calls.push({kind:'upload',options});options.success({statusCode:201,data:JSON.stringify({id:'file',url:'/api/customer/files/file',mimeType:'application/pdf',size:10})});},
  downloadFile(options){assert.equal(this,wx);calls.push({kind:'download',options});options.success({statusCode:200,tempFilePath:'synthetic-local-file',header:{'content-type':'application/pdf'}});},
  openDocument(options){calls.push({kind:'openDocument'});options.success({});},
  login(options){options.success({code:'synthetic-login-code'});},
  switchTab(){},showToast(){},
 };
 if(accessors)deviceAccessors(wx);
 const originals=Object.fromEntries(Object.keys(wx).map(key=>[key,wx[key]]));
 const context=vm.createContext({wx,App:value=>app=value,Page:value=>page=value,console,setTimeout,clearTimeout,setInterval,clearInterval});
 function load(id){
  id=path.posix.normalize(id);if(id==='config.js')return config;
  assert.ok(!id.startsWith('../')&&!path.isAbsolute(id));
  if(modules.has(id))return modules.get(id).exports;
  const source=[overlay,shared].map(root=>path.join(root,id)).find(file=>fs.existsSync(file));assert.ok(source,'Missing runtime dependency '+id);
  const module={exports:{}};modules.set(id,module);
  const require=request=>{assert.ok(request.startsWith('.'));let next=path.posix.normalize(path.posix.join(path.posix.dirname(id),request));if(!next.endsWith('.js'))next+='.js';return load(next);};
  try{vm.runInContext('(function(require,module,exports){'+fs.readFileSync(source,'utf8')+'\n})',context,{filename:id})(require,module,module.exports);}
  catch(error){modules.delete(id);throw error;}
  return module.exports;
 }
 return {wx,storage,calls,writes,removals,load,modules,originals,get app(){return app;},get page(){return page;}};
}

test('real startup and four tabs load with device accessors and plain simulator APIs',async()=>{
 for(const accessors of [true,false]){
  const h=fixture([],accessors);h.load('app.js');h.app.onLaunch();await h.app.onShow({});
  const services=h.load('services/index.js');assert.equal(services.getContext().authenticated,false);
  for(const name of ['home','catalog','use','mine']){
   h.load('pages/'+name+'/index.js');const p=h.page;assert.ok(p&&p.data);
   p.setData=data=>Object.assign(p.data,data);p.onLoad?.({});await p.onShow();
   assert.equal(p.data.error||'','');assert.notEqual(p.data.loading,true);p.onHide?.();
  }
  for(const dependency of ['api','addons','luxury','maincar','scenes'])
   assert.ok(h.modules.has('services/'+dependency+'.js'),'Exercise the real service dependency: '+dependency);
  for(const [key,original]of Object.entries(h.originals))assert.equal(h.wx[key],original,'Native API replaced: '+key);
  assert.ok(h.removals.includes(config.storageKey+':pending:addons'),'Run real startup cache cleanup');
  const requests=h.calls.filter(c=>c.kind==='request');
  const blindBox=requests.filter(call=>call.options.url.endsWith('/public/luxury/blind-box/packages'));
  assert.equal(blindBox.length,1);
  assert.equal(requests.length-blindBox.length,2);
  for(const call of requests)assert.equal(call.options.header['X-Miniapp-Appid'],config.appId);
 }
});

test('expired sessions and logout clear only the luxury account journals without recursion',async()=>{
 for(const expired of [true,false]){
  const h=fixture([[config.storageKey,{...session,expiresAt:expired?'2000-01-01':session.expiresAt}],
   [config.storageKey+':maincar',{synthetic:true}],[config.storageKey+':scenes',{synthetic:true}],['other-app-session',{untouched:true}]]);
  const services=h.load('services/index.js');
  if(expired)assert.equal(services.getContext().authenticated,false);else await services.logout();
  for(const key of [config.storageKey,config.storageKey+':maincar',config.storageKey+':scenes'])assert.equal(h.storage.has(key),false);
  assert.equal(h.storage.get('other-app-session').untouched,true);assert.ok(h.removals.length<20);
  assert.equal(h.wx.removeStorageSync,h.originals.removeStorageSync);
 }
});

test('login stores the new session and clears previous account journals through native storage',async()=>{
 const h=fixture([[config.storageKey+':maincar',{synthetic:true}],[config.storageKey+':scenes',{synthetic:true}]]),services=h.load('services/index.js');
 const result=await services.loginSms('13800000000','123456',[{documentId:'terms',version:1},{documentId:'privacy',version:1}]);
 assert.equal(result.authenticated,true);assert.equal(h.storage.get(config.storageKey).token,session.token);
 assert.equal(h.storage.has(config.storageKey+':maincar'),false);assert.equal(h.storage.has(config.storageKey+':scenes'),false);
 assert.equal(h.writes.filter(key=>key===config.storageKey).length,1);assert.equal(h.wx.setStorageSync,h.originals.setStorageSync);
 const request=h.calls.find(call=>call.kind==='request').options;assert.equal(request.data.appId,config.appId);
});

test('upload and download keep native receivers, AppID and bearer without replacing wx',async()=>{
 const h=fixture([[config.storageKey,session]]),services=h.load('services/index.js');
 assert.equal((await services.uploadFile({tempFilePath:'synthetic-upload',size:10},'profile')).id,'file');
 await services.openPrivateFile('file','application/pdf');
 for(const kind of ['upload','download']){
  const calls=h.calls.filter(call=>call.kind===kind);assert.equal(calls.length,1);
  assert.equal(calls[0].options.header['X-Miniapp-Appid'],config.appId);assert.equal(calls[0].options.header.Authorization,'Bearer '+session.token);
 }
 assert.equal(h.wx.uploadFile,h.originals.uploadFile);assert.equal(h.wx.downloadFile,h.originals.downloadFile);
 assert.equal(h.calls.filter(call=>call.kind==='openDocument').length,1);
});
