const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createDisclosureApi}=require('../src/services/blind-box-disclosure');
const model=require('../src/exchange/review/model');
const ids={orderId:'order',designationId:'req',offerId:'offer'};
const fingerprint='a'.repeat(64),received='2027-03-31T13:45:00Z';
const raw={...ids,offerHash:'c'.repeat(64),offerRevision:0,model:'法拉利 488 Spider',year:2018,vin:'SAMPLEVIN',plate:'测试号牌',
 condition:'本车使用痕迹见交接单',lessorName:'合成出租方',requiresB03:true,scope:'本次限定',returnKind:'PACKAGE_REDRAW',
 days:3,startsAt:'2027-03-31T15:00:00Z',endsAt:'2027-04-03T15:00:00Z',expiresAt:'2027-03-31T14:45:00Z',outboundLocation:'换出点',returnLocation:'归还点',
 region:'OUTSIDE_OUTER_RING',distanceMeters:12600,transportFen:9450,dailyFen:99900,designatedFeeFen:299700,serviceFeeFen:80000,totalFen:389150,canPay:false,
 fingerprint,presentedAt:'2027-03-31T13:00:00Z',checkedAt:'2027-03-31T14:00:00Z',receiptAt:null,
 policies:[{id:'p',insurer:'保险公司',number:'001',start:'2027-01-01',end:'2028-01-01',coverage:[],terms:'以材料为准',
  files:[{id:'proof',name:'车辆保险.pdf',mimeType:'application/pdf',sha256:'d'.repeat(64)}]}]};
test('checked quote, insurance and actual vehicle must belong to the current signed-in offer',()=>{
 const view=model.readReview(raw,ids);
 assert.equal(view.total,'3,891.50');assert.equal(view.transport,'94.50');assert.ok(view.cross);
 assert.ok(view.image);assert.match(view.back,/免费抽卡/);assert.equal(view.receiptText,'');
 assert.ok(model.readReview({...raw,receiptAt:received},ids).receiptText);
 for(const wrong of [{orderId:'other'},{designationId:'other'},{offerId:'other'},{canPay:true},{serviceFeeFen:0},{distanceMeters:0},
  {model:''},{vin:''},{plate:''},{condition:''},{offerHash:null},{presentedAt:null},{expiresAt:raw.checkedAt},{expiresAt:raw.endsAt},
  {totalFen:379700},{days:5},{dailyFen:199900},{fingerprint:'!'},{receiptAt:raw.expiresAt},{policies:[]},{policies:[{...raw.policies[0],files:[]}]}]){
  assert.throws(()=>model.readReview({...raw,...wrong},ids));
 }
});
test('policy files and receipt require live server scope and the exact document fingerprint',async()=>{
 let response=raw,owner='A',downloaded,opened,posts=[];
 const api=createDisclosureApi({storageKey:'user',apiBase:'https://test.invalid'},r=>{
  if(r.method==='POST')posts.push(r);
  r.success({statusCode:200,data:r.method==='POST'?{receiptAt:received,fingerprint}:response});
 },{getStorageSync:()=>({customer:{id:owner},token:'sample',expiresAt:'2099-01-01'}),
  downloadFile(r){downloaded=r.url;r.success({statusCode:200,tempFilePath:'local-path',header:{'Content-Type':'application/pdf'}});},
  openDocument(r){opened=r.filePath;r.success();}});
 const data=await api.getDesignationDisclosure(ids),view=model.readReview(data,ids);
 for(const id of ['..','bad/offer','bad?',''])await assert.rejects(()=>api.getDesignationDisclosure({...ids,offerId:id}));
 await assert.rejects(()=>api.openDesignationPolicy(view,'other'));
 response={...raw,fingerprint:'b'.repeat(64)};
 await assert.rejects(()=>api.openDesignationPolicy(view,'proof'));assert.ok(!opened);
 response=raw;await api.openDesignationPolicy(view,'proof');assert.equal(opened,'local-path');
 const base='https://test.invalid/api/customer/luxury/blind-box/orders/order/designations/req/offers/offer/disclosure';
 assert.equal(downloaded,base+'/files/proof?fingerprint='+fingerprint);
 assert.equal(await api.acknowledgeDesignation(view),received);
 assert.equal(posts.length,1);assert.equal(posts[0].url,base+'/receipt');
 assert.deepEqual(posts[0].data,{acknowledged:true,reviewedQuote:true,fingerprint});
 opened=null;
 const changed=api.openDesignationPolicy(view,'proof');
 owner='B';await assert.rejects(()=>changed);assert.ok(!opened);
});
function fixture(){
 let page,owner='A',expiry,ack=0,source=raw;
 const service={blindBoxRequestOwner:()=>owner,getDesignationDisclosure:async()=>source,acknowledgeDesignation:async()=>{ack++;return received;}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/exchange/review/index.js'),'utf8'),{
  Page:p=>page=p,require:key=>key.endsWith('services/index')?service:key==='./model'?model:{},
  setTimeout(fn){expiry=fn;return 10;},clearTimeout(){expiry=null;}});
 page.setData=patch=>Object.assign(page.data,patch);page.onLoad(ids);
 return {page,service,count:()=>ack,change:()=>{owner='B';},expire:()=>expiry(),set:r=>{source=r;}};
}
const select={detail:{value:['reviewed']}};
test('the notice needs an explicit choice and one receipt, clears on hide, expiry or account change',async()=>{
 const f=fixture(),p=f.page;await p.onShow();assert.equal(p.data.view.plate,raw.plate);
 await p.submit();assert.equal(f.count(),0);p.toggle(select);
 await Promise.all([p.submit(),p.submit()]);assert.equal(f.count(),1);assert.ok(p.data.view.receiptText);
 await p.submit();assert.equal(f.count(),1);
 p.onHide();assert.equal(p.data.view,null);
 await p.onShow();p.toggle(select);f.change();await p.submit();assert.equal(p.data.view,null);assert.equal(f.count(),1);
 await p.onShow();f.expire();assert.equal(p.data.view,null);assert.ok(!p.data.reviewed);
});
test('a stale request never displays an earlier customer’s info or carries their consent to a revised offer',async()=>{
 const f=fixture(),p=f.page;await p.onShow();p.toggle(select);
 f.set({...raw,fingerprint:'e'.repeat(64)});await p.load();assert.equal(p.data.reviewed,false);
 let reply;f.service.getDesignationDisclosure=()=>new Promise(resolve=>reply=resolve);
 const wait=p.load();f.change();reply(raw);await wait;assert.equal(p.data.view,null);
});
