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
 const routes=[];let page,owner='A',expiry,ack=0,source=raw;
 const service={getDesignationSigning:async()=>({...signing(),signing:null}),blindBoxRequestOwner:()=>owner,getDesignationDisclosure:async()=>source,acknowledgeDesignation:async()=>{ack++;return received;}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/exchange/review/index.js'),'utf8'),{
  Page:p=>page=p,require:key=>key.endsWith('services/index')?service:key==='./model'?model:{go:route=>routes.push(route)},
  setTimeout(fn){expiry=fn;return 10;},clearTimeout(){expiry=null;}});
 page.setData=patch=>Object.assign(page.data,patch);page.onLoad(ids);
 return {page,service,routes,count:()=>ack,change:()=>{owner='B';},expire:()=>expiry(),set:r=>{source=r;}};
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

function paidReady(){
 const r=signing(),s=r.signing;
 s.lines.forEach(l=>{l.refundAgent='示例平台';});
 s.documents.forEach(d=>{d.id=d.code.toLowerCase();d.status='ARCHIVED';});
 Object.assign(s,{ready:true,canPay:true,paymentMessage:'',channel:'微信支付'});
 return r;
}
test('B05 uses the quoted return time, keeps the draw free and blocks payment with only B04 and B03',()=>{
 const returnWindow={code:'B05',startsAt:raw.endsAt,endsAt:'2027-04-21T15:00:00Z'};
 const input={...raw,receiptAt:received,returnWindow};
 for(const returnKind of ['ORIGINAL_MODEL','PACKAGE_REDRAW']){
  const view=model.readReview({...input,returnKind},ids);
  assert.equal(view.returnThrough,'2027-04-21 23:00');
  const current=paidReady();assert.throws(()=>model.readSigning(current,view));
  const task={kind:'BLIND_BOX_DESIGNATED_RETURN',code:'B05',status:'ARCHIVED',revision:1,id:'returned'};
  current.signing.documents.push({...task});
  const output=model.readSigning(current,view);
  assert.equal(output.documents.at(-1).title,'返程与恢复保障');
  assert.equal(output.crossArchived,true);assert.equal(output.returnArchived,true);
  const mixed=structuredClone(current);Object.assign(mixed.signing,{ready:false,canPay:false});
  mixed.signing.documents[2].status='SIGNING';
  const inProgress=model.readSigning(mixed,view);
  assert.equal(inProgress.crossArchived,true);assert.equal(inProgress.returnArchived,false);
  assert.equal(output.canPay,true);
  assert.throws(()=>model.readSigning(current,model.readReview({...raw,receiptAt:received},ids)));
  for(const patch of [{kind:'BLIND_BOX_DESIGNATED'},{id:'b04'},{code:'B03'},{status:'SIGNING'}]){
   Object.assign(current.signing.documents[2],task,patch);
   assert.throws(()=>model.readSigning(current,view));
   current.signing.documents[2]={kind:'BLIND_BOX_DESIGNATED_RETURN',code:'B05',status:'ARCHIVED',revision:1,id:'returned'};
  }
 }
 assert.throws(()=>model.readReview({...input,returnKind:'END_SEGMENT'},ids));
 for(const r of [null,{...returnWindow,code:'B04'},{...returnWindow,startsAt:raw.startsAt},{...returnWindow,endsAt:raw.endsAt}]){
  assert.throws(()=>model.readReview({...input,returnWindow:r},ids));
 }
});
test('only the received binding, all archives and all delegated lines can open an exact B04 bill',async()=>{
 const view=model.readReview({...raw,receiptAt:received},ids);
 const withLate=paidReady();
 const extra={creditor:view.lessor,agent:'示例平台',limitFen:15600,endsAt:new Date(Date.parse(view.endsAt)+86400000).toISOString()};
 withLate.signing.lateAuthority=extra;
 assert.equal(model.readSigning(withLate,view).late.limit,'156.00');
 for(const bad of [{creditor:'其他出租方'},{agent:'其他代收方'},{endsAt:view.endsAt},{limitFen:0}]){
  withLate.signing.lateAuthority={...extra,...bad};assert.throws(()=>model.readSigning(withLate,view));
 }
 const verified=model.readSigning(paidReady(),view);
 assert.equal(verified.canPay,true);
 const response={...ids,fingerprint,signingId:'doc',billId:'bill',amountFen:389150,expiresAt:raw.expiresAt,status:'AWAITING_PAYMENT'};
 assert.equal(model.readCheckout(response,view,verified),'bill');
 for(const patch of [{orderId:'bad'},{designationId:'bad'},{offerId:'bad'},{signingId:'bad'},{billId:'../bill'},{amountFen:389151},{status:'REVIEW'},{expiresAt:'other'}])
  assert.throws(()=>model.readCheckout({...response,...patch},view,verified));
 for(const patch of [{ready:false},{channel:'银行转账'},{paymentMessage:'待核对'},{lines:signing().signing.lines}]){
  const r=paidReady();Object.assign(r.signing,patch);assert.throws(()=>model.readSigning(r,view));
 }
 const calls=[];
 const api=createDisclosureApi({storageKey:'user',apiBase:'https://test.invalid'},r=>{
  calls.push(r);r.success({statusCode:200,data:response});
 },{getStorageSync:()=>({customer:{id:'A'},token:'sample',expiresAt:'2099-01-01'})});
 await api.checkoutDesignation(view,verified);
 const req=calls[0];
 assert.ok(req.url.endsWith('/orders/order/designations/req/offers/offer/checkout'));assert.equal(req.method,'POST');
 assert.deepEqual(Object.keys(req.data).sort(),['fingerprint','idempotencyKey','signingId']);
 assert.equal(req.data.signingId,'doc');assert.equal(req.data.fingerprint,fingerprint);
 await api.checkoutDesignation(view,verified);
 assert.equal(calls[1].data.idempotencyKey,req.data.idempotencyKey);
 const f=fixture(),p=f.page;
 f.set({...raw,receiptAt:received});f.service.getDesignationSigning=async()=>paidReady();
 await p.onShow();let done,count=0;
 f.service.checkoutDesignation=()=>new Promise(resolve=>{done=resolve;count++;});
 const buying=p.checkout();await p.checkout();assert.equal(count,1);done(response);await buying;
 assert.deepEqual(f.routes,['/pages/record/index?type=bills&id=bill']);
 await p.onShow();const next=p.checkout();f.change();done(response);await next;
 assert.equal(f.routes.length,1);assert.equal(p.data.view,null);
});
function signing(cross=true){
 const parties=[{role:'OWNER',name:cross?'订阅出租方':raw.lessorName},{role:'PLATFORM',name:'示例平台'}];
 if(cross)parties.push({role:'ACTUAL_OWNER',name:raw.lessorName});
 const lines=[['rent','指定换用租金',299700],['service','换用服务费',80000],['transport','运输费',9450]].map(([key,label,amountFen])=>({
  key,label,amountFen,creditor:raw.lessorName,issuer:raw.lessorName,refundPayer:raw.lessorName,collectionAgent:'示例平台',refundAgent:'无'}));
 const documents=[{kind:cross?'BLIND_BOX_CROSS_DESIGNATED':'BLIND_BOX_DESIGNATED',id:'b04',code:'B04',status:'SIGNING',revision:1}];
 if(cross)documents.push({kind:'BLIND_BOX_DESIGNATED_LESSOR',id:null,code:'B03',status:'PENDING',revision:0});
 return {...ids,offerRevision:0,receiptAt:received,fingerprint,parties,
  signing:{id:'doc',revision:0,canPay:false,ready:false,lines,channel:'原渠道',authorizationEndsAt:'2027-04-05T01:00:00Z',documents}};
}
test('checked fee, authority, task identity and counterparty must match the exact received designation',()=>{
 for(const cross of [true,false]){
  const view=model.readReview({...raw,requiresB03:cross,receiptAt:received},ids);
  const r=signing(cross),s=r.signing,valid=model.readSigning(r,view);
  assert.equal(valid.documents.length,cross?2:1);assert.equal(valid.lines.length,3);
  assert.equal(valid.lines[2].amount,'94.50');assert.equal(valid.ready,false);
  assert.equal(valid.groups.length,1);assert.match(valid.groups[0].label,/指定换用租金、换用服务费、运输费/);
  const split=model.readSigning({...r,signing:{...s,lines:s.lines.map(l=>l.key==='service'?{...l,issuer:'示例平台'}:l)}},view);
  assert.equal(split.groups.length,2);assert.equal(split.groups[0].label,'指定换用租金、运输费');assert.equal(split.groups[1].issuer,'示例平台');
  assert.equal(split.groups[0].issuer,raw.lessorName);
  assert.equal(model.readSigning({...r,signing:null},view),null);
  for(const patch of [{orderId:'other'},{designationId:'other'},{offerId:'other'},{offerRevision:3},{receiptAt:null},{fingerprint:'0'.repeat(64)},{parties:[]}]){
   assert.throws(()=>model.readSigning({...r,...patch},view));
  }
  for(const patch of [{canPay:true},{ready:true},{revision:1},{lines:[]},{lines:s.lines.slice(0,2)},{lines:s.lines.map(l=>({...l,amountFen:l.amountFen+1}))},
   {lines:s.lines.map(l=>({...l,issuer:'无关单位'}))},{authorizationEndsAt:null},{documents:[]},{documents:signing(!cross).signing.documents},
   {documents:s.documents.map(x=>({...x,id:'../other'}))},{documents:s.documents.map(x=>({...x,id:'same',status:'UNKNOWN'}))}]){
   assert.throws(()=>model.readSigning({...r,signing:{...s,...patch}},view));
  }
  assert.throws(()=>model.readSigning(r,model.readReview({...raw,requiresB03:cross},ids)));
 }
});
test('offer signing route is read-only and rejects mismatched responses and malformed identifiers',async()=>{
 let response=signing(),sent=[];
 const api=createDisclosureApi({storageKey:'user',apiBase:'https://test.invalid'},r=>{
  sent.push(r);r.success({statusCode:200,data:response});
 },{getStorageSync:()=>({customer:{id:'A'},token:'sample',expiresAt:'2099-01-01'})});
 const view=model.readReview({...raw,receiptAt:received},ids);
 assert.equal((await api.getDesignationSigning(view)).signing.id,'doc');
 assert.equal(sent[0].method,'GET');assert.ok(sent[0].url.endsWith('/orders/order/designations/req/offers/offer/signing'));
 await assert.rejects(()=>api.getDesignationSigning({...view,offerId:'../order'}));assert.equal(sent.length,1);
 for(const patch of [{orderId:'other'},{designationId:'other'},{offerId:'other'},{fingerprint:'b'.repeat(64)}]){
  response={...signing(),...patch};await assert.rejects(()=>api.getDesignationSigning(view));
 }
});
test('only the current received offer opens an issued document and no late response survives account or visibility changes',async()=>{
 const f=fixture(),p=f.page,click=id=>p.openDocument({currentTarget:{dataset:{id}}});
 f.service.getDesignationSigning=async()=>signing();
 await p.onShow();click('b04');assert.equal(f.routes.length,0);
 p.toggle(select);await p.submit();assert.ok(p.data.signing);
 click('other');click(null);click('b04');assert.deepEqual(f.routes,['/pages/electronic-contracts/index?orderId=order&taskId=b04']);
 p.onHide();assert.equal(p.data.signing,null);
 f.set({...raw,receiptAt:received});let reply;
 f.service.getDesignationSigning=()=>new Promise(resolve=>reply=resolve);
 const wait=p.onShow();await new Promise(setImmediate);f.change();reply(signing());await wait;
 assert.equal(p.data.signing,null);assert.equal(p.data.view,null);click('b04');assert.equal(f.routes.length,1);
 f.service.getDesignationSigning=async()=>({...signing(),fingerprint:'e'.repeat(64)});
 await p.onShow();assert.equal(p.data.signing,null);assert.ok(p.data.problem);
});
test('luxury-only electronic page recognizes allocation, designation and cross-owner confirmations without skipping the customer turn',()=>{
 const {patchElectronicContracts}=require('../scripts/order-pages.cjs');
 const shared=path.join(__dirname,'../../miniprogram/src/pages/electronic-contracts');
 const source=fs.readFileSync(path.join(shared,'index.js'),'utf8');
 const patched=patchElectronicContracts(source,fs.readFileSync(path.join(shared,'index.wxml'),'utf8'));
 const context={Page(){},require:()=>({})};
 vm.runInNewContext(patched.script+'\nthis.testSigner=signer;this.names=KINDS;',context);
 const customer={role:'CUSTOMER',mode:'MANUAL',status:'PENDING'};
 for(const kind of ['BLIND_BOX_ALLOCATION','BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR','BLIND_BOX_DESIGNATED','BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR']){
  const task={kind,status:'SIGNING',parties:[customer],nextAction:{kind:'SIGN',role:'CUSTOMER'}};
  assert.ok(context.testSigner(task));assert.match(context.names[kind],/^B0[234] /);
  for(const patch of [{kind:'COOPERATION'},{nextAction:{kind:'SIGN',role:'ACTUAL_OWNER'}},{stopStatus:'STOPPED'},
   {status:'ARCHIVED'},{parties:[customer,customer]},{parties:[{...customer,status:'SIGNED'}]}]){
   assert.equal(context.testSigner({...task,...patch}),false);
  }
 }
 const review=fs.readFileSync(path.join(__dirname,'../src/exchange/review/index.wxml'),'utf8');
 assert.ok(review.indexOf('bindtap="openDocument"')>0&&review.indexOf('bindtap="openDocument"')<review.indexOf('交接安排'));
 assert.match(patched.template,/ACTUAL_OWNER.*实际出租方/);
 assert.doesNotMatch(source,/BLIND_BOX_CROSS_DESIGNATED/);
});
