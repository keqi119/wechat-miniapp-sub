import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {projectAdditional,retainedIntervals,type SpecialReceipt} from '../src/partners/rent-additional-policy';
import type {RentDrive} from '../src/partners/rent-performance-policy';

const day=86400000,start=Date.parse('2026-11-28T10:00:00+08:00');
const d={id:'leg',customerId:'c',orderId:'o',vehicleId:'assigned',ownerId:'A',agreementVersionId:'C03-1',
 source:'DESIGNATED',mode:'REVENUE_SHARE',partnerRateBps:7625,startAt:start,endAt:start+3*day,digest:canonicalHash('signed')} as RentDrive;
const designated:SpecialReceipt={kind:'DESIGNATION',billId:'bill',receiptHash:canonicalHash('payment'),decisionHash:canonicalHash('B07'),
 cashFen:854300,depositFen:0,lines:[
 {key:'rent',paidFen:699300,refundFen:399600,costFen:299700,disputedFen:0},
 {key:'service',paidFen:80000,refundFen:0,costFen:80000,disputedFen:0},
 {key:'transport',paidFen:75000,refundFen:0,costFen:75000,disputedFen:0}]};
const project=(change:any={},drive:RentDrive=d)=>projectAdditional(drive,{...designated,...change});
const invalid=(e:any)=>e.getResponse?.().error?.code==='C03_ADDITIONAL_SOURCE';

test('跨出租方七天指定提前交还，只将 6993 元租金冲减至 2997 元，按原实车和比例重算到分',()=>{
 const row=project();
 assert.deepEqual([row.cashFen,row.receivedFen,row.reductionFen,row.basisFen,row.partnerFen,row.platformFen],
  [854300,699300,399600,299700,228521,71179]);
 assert.equal(row.serviceFen,80000);assert.equal(row.transportFen,75000);
 assert.equal(row.partnerReductionFen,533216-228521);
 assert.equal(row.sourceHash,project({lines:[...designated.lines].reverse()}).sourceHash);
 assert.notEqual(row.sourceHash,project({decisionHash:canonicalHash('B07-r2')}).sourceHash);
 assert.notEqual(row.sourceHash,project({}, {...d,agreementVersionId:'C03-2'}).sourceHash);
});
test('仅调整运输和服务不减少实车租金，全部退租金按原金额冲完',()=>{
 const lines=designated.lines.map(l=>({...l,costFen:l.key==='rent'?l.paidFen:0,refundFen:l.key==='rent'?0:l.paidFen}));
 assert.equal(project({lines}).partnerFen,533216);
 const full=project({lines:lines.map(l=>({...l,costFen:0,refundFen:l.paidFen}))});
 assert.equal(full.partnerFen,0);assert.equal(full.partnerReductionFen,533216);
});
test('拒绝无关费用、重复费用、合计不符、争议、未经凭证核定的减少与错误车辆来源',()=>{
 const [rent,service,transport]=designated.lines;
 for(const lines of [[rent,rent],[rent,transport],[service,transport], [rent,service,{...transport,key:'overdue'}],
  [rent,service,{...transport,disputedFen:1}],[{...rent,refundFen:0},service,transport],[{...rent,costFen:-1},service,transport]])
  assert.throws(()=>project({lines}),invalid);
 for(const c of [{kind:'OVERDUE'},{receiptHash:'x'},{decisionHash:''},{cashFen:854299},{cashFen:854299,depositFen:1}])
  assert.throws(()=>project(c),invalid);
 for(const c of [{source:'DRAW'},{mode:'FIXED_RENT',partnerRateBps:null},{endAt:start}])
  assert.throws(()=>project({}, {...d,...c} as RentDrive),invalid);
});

const origin={...d,source:'DRAW' as const,endAt:start+32*day+30*60000};
const terms=[{startAt:start+30*day,endAt:start+30*day+60000},{startAt:start+32*day,endAt:start+34*day}];
const retained:SpecialReceipt={kind:'RETENTION',billId:'b04',receiptHash:canonicalHash('核销'),decisionHash:canonicalHash('B08'),
 cashFen:1500,depositFen:651,minutes:31,intervals:retainedIntervals(origin,terms)};
test('原车留用按有效约定截到实际归还，分段只合计取整一次，排除间隔与超期',()=>{
 const row=projectAdditional(origin,retained);
 assert.deepEqual([row.minutes,row.receivedFen,row.basisFen,row.partnerFen,row.serviceFen,row.transportFen],[31,2151,2151,1640,0,0]);
 assert.equal(row.intervals.length,2);
 assert.equal(row.intervals[1].to,new Date(origin.endAt).toISOString());
 assert.equal(retainedIntervals(origin,[{...terms[0],startAt:origin.endAt+1,endAt:origin.endAt+2}]).length,0);
 assert.throws(()=>retainedIntervals(origin,[terms[0],terms[0]]),invalid);
 assert.throws(()=>retainedIntervals(origin,[{startAt:start,endAt:start+day}]),invalid);
 for(const change of [{minutes:30},{cashFen:1501},{cashFen:-1},{intervals:[]},{depositFen:0}])
  assert.throws(()=>projectAdditional(origin,{...retained,...change}),invalid);
 assert.throws(()=>projectAdditional(d,retained),invalid);
});
