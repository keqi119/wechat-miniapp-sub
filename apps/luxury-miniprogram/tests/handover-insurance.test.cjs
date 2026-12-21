const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const shared=path.resolve(__dirname,'../../miniprogram/src');
const read=f=>fs.readFileSync(path.join(shared,f),'utf8');
const {patch}=require('../scripts/handover-insurance.cjs');
const {handoverSigning}=require('../../miniprogram/src/utils/customer-handover');
const {script,template,api}=patch(read('pages/handover/index.js'),read('pages/handover/index.wxml'),read('services/api.js'));
const hash=n=>n.repeat(64);
function sample() {
 const actualAt='2026-05-03T02:04:11.000Z',manifestHash=hash('a'),termsHash=hash('b');
 const policy=(key,kind)=>({insurer:'测试承保人',number:key,version:2,kinds:[kind],startAt:actualAt,endAt:'2027-05-03T02:04:11.000Z',
   items:[{label:'责任',terms:'以保单为准',amount:12345,deductible:'免赔说明'}],
   files:[{key:hash(key),mimeType:key==='c'?'application/pdf':'image/png',size:8}]});
 return {id:'handover1',orderId:'MC1',type:'DELIVERY',status:'PUBLISHED',fileIds:['e1'],revision:3,actualAt,actualAtValid:true,manifestHash,
  confirmationMode:'ONLINE_RECORD',signingReadiness:{version:3,handoverId:'handover1',revision:3,confirmationMode:'ONLINE_RECORD',canSign:false,stage:'FACTS_PENDING',message:'核对',manifestHash},
  onlineRecord:{documentId:'m06',termsVersion:'r8',termsTitle:'交接约定',termsContent:'完整交接条款',termsHash,evidence:[{fileId:'e1',sha256:hash('c'),size:1}],
   insurance:{actualAt,vinTail:'123456',hash:hash('f'),changed:true,policies:[policy('c','交强险'),policy('d','商业险')]}}};
}
async function page(h=sample()){
 let p;
 const submitted=[],opened=[],errors=[];
 const svc={getDashboard:async()=>({}),getHandover:async()=>structuredClone(h),getContext:()=>({profile:{name:'示例'}}),
  submitHandover:async o=>{submitted.push(o);return o;},idempotencyKey:()=> 'key',
  openHandoverPolicy:async (...args)=>{opened.push(args);}};
 const helpers={load:async (pg,f)=>pg.setData({...await f(),loading:false}),toastError:e=>errors.push(e.message)};
 vm.runInNewContext(script,{Page:o=>p=o,require:m=>m.endsWith('/index')?svc:m.endsWith('/page')?helpers:
  m.endsWith('customer-handover')?{handoverSigning}:require('../src/services/handover-insurance')});
 p.setData=x=>Object.assign(p.data,x);p.handoverId=h.id;await p.reload();
 p.setData({readFileIds:['e1'],accepted:true,evidenceRead:true});
 const open=k=>p.openPolicy({currentTarget:{dataset:{key:hash(k)}}});
 const check=(yes=true)=>p.receivePolicies({detail:{value:yes?['received']:[]}});
 return {p,h,submitted,opened,errors,svc,open,check};
}
test('luxury overlay serves only bound single-car documents and attaches receipt to confirm only',()=>{
 assert.match(template,/bindchange="receivePolicies"/);assert.match(template,/bindtap="openPolicy"/);
 assert.match(template,/商业险/);assert.match(template,/交强险/);assert.match(template,/重要除外/);
 assert.match(api,/openHandoverPolicy/);assert.match(api,/maincar-orders/);assert.match(api,/\/insurance\//);
 assert.match(api,/insuranceHash/);assert.match(api,/insuranceReceived/);
 assert.throws(()=>patch('bad input','',''));
});
test('receipt requires opening both actual files and explicitly checking, then binds version; returning from viewer keeps progress',async()=>{
 const {p,h,submitted,opened,open,check}=await page();
 const i=p.data.insurance;
 assert.equal(i.received,false);assert.equal(i.total,2);
 assert.equal(i.policies[0].start,'2026-05-03 10:04:11');assert.equal(i.policies[0].items[0].limit,'¥123.45');
 await open('e');assert.equal(opened.length,0);
 await open('c');await open('c');check();assert.equal(p.data.insurance.count,1);
 await p.submit();assert.equal(submitted.length,0);
 await p.reload();assert.equal(p.data.insurance.count,1);
 await open('d');await p.submit();assert.equal(submitted.length,0);
 check();assert.equal(p.data.insurance.received,true);p.setData({accepted:true});await p.submit();
 assert.equal(submitted.length,1);assert.equal(submitted[0].insuranceReceived,true);assert.equal(submitted[0].insuranceHash,h.onlineRecord.insurance.hash);
 assert.equal(opened[0][0].orderId,h.orderId);assert.equal(opened[0][1].key,hash('c'));
});
test('failed preview, new revision, changed document and cancelled check cannot count towards consent',async()=>{
 const {p,h,svc,errors,open,check}=await page();
 const orig=svc.openHandoverPolicy;svc.openHandoverPolicy=async()=>{throw Error('打开失败')};
 await open('c');assert.equal(p.data.insurance.count,0);assert.ok(errors.includes('打开失败'));svc.openHandoverPolicy=orig;
 await open('c');await open('d');check();check(false);assert.equal(p.data.insurance.received,false);
 check();h.manifestHash=h.signingReadiness.manifestHash=hash('e');await p.reload();assert.equal(p.data.insurance.count,0);
 let release;svc.openHandoverPolicy=()=>new Promise(done=>release=done);
 const promise=open('c');h.onlineRecord.insurance.hash=hash('b');await p.reload();release();await promise;
 assert.equal(p.data.insurance.count,0);assert.equal(p.data.insurance.received,false);
});
test('objection needs no insurance receipt, archived orders retain their own confirmation',async()=>{
 const {p,h,submitted,open,check}=await page();await open('c');await open('d');check();
 p.selectDecision({currentTarget:{dataset:{value:'dispute'}}});assert.equal(p.data.insurance.received,false);
 p.setData({accepted:true,note:'交接附件需要更正'});await p.submit();assert.equal(submitted[0].decision,'dispute');assert.equal('insuranceReceived' in submitted[0],false);
 h.status='COMPLETED';h.signingReadiness.stage='RECORDED';h.customerResponse='CONFIRM';
 h.onlineConfirmation={insuranceReceived:true,insuranceHash:hash('f'),confirmedAt:h.actualAt};await p.reload();
 assert.equal(p.data.insurance.confirmed,'2026-05-03 10:04:11');
 const legacy=sample();delete legacy.onlineRecord.insurance;const x=await page(legacy);
 await x.p.submit();assert.equal(x.submitted.length,1);assert.equal('insuranceReceived' in x.submitted[0],false);
});
