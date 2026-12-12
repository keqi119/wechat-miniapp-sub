import assert from 'node:assert/strict';
import test from 'node:test';
import {monthlyBillingPolicy,prepaidMonthMs} from '../src/luxury-subscription/monthly-policy';
import {monthlyReservation,monthlySource,monthlySegmentEndAt,monthlyPauseDecision,monthlyUsageSlices,monthlySliceAllowance} from '../src/luxury-subscription/monthly-source';
import {monthlyRentAccounts,nextMonthlyCharge,syncMonthlyRent,settleMonthlyRentAtReturn} from '../src/luxury-subscription/monthly-rent';
import {initializeMonthlyUsagePeriods,readSegmentPeriodAllowance} from '../src/usage/segmented';
import {periodView} from '../src/usage/usage.service';
import {freezeMonthlyApplication} from '../src/luxury-maincar/policy';
import {legacySegmentedCommercialPolicy,segmentedCommercialPolicy} from '../src/luxury-maincar/segmented-policy';
import {freezeBreachGround} from '../src/luxury-subscription/breach-source';
import {initializeSubscription} from '../src/luxury-subscription/lifecycle';
import {previewSubscriptionSettlement} from '../src/luxury-subscription/finance-settlement';
import {monthlyResponsibilityBills} from '../src/luxury-subscription/responsibility-source';
import {ordinaryResponsibilityAmounts} from '../src/luxury-subscription/responsibility-policy';
import {segmentedSceneSource,sceneServiceEndAt} from '../src/luxury-scenarios/service-source';
import {readSceneOccupancy} from '../src/luxury-scenarios/inventory';
import {readSegmentFunding,readSubscriptionView} from '../src/luxury-subscription/read';
import {assertSegmentSource} from '../src/luxury-subscription/read';
import {monthlyResumeInput,segmentRequestInput} from '../src/luxury-subscription/types';
import {canonicalHash} from '../src/customers/types';
import {monthlyTerminationRent,monthlyExitStart} from '../src/luxury-subscription/monthly-termination';
import {unperformedBillSource} from '../src/luxury-scenarios/finance-unperformed';

const day=86400000,at=(days:number)=>new Date(Date.parse('2027-01-01T10:10:11+08:00')+day*days);
const monthlyFeeAmount=3000000,main={schema:'LUXURY_MAINCAR_SEGMENTED_V1',months:6,billingPolicy:monthlyBillingPolicy,monthlyFeeAmount};
const sub={id:'s',orderId:'o',customerId:'c',snapshotHash:'snapshot',snapshot:{mainCarSnapshot:main},minimumPaidMonths:3,availableMonths:6,monthlyFeeAmount,validUntil:at(365),contractEffectiveAt:at(-5)};
const order={id:'o',customerId:'c',businessKind:'LUXURY_MAINCAR',status:'ACTIVE',finalPlanSnapshot:{mainCarSnapshot:main,months:6,monthlyFeeAmount}};
function segment(id:string,from:number,usedDays=0,end?:number){
 const start=new Date(+at(from)+8*3600000).toISOString().slice(0,10);
 const snapshot=monthlyReservation(sub,start,usedDays*day,usedDays?sub.validUntil:null);
 return {id,orderId:'o',customerId:'c',subscriptionId:'s',months:snapshot.months,startDate:new Date(start),endDate:new Date(snapshot.endDate),
  snapshot,snapshotHash:canonicalHash(snapshot),actualDeliveryAt:at(from),deliveryHandoverId:'delivery-'+id,status:end==null?'ACTIVE':'RETURNED',
  ...(end==null?{}:{returnRequestedAt:at(end-2),pauseApprovedAt:at(end-1),pauseApprovedBy:'staff',actualReturnAt:at(end),returnHandoverId:'return-'+id})};
}
const first=segment('a',0),pause=segment('a',0,0,10),resumed=segment('b',50,10);
const rent=(sequence:number,paid=true)=>({id:'b'+sequence,orderId:'o',customerId:'c',sequence,luxurySegmentId:'a',type:'SUBSCRIPTION',status:paid?'PAID':'PENDING',
 amount:monthlyFeeAmount,paidAmount:paid?monthlyFeeAmount:0,payments:paid?[{id:'p'+sequence,billId:'b'+sequence,customerId:'c',providerTransactionId:'test-'+sequence,status:'SUCCEEDED',amount:monthlyFeeAmount,refunds:[],succeededAt:at(-1)}]:[]});

