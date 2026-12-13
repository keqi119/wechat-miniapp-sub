const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {read}=require('../src/exchange/settlement/model');
const {create}=require('../src/exchange/settlement/api');
const scope={orderId:'o',designationId:'d'},at='2027-02-18T00:00:00Z';
const line={label:'指定换用租金',key:'rent',amountFen:299700,refundPayer:'租赁方',refundAgent:'平台'};
const measurement={cause:'CUSTOMER',sourceHash:'a'.repeat(64),paidFen:299700,costFen:2000,disputedFen:1500,refundFen:297700,
 basisId:'basis',costs:[{kind:'TRANSPORT',line:'rent',evidenceId:'proof',detail:'单次运输',incurredFen:2500,avoidedFen:300,
 returnedFen:200,netFen:2000,disputedFen:1500}],lines:[{key:'rent',paidFen:299700,costFen:2000,disputedFen:1500,refundFen:297700}]};
const item={amountFen:299700,paidAt:at,offerId:'q',paymentId:'p',billId:'b',revision:1,stage:'REVIEW',unapplied:false,reviewRequired:false,
 startsAt:at,endsAt:'2027-02-21T00:00:00Z',lines:[line],canRequest:false,canComment:true,authorizedFen:0,pendingFen:0,refundedFen:0,
 obligations:[],assessment:measurement,events:[{revision:1,kind:'ASSESS',note:'原因',at,assessment:measurement}]};
