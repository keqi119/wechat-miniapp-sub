const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createMainCarApi}=require('../src/services/maincar');
for(const name of ['maincar-application','maincar-progress'])test(name+' clears private form and offers login after mutation receives 401',async()=>{
 const db=new Map([['session',{token:'old',expiresAt:'2099-01-01',customer:{id:'c'}}]]);
 const wx={getStorageSync:k=>db.get(k),removeStorageSync:k=>db.delete(k),setStorageSync:(k,v)=>db.set(k,v)};
 const service=createMainCarApi({storageKey:'session',apiBase:'https://local.invalid'},o=>o.success({statusCode:401,data:{error:{code:'SESSION_EXPIRED'}}}),wx);
 const stamp=()=>({token:db.get('session')?.token||null,customerId:db.get('session')?.customer.id||null});
 const utils={confirm:async()=>true,loadSession:stamp,sameLoadSession:(a,b)=>!!a&&!!b&&a.token===b.token&&a.customerId===b.customerId};
 let page;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/pages',name,'index.js'),'utf8'),{Page:p=>page=p,require:id=>id.endsWith('luxury-notice')?require('../src/services/luxury-notice'):id.includes('services')?service:utils});
 page.setData=v=>Object.assign(page.data,v);page.onLoad({id:'r'});page.syncOwner();
 if(name==='maincar-application'){
   page.setData({accepted:true,requestedStartDate:'2028-01-01',legal:{id:'d',type:'luxury-application',version:1,content:'合成须知',title:'申请须知',confirmedAt:'2026-12-13T00:00:00Z',status:'PUBLISHED'},entry:{id:'v',canApply:true}});
   await page.submit();assert.equal(page.data.accepted,false);assert.equal(page.data.requestedStartDate,'');
 }else{
   page.setData({entry:{id:'r',revision:2,canCancel:true},reason:'私密原因'});
   await page.cancel();assert.equal(page.data.reason,'');
 }
 assert.equal(db.has('session'),false);assert.equal(page.data.entry,null);assert.equal(page.data.authRequired,true);assert.match(page.data.error,/登录/);
});