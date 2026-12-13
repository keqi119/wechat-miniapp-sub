import test from 'node:test';
import assert from 'node:assert/strict';
import {designationDelta,extraAdjustmentKey,extraAdjustmentInput} from '../src/partners/rent-adjustment-policy';
import {additionalClaimKey} from '../src/partners/rent-additional-claim';

const before={billId:'bill',receivedFen:299700,cashFen:389150,depositFen:0,reductionFen:0,
 partnerFen:227772,platformFen:71928,basisFen:299700,partnerReductionFen:0,
 serviceFen:80000,transportFen:9450,minutes:null,intervals:[{from:'a',to:'b'}],sourceHash:'a'.repeat(64)};
const after={...before,reductionFen:99900,partnerReductionFen:75924,basisFen:199800,
 partnerFen:151848,platformFen:47952,sourceHash:'b'.repeat(64)};
const paid=(key:string,paidFen:number,refundFen:number)=>({key,paidFen,refundFen,costFen:paidFen-refundFen});
const parts=(rent=0,service=0,transport=5250)=>[paid('rent',299700,rent),paid('service',80000,service),paid('transport',9450,transport)];
const prev=parts(),next=parts(99900,80000);
test('指定减免仅冲回原车租金对应的已分金额，服务和运输核减分列',()=>{
 assert.deepEqual(designationDelta(before,after,prev,next),{previousFen:227772,updatedFen:151848,deltaFen:-75924,
  previousBasisFen:299700,updatedBasisFen:199800,basisDeltaFen:-99900,platformDeltaFen:-23976,
  serviceRefundFen:80000,transportRefundFen:0});
});
test('第二次按上次核定净额重算，不重复冲回或重算尾分',()=>{
 const end={...after,basisFen:0,partnerFen:0,platformFen:0,partnerReductionFen:227772,reductionFen:299700};
 const x=designationDelta(after,end,next,parts(299700,80000,9450));
 assert.equal(x.transportRefundFen,4200);assert.equal(x.serviceRefundFen,0);
 assert.equal(x.deltaFen,-151848);assert.equal(x.platformDeltaFen,-47952);
 const penny={...after,reductionFen:99901,basisFen:199799,platformFen:47951};
 assert.equal(designationDelta(after,penny,next,parts(99901,80000)).deltaFen,0);
});
test('仅运输和服务费变化不产生租金调减，不能跨账单或跨交接重算',()=>{
 const only=designationDelta(before,{...before,sourceHash:after.sourceHash},prev,parts(0,80000,9450));
 assert.equal(only.basisDeltaFen,0);assert.equal(only.deltaFen,0);assert.equal(only.transportRefundFen,4200);
 for(const changed of [{billId:'other'},{intervals:[]},{cashFen:389151},{partnerFen:0},{basisFen:-1},
  {reductionFen:99900.1},{partnerReductionFen:0},{platformFen:47951},{minutes:30}]){
  assert.throws(()=>designationDelta(before,{...after,...changed},prev,next));
 }
 assert.throws(()=>designationDelta(after,before,next,prev));
 assert.throws(()=>designationDelta(before,after,prev,parts(99901)));
 assert.throws(()=>designationDelta(before,after,prev,[...next,next[0]]));
 assert.throws(()=>designationDelta(before,after,prev,parts(99900,80000,100)));
});
test('更正按已确认的前行唯一占用，不能传入金额、费率或自选原车',()=>{
 const valid={originalLineId:'l',revision:4,idempotencyKey:'synthetic',accountVersionId:'a',
  statementHash:'1'.repeat(64),sourceHash:'2'.repeat(64)};
 assert.deepEqual(extraAdjustmentInput.parse(valid),valid);
 for(const patch of [{amount:1},{rate:7800},{vehicleId:'v'},{originalLineId:''},{sourceHash:'x'},{revision:-1}]){
  assert.throws(()=>extraAdjustmentInput.parse({...valid,...patch}));
 }
 assert.notEqual(extraAdjustmentKey('l'),extraAdjustmentKey('m'));
 assert.notEqual(extraAdjustmentKey('l'),additionalClaimKey('l'));
});
