import assert from 'node:assert/strict';
import test from 'node:test';
import {flexMillis} from '../src/luxury-blindbox/flex-policy';
import {drawExitAmounts,drawMaturityAmounts} from '../src/luxury-blindbox/maturity-policy';
import {splitDrawMaturityFunds} from '../src/luxury-blindbox/maturity-funds';

const monthlyFen=3300000,depositFen=2*monthlyFen;
const f={months:6,monthlyFen,paidMonths:1,usedMs:flexMillis.period,depositFen,depositReceivedFen:depositFen,
 priorAppliedFen:0,priorReturnedFen:0,priorReservedFen:0};
const proof={paymentId:'receipt',billId:'bill',amount:depositFen,applied:0,returned:0,reserved:0,available:depositFen};
test('R5 ordinary early release charges at most a single outstanding month and no maturity top-up',()=>{
 for(const paidMonths of [1,2,3,4]){
  const a=drawExitAmounts({...f,paidMonths,usedMs:paidMonths*flexMillis.period},'VOLUNTARY_EXIT');
  assert.equal(a.chargeFen,paidMonths<3?monthlyFen:0);assert.equal(a.depositUseFen,0);
  assert.equal(a.balanceDueFen,a.chargeFen);assert.equal(a.termination.cause,'VOLUNTARY_EXIT');
  assert.equal(a.refundFen,depositFen);assert.equal(a.expiredMs,0);
  assert.deepEqual(splitDrawMaturityFunds(a,[proof]),[{paymentId:'receipt',billId:'bill',applyFen:0,refundFen:depositFen}]);
  assert.throws(()=>splitDrawMaturityFunds({...a,chargeFen:a.chargeFen+1},[proof]));
 }
 assert.equal(drawMaturityAmounts(f,0).depositUseFen,depositFen);
});
test('R5 supplier and statutory exits are separate from voluntary early release',()=>{
 for(const cause of ['PROVIDER_EXIT','STATUTORY_EXIT'] as const){
  const a=drawExitAmounts({...f,priorReservedFen:101},cause);
  assert.equal(a.chargeFen,0);assert.equal(a.refundFen,depositFen-101);
  assert.equal(a.termination.cause,cause);assert.equal(a.depositUseFen,0);
 }
});
test('no unsupported cause, invented partial-month price or already consumed order',()=>{
 assert.throws(()=>drawExitAmounts(f,'CUSTOMER' as never));
 assert.throws(()=>drawExitAmounts({...f,usedMs:f.usedMs-1},'VOLUNTARY_EXIT'));
 assert.throws(()=>drawExitAmounts({...f,usedMs:6*f.usedMs,paidMonths:6},'VOLUNTARY_EXIT'));
});
test('R5 an approved B07 partial exit uses signed mileage and separately reviewed rent, never on pause',()=>{
 const usedMs=40*86400000,facts={...f,usedMs,paidMonths:2},basis={finalRentFen:1100000,monthlyKm:1500,verifiedKm:530};
 const a=drawExitAmounts(facts,'VOLUNTARY_EXIT',basis);
 assert.equal(a.paidRentFen,6600000);assert.equal(a.chargeFen,monthlyFen);
 assert.equal(a.termination.validRentFen,4400000);assert.equal(a.termination.rentRefundFen,2200000);
 assert.equal(a.termination.lastMonth?.allowanceKm,500);
 assert.equal(a.outstandingFen,5500000);assert.equal(a.excludedFen,a.outstandingFen);
 assert.equal(a.depositUseFen,0);assert.equal(a.refundFen,depositFen);
 assert.deepEqual(splitDrawMaturityFunds(a,[proof]),[{paymentId:'receipt',billId:'bill',applyFen:0,refundFen:depositFen}]);
 const revised=drawExitAmounts({...facts,usedMs:usedMs+1},'VOLUNTARY_EXIT',basis);
 assert.equal(revised.termination.lastMonth?.allowanceKm,501);
 const cap=drawExitAmounts({...facts,usedMs:70*86400000,paidMonths:3},'VOLUNTARY_EXIT',basis);
 assert.equal(cap.chargeFen,2200000);
 assert.equal(drawExitAmounts({...facts,usedMs:100*86400000,paidMonths:4},'VOLUNTARY_EXIT',basis).chargeFen,0);
 assert.throws(()=>drawExitAmounts(f,'VOLUNTARY_EXIT',basis));
 for(const update of [{finalRentFen:-1},{finalRentFen:monthlyFen+1},{finalRentFen:3.5},{monthlyKm:0},{reviewedKm:505}])
  assert.throws(()=>drawExitAmounts(facts,'VOLUNTARY_EXIT',{...basis,...update}));
 assert.throws(()=>splitDrawMaturityFunds({...a,termination:{...a.termination,rentRefundFen:0}},[proof]));
 for(const cause of ['PROVIDER_EXIT','STATUTORY_EXIT'] as const){
  assert.throws(()=>drawExitAmounts(facts,cause,basis));
  assert.throws(()=>drawExitAmounts(facts,cause,{...basis,reviewedKm:1501}));
  const excused=drawExitAmounts(facts,cause,{...basis,reviewedKm:1301});
  assert.equal(excused.termination.lastMonth?.allowanceKm,1301);assert.equal(excused.chargeFen,0);
 }
 assert.equal(drawMaturityAmounts(facts,0).chargeFen,monthlyFen);
});
