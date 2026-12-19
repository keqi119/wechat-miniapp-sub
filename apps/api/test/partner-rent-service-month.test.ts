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

const tail={kind:'EXIT',usedMs:10*day,returnedFen:2466600,postHash:'a'.repeat(64),proofHash:'b'.repeat(64)};
function draw(id:string,vehicle:string,from:number,to:number,fixed=false):ServiceSupply{
 const s=drive(id,id,vehicle,from,to,fixed);
 return {...s,drive:{...s.drive,source:'DRAW'}};
}
const last=draw('tail','B',0,10);
const returned={clock:clock(seg('tail',0,10)),supplies:[last]};
test('R5 末月只在已确认结清时按实际交付归集，原收、退回和未履约不能重复计入',()=>{
 assert.equal(project(returned).state,'INCOMPLETE');
 const result=project({...returned,terminal:tail});
 assert.equal(result.state,'READY');
 assert.equal(result.usedMs,10*day);assert.equal(result.coveredMs,10*day);
 assert.equal(result.grossFen,3699900);assert.equal(result.cashFen,3699900);
 assert.equal(result.lines[0].basisFen,1233300);assert.equal(result.lines[0].partnerFen,924975);
 assert.equal(result.terminal?.eligibleFen,1233300);
 assert.equal(result.terminal?.netFen,1233300);assert.equal(result.terminal?.excludedFen,0);
 const lapse=project({...returned,terminal:{...tail,kind:'EXPIRED',returnedFen:0}});
 assert.equal(lapse.state,'READY');assert.equal(lapse.terminal?.eligibleFen,1233300);
 assert.equal(lapse.terminal?.netFen,3699900);assert.equal(lapse.terminal?.excludedFen,2466600);
 assert.notEqual(lapse.sourceHash,result.sourceHash);
 for(const prop of ['postHash','proofHash']){
  assert.notEqual(project({...returned,terminal:{...tail,[prop]:'9'.repeat(64)}}).sourceHash,result.sourceHash);
 }
});
test('R5 末月保底车辆只分配基数，未供车余量独立保留，跨车减免不擅自分配',()=>{
 const events={clock:clock(seg('a',0,4),seg('b',11,17)),
  supplies:[draw('a','A',0,4),draw('b','B',11,17,true)]};
 const result=project({...events,terminal:tail});
 assert.equal(result.state,'READY');
 assert.deepEqual(result.lines.map(l=>[l.basisFen,l.partnerFen]),[[493320,369990],[739980,0]]);
 const deducted={...tail,returnedFen:2499900};
 assert.equal(project({...events,terminal:deducted}).state,'PARTIAL');
 assert.equal(project({...returned,terminal:deducted}).lines[0].basisFen,1200000);
 assert.equal(project({...returned,terminal:deducted,supplies:[{...last,partialReceipt:'AS_SIGNED'}]}).state,'PARTIAL');
 assert.equal(project({...returned,terminal:tail,supplies:[{...last,rounding:'AS_SIGNED'}]}).state,'AGREEMENT');
 assert.equal(project({...returned,terminal:tail,supplies:[]}).state,'HANDOVER');
 assert.equal(project({...returned,terminal:tail,funds:money({paidAmount:0,payments:[]})}).state,'FUNDS');
});
test('主驾提前解除和自然到期均按服务月内实际用车归集，不能复用抽卡凭据',()=>{
 const terminal={...tail,line:'MAINCAR' as const};
 const m=drive('main','tail','A',0,8),s=drive('scene','tail','B',8,9),r=drive('restore','tail','A',9,10);
 s.drive.source='SCENE';r.drive.source='RESTORE';
 const end={...returned,terminal,supplies:[m,s,r]};
 const value=project(end);
 assert.equal(value.state,'READY');
 assert.equal(value.terminal?.eligibleFen,1233300);
 assert.equal(value.terminal?.excludedFen,0);
 assert.deepEqual(value.lines.map(l=>l.basisFen),[986640,123330,123330]);
 assert.equal(project({...end,terminal:{...terminal,kind:'EXPIRED',returnedFen:0}}).terminal?.excludedFen,2466600);
 assert.throws(()=>project({...returned,terminal}),invalid);
 assert.throws(()=>project({...end,terminal:tail}),invalid);
 assert.throws(()=>project({...end,terminal:{...terminal,line:'OTHER'}}),invalid);
 assert.throws(()=>project({...end,terminal:{...terminal,returnedFen:100}}),invalid);
});
test('提前结算凭据不得改变主驾或自然月算法，也不能覆盖未交还、时钟错位或错误退款',()=>{
 const end={...returned,terminal:tail};
 for(const patch of [{usedMs:day},{usedMs:0},{postHash:'x'},{proofHash:''},{kind:'EXPIRED'},{kind:'OTHER'},
  {returnedFen:3699901},{returnedFen:-1},{returnedFen:0.5}])
  assert.throws(()=>project({...end,terminal:{...tail,...patch}}),invalid);
 assert.throws(()=>project({...end,clock:clock(seg('tail',0,null))}),invalid);
 assert.throws(()=>project({...end,supplies:[drive('tail','tail','B',0,10)]}),invalid);
 assert.throws(()=>projectServiceMonth({orderId,customerId,month:1,subscriptionId:'s',...end,funds:money()} as any,
   {offset:0,basis:{rule:'R4_DRAW_CALENDAR',from:new Date(start).toISOString(),to:new Date(start+30*day).toISOString(),billingMs:30*day}}),invalid);
});
test('主驾退清未用租金后跨车分摊以已核净额为准，不能把一分尾差当作短收或未履约金额',()=>{
 const fee=3899900;
 const funds=paidBaseRent({...bill,amount:fee,paidAmount:fee,payments:[{...bill.payments[0],amount:fee}]} as any,orderId,customerId,fee,now);
 const a=drive('leg-a','a','A',0,1),b=drive('leg-b','b','B',10,11);
 const data={funds,clock:clock(seg('a',0,1),seg('b',10,11)),supplies:[a,b],
  terminal:{...tail,line:'MAINCAR',usedMs:day*2,returnedFen:3639907}};
 const r=project(data);
 assert.equal(r.state,'READY');
 assert.equal(r.terminal?.netFen,259993);assert.equal(r.terminal?.eligibleFen,259993);
 assert.equal(r.terminal?.excludedFen,0);
 assert.deepEqual(r.lines.map(l=>[l.vehicleId,l.basisFen]),[['A',129997],['B',129996]]);
 assert.equal(project({...data,supplies:[b,a]}).sourceHash,r.sourceHash);
 const fixed=project({...data,supplies:[a,drive('leg-b','b','B',10,11,true)]});
 assert.equal(fixed.state,'READY');assert.equal(fixed.lines[1].partnerFen,0);
 assert.equal(fixed.lines[1].basisFen,129996);
 assert.throws(()=>project({...data,terminal:{...data.terminal,returnedFen:3639906}}),invalid);
 assert.equal(project({...data,terminal:{...data.terminal,line:undefined},supplies:[draw('a','A',0,1),draw('b','B',10,11)]}).state,'PARTIAL');
});
test('主驾末月按真实分钟分段，核销完毕的实收余额不能再被空置行占一分',()=>{
 const fee=3899900,minute=60000;
 const funds=paidBaseRent({...bill,amount:fee,paidAmount:fee,payments:[{...bill.payments[0],amount:fee}]} as any,orderId,customerId,fee,now);
 const a=drive('leg-a','a','A',0,1),b=drive('leg-b','b','B',10,11);
 a.drive.endAt+=2*minute;b.drive.endAt+=6*minute;
 const data={funds,clock:clock({...seg('a',0,1),returnedAt:new Date(a.drive.endAt)},{...seg('b',10,11),returnedAt:new Date(b.drive.endAt)}),
  supplies:[a,b],terminal:{...tail,line:'MAINCAR',usedMs:2888*minute,returnedFen:3639184}};
 const r=project(data);
 assert.equal(r.state,'READY');
 assert.equal(r.terminal?.netFen,260716);
 assert.equal(r.terminal?.excludedFen,0);
 assert.equal(r.lines.reduce((s,l)=>s+l.basisFen,0),260716);
 assert.deepEqual(r.lines.map(l=>l.basisFen),[130177,130539]);
});
