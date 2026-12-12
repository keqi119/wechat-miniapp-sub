import assert from 'node:assert/strict';
import test from 'node:test';
import {isMonthlyMainCar,monthlyBillingPolicy,monthlyTermMonths,monthlyUseBalance,monthlyPaymentPlan,
 monthlyMaturitySettlement,type MonthlyUsePeriod} from '../src/luxury-subscription/monthly-policy';

const start=new Date('2027-01-31T15:59:00.375+08:00');
const day=86_400_000;
const at=(days:number)=>new Date(+start+day*days);
const delivery=(name:string,days:number):MonthlyUsePeriod=>({segmentId:name,deliveryHandoverId:'hand-'+name,deliveredAt:at(days)});
const paused=(name:string,from:number,to:number):MonthlyUsePeriod=>({...delivery(name,from),
 pauseApprovalId:'approval-'+name,pauseApprovedAt:at(to-1),returnHandoverId:'receive-'+name,returnedAt:at(to)});
const use=(asOf:Date,periods:MonthlyUsePeriod[],months=6)=>monthlyUseBalance({months,asOf,periods});
const fee=3_000_000;
const plan=(asOf:Date,periods:MonthlyUsePeriod[],paidSequences:number[])=>monthlyPaymentPlan({months:6,monthlyFeeAmount:fee,asOf,periods,paidSequences});

test('the frozen monthly marker belongs to main-car orders only, old R4 and unrelated products stay isolated',()=>{
 assert.equal(monthlyBillingPolicy,'MAINCAR_30D_PREPAID_V1');
 const source={businessKind:'LUXURY_MAINCAR',finalPlanSnapshot:{mainCarSnapshot:{
  schema:'LUXURY_MAINCAR_SEGMENTED_V1',billingPolicy:monthlyBillingPolicy,months:6}}};
 assert.equal(isMonthlyMainCar(source),true);
 for(const businessKind of ['LUXURY_BLIND_BOX','STANDARD_SUBSCRIPTION','LUXURY_LEGACY'])assert.equal(isMonthlyMainCar({...source,businessKind}),false);
 assert.equal(isMonthlyMainCar({...source,finalPlanSnapshot:{mainCarSnapshot:{documentRelease:'R4',schema:'LUXURY_MAINCAR_SEGMENTED_V1'}}}),false);
 assert.equal(isMonthlyMainCar({businessKind:'LUXURY_MAINCAR',billingPolicy:monthlyBillingPolicy}),false);
 for(const value of [3,6,12])assert.equal(monthlyTermMonths(value),value);
 for(const value of [0,1,2,4,5,7,11,13,'6',3.5,null,undefined])assert.throws(()=>monthlyTermMonths(value));
});

test('one paid month is 720 real hours, eligibility starts only at first physical delivery',()=>{
 const before=use(at(-1),[]);
 assert.equal(before.status,'NOT_STARTED');
 assert.equal(before.validUntil,null);
 assert.equal(before.remainingMs,180*day);
 assert.equal(plan(at(-1),[],[]).requiredSequence,1);
 assert.equal(plan(at(-1),[],[]).requiredAmount,fee);
 const first=[delivery('a',0)];
 assert.equal(use(start,first).validUntil?.toISOString(),'2028-01-31T07:59:00.375Z');
 assert.equal(use(at(28),first).currentMonthRemainingMs,2*day);
 assert.equal(plan(at(28),first,[1]).nextDueAt?.toISOString(),at(30).toISOString());
 assert.equal(plan(new Date(+at(30)-1),first,[1]).requiredAmount,0);
 assert.equal(plan(at(30),first,[1]).requiredSequence,2);
 assert.equal(plan(at(30),first,[1,2]).requiredAmount,0);
 const leap=new Date('2028-02-29T09:00:01+08:00');
 const leapUse=use(leap,[{...delivery('a',0),deliveredAt:leap}]);
 assert.equal(leapUse.validUntil?.toISOString(),'2029-02-28T01:00:01.000Z');
});

test('approval alone never pauses, receipt without approval cannot be used to resume or infer liability',()=>{
 const approved={...delivery('a',0),pauseApprovalId:'approved-a',pauseApprovedAt:at(8)};
 assert.equal(use(at(10),[approved]).status,'ACTIVE');
 assert.equal(use(at(10),[approved]).usedMs,10*day);
 const unapproved={...delivery('a',0),returnHandoverId:'receipt',returnedAt:at(10)};
 const review=use(at(13),[unapproved]);
 assert.equal(review.status,'RETURN_REVIEW');
 assert.equal(review.inCustody,false);
 assert.equal(review.canResume,false);
 assert.equal(plan(at(13),[unapproved],[1]).requiredAmount,0);
 assert.throws(()=>use(at(16),[unapproved,delivery('b',15)]));
 assert.throws(()=>use(at(16),[{...unapproved,pauseApprovalId:'approval-after',pauseApprovedAt:at(11)},delivery('b',15)]));
});