const data={...scope,items:[item]};
test('a proposed refund is never shown as authorized, submitted or received cash',()=>{
 const [v]=read(data,scope);
 assert.equal(v.hasConfirmedRefund,false);assert.equal(v.stageText,'费用复核中');assert.equal(v.authorized,'0.00');assert.equal(v.refunded,'0.00');
 assert.equal(v.detail.refund,'2,977.00');assert.equal(v.detail.disputed,'15.00');assert.equal(v.detail.rows[0].net,'20.00');
 assert.deepEqual(v.files,['basis','proof']);assert.equal(v.canRequest,false);
 const done={...item,stage:'APPROVED',revision:2,events:item.events.concat({kind:'APPROVE',revision:2,note:'已核定',at,proposalHash:measurement.sourceHash}),
  authorizedFen:297700,pendingFen:400,refundedFen:700,obligations:[{amountFen:297700,refundedFen:700,confirmedAt:at,dueAt:null}]};
 const row=read({...scope,items:[done]},scope)[0];
 assert.equal(row.hasConfirmedRefund,true);assert.equal(row.refunded,'7.00');assert.equal(row.pending,'4.00');assert.equal(row.authorized,'2,977.00');
 assert.match(row.dates[0].due,/工作日/);
 for(const invalid of [{refundedFen:800},{pendingFen:297700},{amountFen:499},{revision:3},{canRequest:true},{paymentId:'../../o'},
  {assessment:{...measurement,disputedFen:2001}},{lines:[{...line,amountFen:'299700'}]}])
  assert.throws(()=>read({...scope,items:[{...done,...invalid}]},scope));
 assert.throws(()=>read({...data,items:[item,item]},scope));assert.throws(()=>read({...data,orderId:'else'},scope));
});
test('B08 blocks cancellation during transfer and binds completed use to both handovers and separate evidence',()=>{
 const active={...item,transferStarted:true,stage:'BOOKED',canComment:false,revision:0,assessment:null,events:[]};
 const single=x=>read({...scope,items:[x]},scope)[0];
 const later=single(active);assert.equal(later.stageText,'换车交接中');assert.equal(later.canRequest,false);
 const performance={handoverHash:'b'.repeat(64),deliveredAt:'2027-02-18T00:00:00Z',returnedAt:'2027-02-20T00:00:00Z',deliveryId:'drive',returnId:'back',
  reservedDays:3,days:3,rentFen:299700,serviceFen:80000,transportCapFen:9450,early:true};
 const lines=[line,{...line,key:'service',label:'服务费',amountFen:80000},{...line,key:'transport',label:'运输',amountFen:9450}];
 const dueAt=item.endsAt,returnedAt='2027-02-21T02:30:00Z';
 const late={dueAt,returnedAt,dailyFen:100000,amountFen:6250,excludedMs:0,attributableMs:9000000,graceMs:3600000,billableMs:5400000,
  spans:[{startsAt:dueAt,endsAt:returnedAt,kind:'CUSTOMER'}],collection:'AUTHORIZED',status:'FINAL',billId:'late',expired:false,
  authority:{creditor:'换车出租方',agent:'平台',limitFen:9000,endsAt:'2027-02-22T00:00:00Z'}};
 const after=changes=>single({...active,lines,amountFen:389150,performance:{...performance,returnedAt,early:false},late:{...late,...changes}}).late;
 assert.equal(after({}).amount,'62.50');assert.equal(after({}).billId,'late');assert.equal(after({}).billable,90);
 assert.equal(after({billId:null,collection:'NO_AUTHORITY',authority:null}).billId,'');
 for(const bad of [{billId:'b'},{amountFen:6251},{dailyFen:99900},{status:'PREVIEW'},{collection:'NO_AUTHORITY'},
  {authority:null},{graceMs:60000},{returnedAt:at},{spans:[]},{spans:[{startsAt:dueAt,endsAt:returnedAt,kind:'AGREED'}]}])
  assert.throws(()=>after(bad));
 const a={basisId:'back',cause:'CUSTOMER_EARLY',sourceHash:'c'.repeat(64),paidFen:389150,costFen:383900,disputedFen:0,refundFen:5250,
  usage:{...performance,transportEvidenceId:'proof',adjustmentEvidenceId:null,transportFen:4200},costs:[],
  lines:lines.map(l=>({key:l.key,paidFen:l.amountFen,costFen:l.key==='transport'?4200:l.amountFen,refundFen:l.key==='transport'?5250:0,disputedFen:0}))};
 const input={...item,lines,transferStarted:true,performance,amountFen:a.paidFen,assessment:a,events:[{...item.events[0],assessment:a}]};
 const done=single(input);
 assert.deepEqual(done.files,['proof']);assert.equal(done.performance.returnId,'back');
 assert.equal(done.detail.lines[2].cost,'42.00');assert.equal(done.detail.refund,'52.50');
 assert.match(done.detail.cause,/提前/);
 for(const bad of [{returnId:'x'},{days:4},{transportCapFen:9451},{deliveredAt:performance.returnedAt}])
  assert.throws(()=>single({...input,performance:{...performance,...bad}}));
 assert.throws(()=>single({...input,canRequest:true}));
 assert.throws(()=>single({...input,performance:undefined}));
});
test('only note and revision go into the authenticated command, a different owner cannot open evidence',async()=>{
 let call,owner='first',preview=0;
 const wx={getStorageSync:()=>({customer:{id:owner},token:'local-fixture',expiresAt:'2035-02-01T00:00:00Z'}),
  request:o=>{call=o;o.success({statusCode:200,data:o.method==='GET'?data:{id:'entry',revision:2,kind:'OPINION'}});},
  downloadFile:o=>{owner='other';o.success({statusCode:200,tempFilePath:'tmp',header:{'content-type':'image/jpeg'}});},
  previewImage:()=>preview++};
 const api=create({apiBase:'https://fixture.invalid',appId:'app',storageKey:'s'},wx);
 const [v]=await api.load(scope);const stamp=api.owner();
 await api.send(scope,v,'opinion','有异议','repeat-123',stamp);
 assert.deepEqual(call.data,{revision:1,idempotencyKey:'repeat-123',note:'有异议'});
 assert.match(call.url,/orders\/o\/designations\/d\/settlements\/p\/opinion$/);
 assert.equal(call.header['X-Miniapp-Appid'],'app');
 for(const cmd of ['request','assessment','review'])await assert.rejects(api.send(scope,v,cmd,'异议','test-12345',stamp));
 await assert.rejects(api.open(scope,v,'unknown',stamp));await assert.rejects(api.open(scope,v,'proof',stamp));assert.equal(preview,0);
});
test('hiding the statement and switching customer suppresses stale content',async()=>{
 let page,owner='first',resolve;
 const api={owner:()=>owner,load:()=>new Promise(r=>{resolve=r;})};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/exchange/settlement/index.js'),'utf8'),{
  wx:{},Page:p=>{page={...p,setData(fields){Object.assign(this.data,fields);}};},
  require:id=>id==='./api'?{create:()=>api}:{}
 });
 page.onLoad(scope);
 const inflight=page.onShow();page.onHide();resolve(read(data,scope));await inflight;
 assert.equal(page.data.row,null);const other=page.onShow();owner='other';resolve(read(data,scope));await other;
 assert.equal(page.data.row,null);assert.ok(!JSON.stringify(page.data).includes('单次运输'));
});