test('only monthly resume takes a date without asking the customer to buy a second block',()=>{
 const input={requestedStartDate:'2027-01-02',revision:1,idempotencyKey:'monthly-resume-01'};
 assert.ok(monthlyResumeInput.safeParse(input).success);
 assert.ok(!monthlyResumeInput.safeParse({...input,months:3}).success);
 assert.ok(!segmentRequestInput.safeParse(input).success);
 assert.ok(segmentRequestInput.safeParse({...input,months:1}).success);
});
test('frozen monthly schedule carries 20 days through a 40-day pause, expiry clips the final segment',()=>{
 assertSegmentSource(first,sub);assertSegmentSource(resumed,sub);
 const state=monthlySource(sub,[pause,resumed],at(53));
 assert.equal(state.balance.usedMs,13*day);
 assert.equal(state.balance.currentMonthRemainingMs,17*day);
 assert.equal(+monthlySegmentEndAt(resumed,sub.validUntil),+at(220));
 assert.equal(+monthlySegmentEndAt(segment('c',361,10),sub.validUntil),+at(365));
 assert.throws(()=>monthlySource(sub,[pause,segment('bad',50,11)],at(53)));
 assert.throws(()=>monthlySource(sub,[{...pause,orderId:'another'}],at(53)));
 assert.throws(()=>monthlySource(sub,[{...pause,pauseApprovedBy:null}],at(53)));
 assert.throws(()=>assertSegmentSource({...first,endDate:at(200)},sub));
});
test('approval requires the current request and real in-custody segment, never creates a pause',()=>{
 const request={...first,revision:2,returnRequestedAt:at(4),requestedReturnDate:at(10)};
 const result=monthlyPauseDecision(request,2,'staff',at(5));
 assert.equal(result.pauseApprovedBy,'staff');assert.equal(+result.pauseApprovedAt,+at(5));
 assert.equal(monthlySource(sub,[{...request,...result}],at(8)).balance.status,'ACTIVE');
 for(const invalid of [first,pause,{...request,revision:3},{...request,actualReturnAt:at(5)},{...request,...result}])
  assert.throws(()=>monthlyPauseDecision(invalid,2,'staff',at(6)));
});
test('only fully funded monthly rent counts, cancelled bills are not a paid month, wrong customer and refunds are blocked',()=>{
 const bills=[rent(1),{...rent(2,false),status:'VOID'},rent(3,false)];
 assert.deepEqual(monthlyRentAccounts(sub,bills).paidSequences,[1]);
 assert.deepEqual(monthlyRentAccounts(sub,[rent(1),{...rent(2),payments:[]}]).paidSequences,[1]);
 assert.deepEqual(monthlyRentAccounts(sub,[{...rent(1),payments:[{...rent(1).payments[0],providerTransactionId:null}]}]).paidSequences,[]);
 assert.deepEqual(monthlyRentAccounts(sub,[{...rent(1),payments:[{...rent(1).payments[0],customerId:'other'}]}]).paidSequences,[]);
 assert.deepEqual(monthlyRentAccounts(sub,[{...rent(1),payments:[{...rent(1).payments[0],refunds:[{status:'PROCESSING',amount:50}]}]}]).paidSequences,[]);
 for(const bad of [{...rent(1),customerId:'other'},{...rent(1),type:'DEPOSIT'},{...rent(1),amount:1}])
  assert.throws(()=>monthlyRentAccounts(sub,[bad]));
});
test('a three-day reminder issues one next month only while active and retains the exact due instant after resuming',()=>{
 const get=(rows:any[],time:number,bills:any[]= [rent(1)])=>nextMonthlyCharge(sub,rows,bills,at(time));
 assert.equal(get([first],26),null);
 assert.equal(+get([first],27)!.dueAt,+at(30));
 assert.equal(get([pause],49),null);
 assert.equal(get([pause,resumed],66),null);
 assert.equal(+get([pause,resumed],67)!.dueAt,+at(70));
 assert.equal(get([pause,resumed],67)!.month,2);
 assert.equal(get([pause,resumed],70,[rent(1),rent(2,false)]),null);
 assert.equal(get([pause,resumed],72,[rent(1),rent(2)]),null);
 assert.equal(get([pause,segment('late',360,10)],364),null);
});
test('billing writes are idempotent and bound to the order, no customer receipt is invented',async()=>{
 const bills:any[]=[rent(1)],sent:any[]=[],logs:any[]=[];
 const tx:any={bill:{findMany:async()=>bills,create:async({data}:any)=>{const row={...data,id:'b2',payments:[]};bills.push(row);return row;}},
  notification:{create:async(row:any)=>sent.push(row)},auditLog:{create:async(row:any)=>logs.push(row)}};
 assert.equal(await syncMonthlyRent(tx,order,sub,[pause,resumed],at(67)),true);
 assert.equal(await syncMonthlyRent(tx,order,sub,[pause,resumed],at(68)),false);
 assert.equal(bills.length,2);assert.equal(bills[1].sequence,2);assert.equal(bills[1].luxurySegmentId,'b');
 assert.equal(bills[1].amount,monthlyFeeAmount);assert.equal(bills[1].status,'PENDING');
 assert.equal(sent.length,1);assert.equal(logs.length,1);
 await assert.rejects(syncMonthlyRent(tx,{...order,customerId:'x'},sub,[pause,resumed],at(69)));
});
test('usage follows 720 hours and never restores the full mileage after a partial-month pause',()=>{
 const rows=monthlyUsageSlices(resumed,at(50),sub.validUntil);
 assert.equal(rows.length,6);
 assert.equal(+rows[0].endsAt,+at(70));assert.equal(+rows[1].endsAt,+at(100));
 assert.equal(rows[0].elapsedBeforeMs,10*day);
 assert.equal(monthlySliceAllowance(1500,0,10*day),500);
 assert.equal(monthlySliceAllowance(1500,10*day,20*day),1000);
 assert.equal(monthlySliceAllowance(1600,0,day)+monthlySliceAllowance(1600,day,prepaidMonthMs-day),1600);
 assert.throws(()=>monthlySliceAllowance(1500,10*day,25*day));
});