test('day 10 pause preserves 20 paid days and all future months, a second delivery continues the original paid month',()=>{
 const first=paused('a',0,10);
 const idle=use(at(100),[first]);
 assert.equal(idle.status,'PAUSED');
 assert.equal(idle.usedMs,10*day);
 assert.equal(idle.remainingMs,170*day);
 assert.equal(idle.currentMonthRemainingMs,20*day);
 assert.equal(plan(at(100),[first],[1]).prepaidRemainingMs,20*day);
 assert.equal(plan(at(100),[first],[1]).requiredAmount,0);
 assert.equal(plan(at(100),[first],[1]).nextDueAt,null);
 const second=[first,delivery('b',101)];
 assert.equal(plan(at(101),second,[1]).nextDueAt?.toISOString(),at(121).toISOString());
 assert.equal(plan(at(120),second,[1]).requiredAmount,0);
 assert.equal(plan(at(121),second,[1]).requiredSequence,2);
 assert.equal(use(at(122),second).usedMs,31*day);
 assert.equal(use(at(122),second).currentMonthRemainingMs,29*day);
 const exact=[first,paused('b',101,121)];
 assert.equal(use(at(122),exact).startedMonths,1);
 assert.equal(plan(at(122),exact,[1]).requiredSequence,2);
 assert.equal(plan(at(122),exact,[1]).nextDueAt,null);
});

test('only active time advances a monthly due date and a missed prepayment never moves forward with each read',()=>{
 const split=[paused('a',0,10),paused('b',20,25),delivery('c',40)];
 assert.equal(plan(at(41),split,[1]).nextDueAt?.toISOString(),at(55).toISOString());
 assert.equal(plan(at(58),split,[1]).nextDueAt?.toISOString(),at(55).toISOString());
 assert.equal(plan(at(60),split,[1]).nextDueAt?.toISOString(),at(55).toISOString());
 assert.equal(plan(at(60),split,[1,2]).nextDueAt?.toISOString(),at(85).toISOString());
 const resumed=[paused('a',0,30),delivery('b',100)];
 assert.equal(plan(at(110),resumed,[1]).nextDueAt?.toISOString(),at(100).toISOString());
 assert.equal(plan(at(110),resumed,[1,2]).nextDueAt?.toISOString(),at(130).toISOString());
});

test('fractional days carry exactly across handovers and annual expiry discards the remaining time without adding another month',()=>{
 const period={...paused('a',0,10),returnedAt:new Date(+at(10)+123)};
 const reactivated=[period,delivery('b',346)];
 const prior=use(new Date(+at(365)-1),reactivated);
 assert.equal(prior.usedMs,29*day+122);
 assert.equal(plan(at(364),reactivated,[1]).nextDueAt,null);
 const expired=use(at(365),reactivated);
 assert.equal(expired.status,'EXPIRED');
 assert.equal(expired.inCustody,true);
 assert.equal(expired.remainingMs,0);
 assert.equal(expired.expiredMs,151*day-123);
 assert.equal(plan(at(366),reactivated,[1]).requiredAmount,0);
 assert.equal(plan(at(366),reactivated,[1]).prepaidRemainingMs,0);
 assert.throws(()=>use(at(366),[period,delivery('b',365)]));
 const exhausted=use(at(91),[delivery('a',0)],3);
 assert.equal(exhausted.status,'EXHAUSTED');
 assert.equal(exhausted.usedMs,90*day);
 assert.equal(exhausted.inCustody,true);
 assert.equal(exhausted.canResume,false);
});

test('reject mismatched, duplicate, overlapping, future and incomplete evidence or paid-month sequences',()=>{
 const prior=paused('a',0,10);
 for(const periods of [[prior,delivery('b',9)],[prior,delivery('a',12)],[prior,{...delivery('b',11),deliveryHandoverId:'hand-a'}],
  [prior,{...paused('b',11,17),pauseApprovalId:prior.pauseApprovalId}],[delivery('a',0),delivery('b',20)],
  [{...prior,returnedAt:undefined}],[{...prior,pauseApprovalId:undefined}],[delivery('a',41)],
  [{...prior,returnedAt:at(-1)}],[{...prior,returnedAt:at(50)}],[{...prior,deliveryHandoverId:' '}]])
  assert.throws(()=>use(at(40),periods));
 for(const paid of [[1,1],[2],[1,3],[1,2,3,4,5,6,7],[0]])assert.throws(()=>plan(at(40),[prior],paid));
});

test('maturity adds only the three-month minimum shortfall, subtracts existing receivables once and separates deposit from rent',()=>{
 const base={months:6,monthlyFeeAmount:fee,paidRentAmount:fee,existingRentDebtAmount:0,depositAvailableAmount:2*fee};
 for(const months of [3,6,12]){
  const result=monthlyMaturitySettlement({...base,months});
  assert.equal(result.chargeAmount,2*fee);
  assert.equal(result.depositAppliedAmount,2*fee);
  assert.equal(result.additionalPaymentAmount,0);
  assert.equal(result.refundAmount,0);
 }
 const debt=monthlyMaturitySettlement({...base,existingRentDebtAmount:fee,otherDebtAmount:20_199,commitmentCreditAmount:10_099});
 assert.equal(debt.chargeAmount,fee-10_099);
 assert.equal(debt.totalDebtAmount,fee*2+10_100);
 assert.equal(debt.additionalPaymentAmount,10_100);
 const done=monthlyMaturitySettlement({...base,paidRentAmount:fee*4});
 assert.equal(done.chargeAmount,0);
 assert.equal(done.refundAmount,fee*2);
 assert.throws(()=>monthlyMaturitySettlement({...base,months:4}));
 for(const invalid of [{paidRentAmount:-1},{depositAvailableAmount:5.5},{monthlyFeeAmount:715827883},{otherDebtAmount:2147483647}])
  assert.throws(()=>monthlyMaturitySettlement({...base,...invalid}));
});
