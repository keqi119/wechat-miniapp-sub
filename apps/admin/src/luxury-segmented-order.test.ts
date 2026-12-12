import test from 'node:test';import assert from 'node:assert/strict';
import {readSubscription,isSegmentedOrder,segmentVehicleBody,useDuration,canApprovePause} from './luxury/segmented-model.ts';
const row={id:'sub',orderId:'o',revision:1,status:'PAUSED',contractEffectiveAt:'2026-12-01T00:00:00Z',validUntil:'2027-12-01T00:00:00Z',monthlyFeeAmount:2000000,minimumPaidMonths:3,availableMonths:5,depositRequiredAmount:4000000,usedMonths:1,paidMonths:1,remainingMonths:4,minimumUnpaidMonths:2,monthlyAllowanceKm:2000,excessMileagePriceAmount:1500,currentSegment:null,segments:[],canRequestSegment:true,blockers:[]};
const day=86400000;
const monthly={...row,billingPolicy:'MAINCAR_30D_PREPAID_V1',availableMonths:6,usedMonths:10/30,remainingMonths:170/30,
 monthlyUse:{status:'PAUSED',startedAt:row.contractEffectiveAt,validUntil:row.validUntil,startedMonths:1,usedMs:10*day,remainingMs:170*day,expiredMs:0,currentMonthRemainingMs:20*day},
 monthlyPayment:{requiredSequence:null,requiredAmount:0,nextDueAt:null,prepaidRemainingMs:20*day}};
test('monthly balances preserve a partial month and never round up use',()=>{
 const s=readSubscription(monthly,'o');
 assert.equal(useDuration(s.monthlyUse!.remainingMs),'170 天');assert.equal(useDuration(s.monthlyPayment!.prepaidRemainingMs),'20 天');
 assert.equal(useDuration(60_000),'1 分钟');assert.equal(useDuration(day+3_600_000+60_000),'1 天 1 小时 1 分钟');
 assert.equal(useDuration(59_999),'不足 1 分钟');
 for(const patch of [{monthlyUse:undefined},{monthlyPayment:undefined},{monthlyUse:{...monthly.monthlyUse,remainingMs:171*day}},{monthlyPayment:{...monthly.monthlyPayment,requiredAmount:-1}},{billingPolicy:'UNKNOWN'}])
  assert.throws(()=>readSubscription({...monthly,...patch},'o'));
});
test('before actual delivery the annual clock is not running and only one payment is due',()=>{
 const upcoming={...monthly,validUntil:null,monthlyUse:{status:'NOT_STARTED',startedAt:null,validUntil:null,startedMonths:0,usedMs:0,remainingMs:180*day,expiredMs:0,currentMonthRemainingMs:0},
  monthlyPayment:{requiredSequence:1,requiredAmount:monthly.monthlyFeeAmount,nextDueAt:null,prepaidRemainingMs:0}};
 assert.equal(readSubscription(upcoming,'o').validUntil,null);
 assert.throws(()=>readSubscription({...upcoming,billingPolicy:undefined},'o'));
 assert.throws(()=>readSubscription({...upcoming,monthlyPayment:{...upcoming.monthlyPayment,requiredAmount:6*monthly.monthlyFeeAmount}},'o'));
});
test('pause approval is limited to the active requested segment and its explicitly allowed action',()=>{
 const active={id:'s',revision:1,sequence:1,status:'ACTIVE',months:1,deliveryHandoverId:'delivery',actualDeliveryAt:row.contractEffectiveAt,returnRequestedAt:'2026-12-10T04:00:00Z',requestedReturnDate:'2026-12-11',canApprovePause:true,availableActions:['APPROVE_PAUSE'],bills:[]};
 const current=readSubscription({...monthly,status:'ACTIVE',monthlyUse:{...monthly.monthlyUse,status:'ACTIVE'},currentSegment:active,segments:[active]},'o');
 const segment=current.segments[0];
 assert.equal(canApprovePause(current,segment),true);
 for(const change of [{availableActions:[]},{canApprovePause:false},{pauseApprovedAt:row.contractEffectiveAt},{id:'other'},{status:'RETURNED'},{actualReturnAt:row.validUntil},{deliveryHandoverId:''},{returnHandoverId:'received'}])
  assert.equal(canApprovePause(current,{...segment,...change}),false);
 assert.equal(canApprovePause({...current,billingPolicy:undefined},segment),false);
});
