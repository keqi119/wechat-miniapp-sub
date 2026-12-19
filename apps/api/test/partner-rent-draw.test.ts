import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {signedMonths,drawMonth,drawPeriodsTouched} from '../src/partners/rent-draw-month';
import {elapsedClock,serviceMonthsTouched,serviceSlots,type ServiceSupply} from '../src/partners/rent-service-month';
import {flexDeadline,flexMillis} from '../src/luxury-blindbox/flex-policy';

const day=86400000;
const iso=(md:string)=>Date.parse('2028-'+md+'T15:43:11.000+08:00');
const begin=iso('01-31'),finish=iso('04-30'),id='reservation-original';
const calendar=signedMonths(id,new Date(begin),new Date(finish),3);
const supply=(n:string,first:number,last:number,fixed=false):ServiceSupply=>({
 drive:{id:n,orderId:'order',customerId:'c',ownerId:'owner-'+n,vehicleId:'car-'+n,
  agreementVersionId:'v-'+n,mode:fixed?'FIXED_RENT':'REVENUE_SHARE',partnerRateBps:fixed?null:7525,
  deliveryId:'out-'+n,returnId:'in-'+n,receiptId:'receipt-'+n,
  segmentId:id,startAt:first,endAt:last,digest:canonicalHash(n),
  source:n==='B'?'DESIGNATED':'DRAW'} as ServiceSupply['drive'],
 rounding:fixed?null:'LARGEST_REMAINDER',partialReceipt:fixed?null:'SOURCE_LINE'});
const first=supply('A',begin,begin+30*day),second=supply('B',begin+30*day,iso('03-31'),true);
const funds={verified:true,billId:'fee-2',billSequence:2,grossFen:3100000,cashFen:3100000,depositFen:0,
 payments:[{kind:'CASH' as const,occurredAt:new Date(begin-10000).toISOString(),sourceHash:canonicalHash('r'),paymentId:'p',id:'p',amountFen:3100000}]};
const project=(change:any={})=>drawMonth({orderId:'order',customerId:'c',slot:calendar[1],supplies:[first,second],funds,now:finish,...change});
const bad=(e:any)=>e.getResponse?.().error?.code==='C03_MONTH_SOURCE';

test('R5 按原签用量时钟累计，月底、换车重启及第 13 个月仍沿用原档，超额交还不延长权益',()=>{
 const t=flexMillis.period;
 const a=begin+10*day,b=begin+25*day;
 const row=(segmentId:string,from:number,to:number)=>({segmentId,deliveredAt:new Date(from),returnedAt:new Date(to)});
 const result=(n:number,legs:ReturnType<typeof row>[])=>elapsedClock(legs,new Date(flexDeadline(begin,n)),n,t,begin+500*day);
 const clock=result(3,[row('A',begin,a),row('B',b,b+30*day)]);
 const late=supply('B',b,b+30*day);
 const drive={...late.drive,segmentId:'B'};
 assert.deepEqual(serviceMonthsTouched(clock,drive),[1,2]);
 assert.deepEqual(serviceSlots(clock,[1]),[{start:begin,end:a},{start:b,end:b+20*day}]);
 assert.deepEqual(serviceSlots(clock,[2]),[{start:b+20*day,end:b+30*day}]);
 assert.throws(()=>result(3,[row('A',begin,a),row('B',a-1,b)]),bad);
 assert.throws(()=>result(3,[row('A',begin,a),row('A',b,b+20*day)]),bad);
 const resumed=begin+380*day;
 const lateLeg=[row('A',begin,begin+t),row('B',resumed,resumed+t)];
 assert.throws(()=>result(6,lateLeg),bad);
 assert.deepEqual(serviceSlots(result(12,lateLeg),[2]),[{start:resumed,end:resumed+t}]);
 assert.equal(result(3,[row('A',begin,begin+91*day)])[0].end,begin+90*day);
 const limit=flexDeadline(begin,12);
 assert.equal(result(12,[lateLeg[0],row('B',limit-day,limit+1)])[1].end,limit);
});


test('抽卡服务月保留北京时间与原签月末锚点，既有服务月不会在第 720 小时重启',()=>{
 assert.deepEqual(calendar.map(r=>[r.month,r.start,r.end]),[
  [1,begin,iso('02-29')],[2,iso('02-29'),iso('03-31')],[3,iso('03-31'),finish]]);
 assert.deepEqual(drawPeriodsTouched(calendar,first.drive).map(s=>s.month),[1,2]);
 assert.deepEqual(drawPeriodsTouched(calendar,second.drive).map(s=>s.month),[2]);
 const feb=signedMonths('prior',new Date('2027-01-31T20:15:00+08:00'),new Date('2027-04-30T20:15:00+08:00'),3);
 assert.deepEqual(feb.map(x=>(x.end-x.start)/day),[28,31,30]);
 assert.throws(()=>signedMonths(id,new Date(begin),new Date(finish+1),3),bad);
});
test('第 2 服务月实际 31 天，两台实车跨月归集，保底车有时长无额外分成',()=>{
 const p=project();
 assert.equal(p.state,'READY');assert.equal(p.billingMs,31*day);assert.equal(p.usedMs,31*day);
 assert.deepEqual(p.lines.map(r=>[r.durationMs,r.basisFen,r.partnerFen]),[[day,100000,75250],[30*day,3000000,0]]);
 assert.equal(p.lines[0].from,new Date(iso('02-29')).toISOString());
 assert.equal(p.lines[1].to,new Date(iso('03-31')).toISOString());
 assert.equal(p.sourceHash,project({supplies:[second,first],now:finish+day}).sourceHash);
});
test('实车不足整期、交车间隔和预付待核均不把租金平摊给剩余车辆',()=>{
 assert.equal(project({supplies:[first],now:iso('03-15')}).state,'INCOMPLETE');
 const gap=project({supplies:[first,supply('B',second.drive.startAt+60000,second.drive.endAt,true)]});
 assert.equal(gap.state,'HANDOVER');assert.equal(gap.coveredMs,31*day-60000);assert.deepEqual(gap.lines,[]);
 assert.equal(project({funds:{...funds,verified:false}}).state,'FUNDS');
 assert.throws(()=>project({supplies:[first,supply('B',first.drive.endAt-1,second.drive.endAt,true)]}),bad);
 assert.throws(()=>project({funds:{...funds,billSequence:1}}),bad);
 assert.throws(()=>drawPeriodsTouched(calendar,{...first.drive,segmentId:'other'}),bad);
 assert.throws(()=>project({supplies:[{...first,drive:{...first.drive,source:'MAIN'}},second]}),bad);
});
test('实际交车跨过午夜据实起算，授权外的占用不能凑成一个完整月',()=>{
 const at=iso('02-01');
 const actual=signedMonths(id,new Date(begin),new Date(finish),3,new Date(at));
 assert.equal(actual[0].start,at);assert.equal(actual[1].start,iso('03-01'));
 assert.equal(actual[2].end,iso('05-01'));
 assert.equal(actual[2].limit,finish);
 const last=project({slot:actual[2],funds:{...funds,billSequence:3},now:iso('05-02'),
  supplies:[supply('A',iso('04-01'),iso('05-01'))]});
 assert.equal(last.state,'INCOMPLETE');assert.equal(last.coveredMs,29*day);
 assert.equal(last.usedMs,29*day);assert.deepEqual(last.lines,[]);
 assert.throws(()=>signedMonths(id,new Date(begin),new Date(finish),3,new Date(begin-1)),bad);
});