test('collection before the next month cancels only an unpaid forecast and leaves existing prepayment untouched',async()=>{
 const bills:any[]=[rent(1),rent(2,false)],voids:any[]=[],created:any[]=[];
 const tx={bill:{findMany:async()=>bills,update:async(row:any)=>voids.push(row),create:async({data}:any)=>{created.push(data);return data;}},
  notification:{create:async()=>{}},auditLog:{create:async()=>{}}};
 await settleMonthlyRentAtReturn(tx,order,sub,first,at(30));
 assert.equal(voids[0].where.id,'b2');assert.equal(voids[0].data.status,'VOID');assert.equal(created.length,0);
 bills[1]=rent(2);
 await settleMonthlyRentAtReturn(tx,order,sub,first,at(29));
 assert.equal(voids.length,1);
 bills.pop();
 await settleMonthlyRentAtReturn(tx,order,sub,first,at(31));
 assert.equal(created.length,1);assert.equal(created[0].sequence,2);
});
test('meters carry the exact paid-month balance after a pause even though no new rent bill exists',async()=>{
 const rows:any[]=[],tx={usagePeriod:{findMany:async()=>rows,aggregate:async()=>({_max:{sequence:6}}),create:async({data}:any)=>rows.push(data)}};
 const pricing={policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',baseAllowanceKm:1500};
 await initializeMonthlyUsagePeriods(tx,order,{...resumed,validUntil:sub.validUntil},{actualAt:at(50),readingKm:500},{id:'account'},pricing);
 assert.equal(rows.length,6);assert.equal(rows[0].sequence,7);assert.equal(rows[0].segmentSequence,1);
 assert.equal(rows[0].pricingSnapshot.monthlySlice.endsAt,at(70).toISOString());
 const read={luxuryServiceSegment:{findUnique:async()=>resumed},luxurySubscription:{findUnique:async()=>sub}};
 assert.equal(await readSegmentPeriodAllowance(read,rows[0],pricing),1000);
 assert.equal(await readSegmentPeriodAllowance(read,rows[1],pricing),1500);
 rows[0].pricingSnapshot.monthlySlice.elapsedBeforeMs=0;
 await assert.rejects(readSegmentPeriodAllowance(read,rows[0],pricing));
});

test('same-day midnight cannot make an unelapsed 720-hour metering slice settleable',()=>{
 const p={status:'READY',startDate:at(0),endDate:at(30),effectiveEndDate:at(30),
  pricingSnapshot:{monthlySlice:{billingPolicy:monthlyBillingPolicy,startsAt:at(0).toISOString(),endsAt:at(30).toISOString()}}};
 const before=new Date(+at(30)-1);
 assert.equal(periodView(p,before,'ACTIVE',true).canSettle,false);
 assert.equal(periodView(p,at(30),'ACTIVE',true).canSettle,true);
 assert.equal(periodView({...p,pricingSnapshot:{}},before,'ACTIVE',true).canSettle,true);
 assert.equal(periodView({...p,pricingSnapshot:{...p.pricingSnapshot,earlyReturn:{actualReturnAt:at(10).toISOString()}}},at(11),'ACTIVE',true).canSettle,true);
});

async function signedMonthlySettlement(months:3|6|12){
 const baseData={schema:main.schema,months:3,monthlyFeeAmount,depositKind:'TWO_MONTHS',depositAmount:2*monthlyFeeAmount,
  termMonthlyFees:{'3':monthlyFeeAmount,'6':2900000,'12':2800000},
  minimumTermMonths:3,validityMonths:12,minimumSegmentMonths:1,excessMileagePriceAmount:1500,
  segmentedPolicy:{...legacySegmentedCommercialPolicy,scarceVehicle:false},scenePolicy:{policyVersion:'LUXURY_SCENE_V1'},
  mileagePolicy:{policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',monthlyAllowanceKm:1500}};
 const base={...baseData,snapshotHash:canonicalHash(baseData)};
 const signed=freezeMonthlyApplication(base as any,months,base.snapshotHash);
 const original={...order,contractMode:'ELECTRONIC',vehicleId:'vehicle',finalPlanSnapshot:{...order.finalPlanSnapshot,
  mainCarSnapshot:signed,months,monthlyFeeAmount:signed.monthlyFeeAmount,commercialHash:'test',startDate:'2023-01-05',depositAmount:signed.depositAmount,lessorSnapshot:{},revenueRuleSnapshot:{},commercialTerms:{}}};
 const makeBill=(deposit:boolean,sequence=1)=>{
  const amount=signed.monthlyFeeAmount*(deposit?2:1),id=deposit?'deposit':'rent-'+sequence;
  return {...rent(sequence),id,type:deposit?'DEPOSIT':'SUBSCRIPTION',amount,paidAmount:amount,luxurySegmentId:null,credits:[],adjustments:[],depositApplications:[],
   payments:[{id:'p-'+id,billId:id,customerId:'c',providerTransactionId:'test-'+id,status:'SUCCEEDED',amount,succeededAt:new Date('2023-01-04'),refunds:[],allocations:[]}]};
 };
 const initial=makeBill(false),deposit=makeBill(true),rents=[initial];
 let s:any,v:any;
 const empty={findMany:async()=>[]};
 const tx:any={$queryRaw:async()=>[],order:{findUnique:async()=>original},
  luxurySubscription:{findUnique:async()=>s,create:async({data}:any)=>s={...data,id:'s',revision:0}},
  luxuryServiceSegment:{findMany:async()=>[v],findFirst:async({where}:any)=>where.actualDeliveryAt&&!v.actualDeliveryAt?null:v,create:async({data}:any)=>v={...data,id:'a',revision:0}},
  bill:{findMany:async({where}:any)=>where.type==='SUBSCRIPTION'?rents:[...rents,deposit],updateMany:async({data}:any)=>Object.assign(initial,data)},
  depositApplication:empty,refundObligation:empty,luxurySegmentResponsibilitySettlement:empty,vehicle:{findUnique:async()=>({title:'GT'})},
  luxurySubscriptionSettlement:{findFirst:async()=>null},usagePeriod:empty,orderTermination:{...empty,findFirst:async()=>null},terminationFact:{findFirst:async()=>null},auditLog:{create:async()=>{}}};
 const effective=new Date('2023-01-01T00:00:00Z');
 await initializeSubscription(tx,original,effective);
 function returnAfter(usedMs:number){
  const start=new Date('2023-01-05T02:00:00Z'),end=new Date(+start+usedMs);
  const chargedMonths=Math.ceil(usedMs/prepaidMonthMs);
  for(let sequence=rents.length+1;sequence<=chargedMonths;sequence++)rents.push({...makeBill(false,sequence),luxurySegmentId:v.id});
  Object.assign(v,{status:'RETURNED',actualDeliveryAt:start,deliveryHandoverId:'d',actualReturnAt:end,
   returnHandoverId:'r',chargedMonths,pauseApprovedBy:'staff',returnRequestedAt:new Date(+end-2*day),pauseApprovedAt:new Date(+end-day)});
  s.validUntil=new Date('2024-01-05T02:00:00Z');
 }
 return {tx,original,s,v,initial,returnAfter};
}

test('signed 6-month subscription links one monthly bill, annual maturity after one paid month charges only two against the deposit',async()=>{
 const {tx,original,s,v,initial,returnAfter}=await signedMonthlySettlement(6);
 assert.equal(initial.luxurySegmentId,'a');
 assert.equal((await readSubscriptionView(tx,original.id)).validUntil,null);
 assert.equal((await readSegmentFunding(tx,original,v)).ready,true);
 assert.ok((await previewSubscriptionSettlement(tx,'o','MATURITY')).blockers.includes('SUBSCRIPTION_NOT_STARTED'));
 returnAfter(prepaidMonthMs);
 const result=await previewSubscriptionSettlement(tx,'o','MATURITY');
 assert.deepEqual(result.blockers,[]);
 assert.equal(result.source.usedMonths,1);
 assert.equal(result.amounts.chargeAmount,5800000);
 assert.equal(result.amounts.depositAppliedAmount,5800000);
 assert.equal(result.amounts.additionalPaymentAmount,0);
 s.validUntil=new Date('2024-01-01T00:00:00Z');
 await assert.rejects(previewSubscriptionSettlement(tx,'o','MATURITY'));
});

test('a pause after paying the minimum must preserve the deposit until all subscribed time is used',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2024-01-04T12:00:00Z')});
 for(const months of [3,6,12] as const){
  const {tx,s,returnAfter}=await signedMonthlySettlement(months);
  if(months>3){
   returnAfter(3*prepaidMonthMs);
   const paused=await previewSubscriptionSettlement(tx,'o','MINIMUM_FULFILLED');
   assert.equal(paused.amounts.minimumShortfallAmount,0);
   assert.deepEqual(paused.blockers,['SUBSCRIPTION_TERM_NOT_EXHAUSTED']);
   assert.deepEqual((await previewSubscriptionSettlement(tx,'o','VOLUNTARY_TERMINATION')).blockers,['TERMINATION_EFFECT_REQUIRED']);
   returnAfter(months*prepaidMonthMs-1);
   assert.deepEqual((await previewSubscriptionSettlement(tx,'o','MINIMUM_FULFILLED')).blockers,['SUBSCRIPTION_TERM_NOT_EXHAUSTED']);
  }
  returnAfter(months*prepaidMonthMs);
  const exhausted=await previewSubscriptionSettlement(tx,'o','MINIMUM_FULFILLED');
  assert.deepEqual(exhausted.blockers,[]);
  assert.equal(exhausted.amounts.refundAmount,s.depositRequiredAmount);
 }
 const {tx,s,returnAfter}=await signedMonthlySettlement(6);
 returnAfter(3*prepaidMonthMs);
 t.mock.timers.setTime(+s.validUntil);
 assert.deepEqual((await previewSubscriptionSettlement(tx,'o','MINIMUM_FULFILLED')).blockers,['SUBSCRIPTION_MATURITY_REQUIRED']);
 const expired=await previewSubscriptionSettlement(tx,'o','MATURITY');
 assert.deepEqual(expired.blockers,[]);
 assert.equal(expired.amounts.chargeAmount,0);
 assert.equal(expired.amounts.refundAmount,s.depositRequiredAmount);
});

test('scene reservations and returns use exact remaining time, never the midnight preceding the final day',()=>{
 for(const [segment,until] of [[first,180],[resumed,220],[segmentForExpiry(),365]] as const){
  const row={...segment,vehicleId:'car',snapshot:{...segment.snapshot,vehicleId:'car'}};
  row.snapshotHash=canonicalHash(row.snapshot);
  const h={id:row.deliveryHandoverId,orderId:'o',customerId:'c',vehicleId:'car',type:'DELIVERY',luxurySegmentId:row.id,assignmentId:'a',
   status:'COMPLETED',actualAt:row.actualDeliveryAt,completedAt:row.actualDeliveryAt,executionMode:'ELECTRONIC',confirmationMode:'ONLINE_RECORD'};
  const {snapshot}=segmentedSceneSource(order,sub,row,h);
  assert.equal(sceneServiceEndAt(snapshot),+at(until));
 }
 function segmentForExpiry(){return segment('late',360,10);}
 assert.equal(sceneServiceEndAt({period:{endDate:'2027-02-01'}}),Date.parse('2027-02-01T00:00:00+08:00'));
});

test('provider-fault review only covers actually issued months, including the unused fraction carried into this segment',()=>{
 const v=segment('b',50,10,70),next={...rent(2),luxurySegmentId:'b'};
 const selection=monthlyResponsibilityBills(sub,v,[rent(1),{...next,status:'VOID'}]);
 assert.equal(selection.startedMonths,1);
 assert.equal(selection.bills.length,1);
 assert.equal(selection.bills[0].amount,monthlyFeeAmount);
 assert.equal(selection.bills[0].maxReductionAmount,2000000);
 const physical={reason:'PROVIDER_FAULT',months:1,startedMonths:1,billingPolicy:monthlyBillingPolicy};
 const input={chargedMonths:1,compensationAmount:0,reductions:[{billId:'b1',amount:2000000,commitmentCreditAmount:2000000}]};
 assert.equal(ordinaryResponsibilityAmounts(physical,selection.bills,input).retainedRentAmount,1000000);
 assert.throws(()=>ordinaryResponsibilityAmounts(physical,selection.bills,{...input,reductions:[{billId:'b1',amount:2000001,commitmentCreditAmount:0}]}));
 assert.throws(()=>monthlyResponsibilityBills(sub,v,[{...rent(1),customerId:'other'}]));
 assert.throws(()=>monthlyResponsibilityBills(sub,segment('c',50,10,71),[rent(1)]));
 assert.equal(monthlyResponsibilityBills(sub,segment('b',50,10,71),[rent(1),next]).startedMonths,2);
});

test('provider resolution unlocks a service restart only after the original signed settlement was performed',()=>{
 const row={...pause,pauseApprovedAt:null,pauseApprovedBy:null,returnRequestedAt:null,responsibilitySettlementRequired:false};
 const physical={physical:{segmentId:'a',segmentSnapshotHash:row.snapshotHash,reason:'PROVIDER_FAULT',
  actualReturnAt:row.actualReturnAt!.toISOString(),returnHandoverId:row.returnHandoverId,billingPolicy:monthlyBillingPolicy}};
 const source={physical,physicalHash:canonicalHash(physical),amounts:{compensationAmount:0}};
 const settlement={id:'settlement',orderId:'o',customerId:'c',segmentId:'a',status:'EXECUTED',customerConfirmedAt:at(11),
  reviewedAt:at(12),reviewedBy:'staff',executedAt:at(13),source,sourceHash:canonicalHash(source)};
 const state=(extra:any)=>monthlySource(sub,[{...row,...extra}],at(18)).balance;
 assert.equal(state({}).canResume,false);
 assert.equal(state({responsibilitySettlement:settlement}).canResume,true);
 assert.equal(state({responsibilitySettlement:settlement,responsibilitySettlementRequired:true}).canResume,false);
 assert.equal(state({responsibilitySettlement:{...settlement,sourceHash:'bad'}}).canResume,false);
 assert.equal(state({responsibilitySettlement:{...settlement,customerConfirmedAt:null}}).canResume,false);
});

test('actual end of the final paid day also governs the scene inventory occupancy read',async()=>{
 const row={...resumed,subscription:sub,vehicleId:'vehicle'};
 const empty={findMany:async()=>[]};
 const tx:any={vehicleHold:empty,luxuryServiceSegment:{findMany:async()=>[row]},orderServiceStage:empty,assetWorkOrder:empty};
 const occupied=await readSceneOccupancy(tx,['vehicle'],at(219),at(221));
 assert.equal(+occupied[0].end,+at(220));
});

test('monthly exit uses the real rent sequence across pauses, ignores void forecasts and proration is applied once',async()=>{
 const last=segment('b',50,10,75);
 const bills=[rent(1),{...rent(2,false),status:'VOID'},{...rent(3),luxurySegmentId:'b'}];
 const rows:any[]=[],tx={usagePeriod:{findMany:async({where}:any)=>rows.filter(x=>x.luxurySegmentId===where.luxurySegmentId),
  aggregate:async()=>({_max:{sequence:rows.length}}),create:async({data}:any)=>rows.push({...data,id:'period-'+data.sequence})},
  bill:{findMany:async()=>bills}};
 for(const v of [pause,last])await initializeMonthlyUsagePeriods(tx,order,{...v,validUntil:sub.validUntil},{actualAt:v.actualDeliveryAt,readingKm:20},{id:'account'},{baseAllowanceKm:1500});
 const actual=await monthlyTerminationRent(tx,sub,[pause,last],at(75));
 assert.equal(actual.remainingRentAmount,5500000);
 assert.deepEqual(actual.months.map((x:any)=>[x.sequence,x.usedMs,x.unusedAmount]),[[1,30*day,0],[3,5*day,2500000]]);
 assert.deepEqual(actual.months[0].parts.map((x:any)=>x.periodId),['period-1','period-7']);
 assert.equal(await monthlyExitStart(tx,sub,last,bills[2]),+at(70));
 assert.equal(await monthlyExitStart(tx,sub,last,bills[0]),null);
 const early=await monthlyTerminationRent(tx,sub,[pause,last],at(60));
 assert.equal(early.remainingRentAmount,7000000);
 assert.equal(early.months[0].unusedAmount,1000000);
 const oldReduction={billId:'b1',amount:10000,segmentId:'b',segmentSnapshotHash:last.snapshotHash,reason:'ORDINARY_RESPONSIBILITY'};
 const r={...oldReduction,orderId:'o',customerId:'c',source:oldReduction,sourceHash:canonicalHash(oldReduction)};
 const financing={billAdjustment:{findMany:async()=>[]},luxurySegmentBillReduction:{findMany:async()=>[r]}};
 const source=await unperformedBillSource(financing,bills[0],early.months[0],at(60).toISOString(),1000000);
 assert.equal(source.additionalReductionFen,990000);
 await assert.rejects(unperformedBillSource(financing,bills[0],{...early.months[0],billId:'other'},at(60).toISOString(),1000000));
 rows[6].pricingSnapshot.monthlySlice.startsAt=at(0).toISOString();
 await assert.rejects(monthlyTerminationRent(tx,sub,[pause,last],at(75)));
});

test('an overdue return cannot become a serious breach at midnight before the real 72-hour boundary',async()=>{
 const proposal={schema:main.schema,months:3,monthlyFeeAmount:3100000,depositKind:'TWO_MONTHS',depositAmount:6200000,
  termMonthlyFees:{'3':3100000,'6':monthlyFeeAmount,'12':2800000},
  minimumTermMonths:3,validityMonths:12,minimumSegmentMonths:1,excessMileagePriceAmount:1500,
  segmentedPolicy:{...segmentedCommercialPolicy,scarceVehicle:false},scenePolicy:{policyVersion:'LUXURY_SCENE_V2'},
  mileagePolicy:{policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',monthlyAllowanceKm:1500}};
 const snapshotHash=canonicalHash(proposal),signed=freezeMonthlyApplication({...proposal,snapshotHash} as any,6,snapshotHash);
 const frozen={...order,currentAssignmentId:'assignment',finalPlanSnapshot:{...order.finalPlanSnapshot,mainCarSnapshot:signed,lessorSnapshot:{ownerId:'owner'}}};
 const snapshot={schema:'LUXURY_SUBSCRIPTION_V1',mainCarSnapshot:signed,contractEffectiveAt:sub.contractEffectiveAt.toISOString(),validUntil:null};
 const s={...sub,snapshot,snapshotHash:canonicalHash(snapshot),depositRequiredAmount:2*monthlyFeeAmount};
 const v={...resumed,snapshot:{...resumed.snapshot,subscriptionSnapshotHash:s.snapshotHash}};
 v.snapshotHash=canonicalHash(v.snapshot);
 const tx={order:{findUnique:async()=>frozen},luxurySubscription:{findUnique:async()=>s},
  luxuryServiceSegment:{findFirst:async({where}:any)=>where.actualDeliveryAt?first:v}};
 const freeze=(at:Date)=>freezeBreachGround(tx,frozen,{breach:{category:'OVERDUE_RETURN'},ground:'SERIOUS_BREACH',holderId:'owner',effectAt:at.toISOString()});
 await assert.rejects(freeze(at(223)));
 assert.equal((await freeze(new Date(+at(223)+1)))!.dueAt,at(220).toISOString());
});
