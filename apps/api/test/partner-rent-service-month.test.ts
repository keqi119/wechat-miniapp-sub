import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {prepaidMonthMs} from '../src/luxury-subscription/monthly-policy';
import {projectServiceMonth,paidBaseRent,segmentClock,serviceMonthsTouched,serviceSlots,type ServiceSupply} from '../src/partners/rent-service-month';

const day=86400000,start=Date.parse('2026-11-28T10:00:00+08:00'),now=start+180*day;
const orderId='o',customerId='c';
const bill={id:'line1',customerId,orderId,amount:3699900,paidAmount:3699900,type:'SUBSCRIPTION',sequence:1,status:'PAID',
 adjustments:[],segmentReductions:[],credits:[],depositApplications:[],payments:[{id:'p',billId:'line1',status:'SUCCEEDED',
 customerId,providerTransactionId:'verified',amount:3699900,refunds:[],succeededAt:new Date(start-1),allocations:[]}]};
const money=(changes:any={})=>paidBaseRent({...bill,...changes},orderId,customerId,3699900,now);
const seg=(id:string,a:number,b:number|null)=>({segmentId:id,deliveredAt:new Date(start+a*day),returnedAt:b===null?null:new Date(start+b*day)});
const clock=(...rows:ReturnType<typeof seg>[])=>segmentClock(rows,new Date(start+365*day),6,now);
const drive=(id:string,segmentId:string,vehicle:string,a:number,b:number,fixed=false):ServiceSupply=>({
 drive:{id,segmentId,orderId,customerId,ownerId:'owner-'+vehicle,agreementVersionId:'signed-'+vehicle,vehicleId:vehicle,
  startAt:start+a*day,endAt:start+b*day,mode:fixed?'FIXED_RENT':'REVENUE_SHARE',partnerRateBps:fixed?null:7500,
  digest:canonicalHash({id}),vin:'VIN-'+vehicle,source:'MAIN',deliveryId:'out-'+id,returnId:'in-'+id,receiptId:'rcpt-'+id} as any,
 rounding:fixed?null:'LARGEST_REMAINDER',partialReceipt:fixed?null:'SOURCE_LINE'});
const first=drive('1','s1','A',0,20),second=drive('2','s1','B',20,30,true);
const project=(updates:any={})=>projectServiceMonth({orderId,customerId,month:1,subscriptionId:'s',
  clock:clock(seg('s1',0,30)),funds:money(),supplies:[first,second],...updates});
test('结束后新交车不归入之前的服务月，同一段后续用车不改写已核试算',()=>{
 const c=segmentClock([seg('s1',0,44)],new Date(start+35*day),6,now);
 assert.deepEqual(serviceMonthsTouched(c,drive('post','s1','A',36,42).drive),[]);
 assert.deepEqual(serviceMonthsTouched(c,drive('cross','s1','A',26,44).drive),[1,2]);
 const scoped=serviceSlots(c,[1]);
 assert.deepEqual(scoped.map(s=>[s.start,s.end]),[[start,start+30*day]]);
 assert.deepEqual(serviceSlots(c,[2]).map(s=>[s.start,s.end]),[[start+30*day,start+35*day]]);
 assert.equal(project({clock:c}).sourceHash,project().sourceHash);
 const paused=clock(seg('x',0,10),seg('y',28,70));
 assert.deepEqual(serviceSlots(paused,[1]).map(s=>[s.start,s.end]),[[start,start+10*day],[start+28*day,start+48*day]]);
});

const invalid=(e:any)=>e.getResponse?.().error?.code==='C03_MONTH_SOURCE';

test('签约月租 36999 元，履约 20 天及 10 天，保底不重复分成，原始费用行只分配一次',()=>{
 const p=project();
 assert.equal(p.state,'READY');assert.equal(p.coveredMs,prepaidMonthMs);
 assert.deepEqual(p.lines.map(x=>[x.basisFen,x.partnerFen,x.platformFen]),[[2466600,1849950,616650],[1233300,0,1233300]]);
 assert.equal(p.lines[1].mode,'FIXED_RENT');
 assert.equal(p.billId,'line1');
 assert.deepEqual(p,project({supplies:[second,first]}));
 assert.equal(p.lines[0].from,new Date(start).toISOString());
 assert.equal(p.lines[0].to,new Date(start+20*day).toISOString());
});

test('10 天暂停后保留 20 天，同一 VIN 回用分开列，真实交接跨服务月按毫秒截取',()=>{
 const data={clock:clock(seg('s1',0,10),seg('s2',50,103)),supplies:[drive('x','s1','A',0,10),drive('z','s2','A',50,103)]};
 const p=project(data),q=project({...data,month:2,funds:money({sequence:3})});
 assert.deepEqual(p.lines.map(x=>[x.assignmentId,x.durationMs,x.basisFen]),[['x',10*day,1233300],['z',20*day,2466600]]);
 assert.equal(p.lines[1].from,new Date(start+50*day).toISOString());
 assert.equal(p.lines[1].to,new Date(start+70*day).toISOString());
 assert.equal(q.lines[0].from,p.lines[1].to);assert.equal(q.lines[0].durationMs,30*day);
 assert.equal(q.lines[0].basisFen,3699900);
 assert.equal(project({...data,month:3}).state,'INCOMPLETE');
 assert.equal(project({...data,month:3}).lines.length,0);
 const cycle=project({supplies:[drive('a','s1','A',0,10),drive('b','s1','B',10,18),drive('c','s1','A',18,30)]});
 assert.deepEqual(cycle.lines.map(x=>x.assignmentId),['a','b','c']);
});

test('未交还、重叠、缺段、外单或未约定舍入均不得归集，不影响已闭合的其他服务月',()=>{
 const open=project({clock:clock(seg('s1',0,null)),supplies:[first]});
 assert.equal(open.state,'HANDOVER');assert.deepEqual(open.lines,[]);
 assert.equal(project({supplies:[first]}).state,'HANDOVER');
 assert.throws(()=>project({supplies:[first,first,second]}),invalid);
 assert.throws(()=>project({supplies:[first,drive('d','s1','B',19,30)]}),invalid);
 assert.throws(()=>project({supplies:[{...first,drive:{...first.drive,customerId:'other'}},second]}),invalid);
 assert.throws(()=>clock(seg('s1',0,10),seg('s2',9,11)),invalid);
 assert.equal(project({supplies:[{...first,rounding:'AS_SIGNED'},second]}).state,'AGREEMENT');
 assert.equal(project({clock:clock(seg('s1',0,30),seg('s2',40,null))}).state,'READY');
});

test('收款要有渠道成功凭证，补记未核实、来源不明、冲减和未退回的待处理款不能分成',()=>{
 const pay=bill.payments[0];
 for(const updates of [{payments:[],paidAmount:0,status:'PENDING'},
  ...[{reconciliationRequired:true},{providerTransactionId:null},{succeededAt:null},{status:'FAILED'},
   {succeededAt:new Date(now+1)},{customerId:'other'},{id:''},{billId:'else'},
   {refunds:[{id:'pending',paymentId:'p',customerId,status:'PROCESSING',amount:10}]}].map(f=>({payments:[{...pay,...f}]})),
   {payments:[pay,pay]},{paidAmount:300},{status:'VOID'},{credits:[{amount:100}]},{adjustments:[{amount:100}]}]){
  assert.equal(project({funds:money(updates)}).state,'FUNDS');
 }
 for(const f of [{orderId:'other'},{customerId:'other'},{amount:3699800},{type:'DEPOSIT'}])assert.throws(()=>money(f),invalid);
 assert.equal(money().payments[0].id,'p');
 assert.equal(money().payments[0].occurredAt,new Date(start-1).toISOString());
});

test('已核销同一原租金行的部分收款仅在车辆时段明确时试算，未签明的另行核定',()=>{
 const funds=money({status:'PENDING',payments:[{...bill.payments[0],amount:123450}],paidAmount:123450});
 assert.equal(project({funds}).state,'PARTIAL');
 const one=drive('x','s1','A',0,30);
 const p=project({funds,supplies:[one]});
 assert.equal(p.state,'READY');assert.equal(p.lines[0].basisFen,123450);assert.equal(p.lines[0].partnerFen,92588);
 assert.equal(project({funds,supplies:[{...one,partialReceipt:'AS_SIGNED'}]}).state,'PARTIAL');
});

test('实收租金和保证金实际核销只合并一次，存在被释放记录时先待核',()=>{
 const app={id:'D1',orderId,customerId,targetBillId:'line1',sourceDepositBillId:'deposit',sourcePaymentId:'source',settlementId:'finish',amount:99900};
 const settlement={id:'finish',orderId,customerId,status:'EXECUTED',source:{orderId},sourceHash:canonicalHash({orderId})};
 const source={...app,settlementHash:settlement.sourceHash};
 const a={...app,settlement,source,sourceHash:canonicalHash(source),releases:[],createdAt:new Date(start+70*day)};
 const paid={payments:[{...bill.payments[0],amount:3600000}],paidAmount:3600000,depositApplications:[a]};
 assert.equal(money(paid).depositFen,99900);assert.equal(money(paid).cashFen,3600000);
 assert.equal(project({funds:money(paid)}).lines[0].basisFen,2466600);
 for(const d of [{sourceHash:'changed'},{targetBillId:'other'},{releases:[{}]},{createdAt:new Date(now+1)}])
  assert.equal(project({funds:money({...paid,depositApplications:[{...a,...d}]})}).state,'FUNDS');
});
