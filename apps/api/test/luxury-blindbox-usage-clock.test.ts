import test from 'node:test';
import assert from 'node:assert/strict';
import {drawClockRows,drawUsageBoundary,drawSlotSource,canRecordDrawBoundary} from '../src/luxury-blindbox/usage-clock';
import {periodView} from '../src/usage/usage.service';
import {segmentView} from '../src/vehicle-changes/segments';

const d=(day:string,time='10:42:03.127')=>new Date(day+'T'+time+'+08:00');
const first=d('2027-01-31'),end=d('2027-04-30'),second=d('2027-02-28');
const src={id:'segment',startsAt:first,endsAt:end,segmentMonths:3};
const pricing={policyVersion:'BLIND_BOX_R4',sourceHash:'a'.repeat(64),baseAllowanceKm:1500,excessPriceAmount:1500};
const create=(at:Date=first)=>drawClockRows(src,'delivery',at,pricing);
test('only physical delivery fixes the start of an R4 service month, with millisecond precision',()=>{
 const p=create(),s={status:'OPEN'};
 const before=new Date(+second-1);
 assert.equal(p[0].startDate.toISOString().slice(0,10),'2027-01-31');
 assert.equal(drawUsageBoundary(p[0])!.start,+first);
 assert.equal(drawUsageBoundary(p[0])!.end,+second);
 assert.equal(drawUsageBoundary(p[1])!.end,+d('2027-03-31'));
 assert.equal(drawUsageBoundary(p[2])!.end,+end);
 assert.equal(periodView({...p[0],status:'OPEN'},before,'ACTIVE').canSubmit,false);
 assert.equal(periodView({...p[0],status:'OPEN'},second,'ACTIVE').canSubmit,true);
 assert.equal(periodView({...p[0],status:'READY'},before,'ACTIVE',true).canSettle,false);
 assert.equal(periodView({...p[0],status:'READY'},second,'ACTIVE',true).canSettle,true);
 assert.equal(segmentView(s,p[0],before).canSubmit,false);
 assert.equal(segmentView(s,p[0],second).canSubmit,true);
 assert.equal(canRecordDrawBoundary(p[0],before),false);assert.equal(canRecordDrawBoundary(p[0],second),true);
 assert.equal(canRecordDrawBoundary(p[0],d('2027-03-01')),false);
});
test('delayed starts do not count the missed night, restart on rotation, or grant time beyond the confirmed window',()=>{
 const at=d('2027-02-01','11:05:00.100'),p=create(at);
 assert.equal(p[0].startDate.toISOString().slice(0,10),'2027-02-01');
 assert.equal(drawUsageBoundary(p[0])!.start,+at);
 assert.equal(drawUsageBoundary(p[2])!.end,+end);
 assert.equal(drawUsageBoundary(p[2])!.nominalEnd,+d('2027-05-01','11:05:00.100'));
 assert.equal(drawUsageBoundary(p[2])!.limited,true);
 assert.equal(periodView({...p[2],status:'READY'},d('2027-05-02'),'ACTIVE',true).canSettle,false);
 assert.equal(drawSlotSource(p,src,{deliveryHandoverId:'delivery',deliveredAt:at},pricing).anchor,+at);
 assert.throws(()=>create(new Date(+first-1)));assert.throws(()=>create(end));
});
test('historical dates do not acquire a new anchor and inconsistent evidence blocks replay',()=>{
 const p=create(),h={deliveryHandoverId:'delivery',deliveredAt:first};
 const legacy=p.map(r=>({...r,pricingSnapshot:pricing}));
 assert.equal(drawUsageBoundary(legacy[0]),null);
 const old=legacy[0];
 assert.equal(periodView({...old,status:'OPEN'},second,'ACTIVE').canSubmit,false);
 assert.equal(periodView({...old,status:'READY'},second,'ACTIVE',true).canSettle,false);
 assert.equal(segmentView({status:'OPEN'},old,second).canSubmit,false);
 assert.equal(canRecordDrawBoundary(old,second),false);
 assert.equal(periodView({...old,status:'SETTLED'},second,'ACTIVE',true).status,'SETTLED');
 assert.equal(drawSlotSource(legacy,src,h,pricing).legacy,true);
 assert.equal(drawSlotSource(p,src,h,pricing).legacy,false);
 assert.throws(()=>drawSlotSource(p,src,{...h,deliveryHandoverId:'different'},pricing));
 assert.throws(()=>drawSlotSource(p,{...src,id:'another'},h,pricing));
 assert.throws(()=>drawSlotSource(p,src,{...h,deliveredAt:new Date(+first+1)},pricing));
 assert.throws(()=>drawSlotSource([p[0],legacy[1],p[2]],src,h,pricing));
 assert.throws(()=>drawUsageBoundary({...p[0],effectiveEndDate:new Date('2027-03-01')}));
 assert.throws(()=>drawUsageBoundary({...p[0],sequence:2}));
 assert.throws(()=>drawUsageBoundary({...p[0],pricingSnapshot:{...p[0].pricingSnapshot,drawClock:{}}}));
 assert.throws(()=>drawUsageBoundary({...p[0],pricingSnapshot:{...p[0].pricingSnapshot,policyVersion:'USAGE_V1'}}));
 assert.equal(drawUsageBoundary({pricingSnapshot:{policyVersion:'USAGE_V1'}}),null);
});

import {closeAssignment} from '../src/vehicle-changes/handovers';
import {openSegments} from '../src/vehicle-changes/assignments';
import {grantPaidPack,guardPackPayment} from '../src/usage/ledger';
import {submitSegment} from '../src/vehicle-changes/segments';
import {flexRule} from '../src/luxury-blindbox/flex-policy';

test('both signed draw editions block pack charges, credits and usage when only the month price survived',async()=>{
 for(const policyVersion of [pricing.policyVersion,flexRule]){
  const account={policyVersion,id:'a',orderId:'order',customerId:'mine',packStatus:'ACTIVE'};
  const tx={order:{update:async()=>({})},usageAccount:{findUnique:async()=>account,update:async()=>account},
    mileagePurchase:{findUnique:async()=>({status:'PENDING_PAYMENT'})}};
  const bill={type:'MILEAGE_PACK',id:'b',orderId:'order'};
  await assert.rejects(guardPackPayment(tx,bill),e=>(e as any).getResponse?.().error.code==='BLIND_BOX_PACK_UNSUPPORTED');
  assert.equal(await grantPaidPack(tx,bill,'p'),'BLIND_BOX_PACK_UNSUPPORTED');
  const p={...create()[0],pricingSnapshot:null,status:'READY'};
  assert.equal(periodView(p,end,'ACTIVE',true,true,{...pricing,policyVersion} as any).canSettle,false);
 }
});

test('customer scope is verified before locking a vehicle reading on an R5 exchange',async()=>{
 const tx={usageSegment:{findUnique:async()=>({assignment:{customerId:'mine',orderId:'order',vehicleId:'one'},
  vehicleId:'two',period:{orderId:'order',account:{policyVersion:flexRule,orderId:'order',customerId:'mine'}}})}};
 await assert.rejects(submitSegment(tx,'s','mine',{},end),e=>(e as any).getResponse?.().error.code==='NOT_FOUND');
});

import {drawReceiptReady} from '../src/luxury-blindbox/usage-clock';

test('an exactly on-boundary physical return closes one period only and consumes no later mileage',async()=>{
 const ps=create().map((p,i)=>({...p,id:'p'+i,status:'OPEN'}));
 const trace:any[]=[],removed:string[]=[],periodWrites:any[]=[];
 const tx={
  vehicle:{findUnique:async()=>({id:'car',virtualScenarioId:null}),update:async()=>{}},
  vehicleAssignment:{update:async()=>{}},order:{update:async()=>{}},handover:{findUnique:async()=>null},
  usagePeriod:{findMany:async()=>ps,update:async({data}:any)=>periodWrites.push(data)},
  usageSegment:{upsert:async({create}:any)=>trace.push({...create,id:create.periodId,period:ps.find(x=>x.id===create.periodId)}),
   update:async({where,data}:any)=>Object.assign(trace.find(x=>x.id===where.id),data),
   delete:async({where}:any)=>removed.push(where.id),findMany:async({where}:any)=>trace.filter(t=>where.periodId?t.periodId===where.periodId:true)},
 };
 const a={id:'drive',vehicleId:'car',startAt:first,startReadingKm:615};
 await openSegments(tx,a);
 assert.deepEqual(trace.map(r=>+r.startAt),[+first,+second,+d('2027-03-31')]);
 const h={id:'handover',actualAt:second,readingKm:1015};
 await closeAssignment(tx,a,h);
 assert.deepEqual(removed,['p1','p2']);
 assert.equal(periodWrites.length,1);assert.equal(periodWrites[0].status,'READY');
 assert.equal(periodWrites[0].endReadingKm,1015);
 assert.equal(trace[0].endReadingKm,1015);assert.equal(trace[0].endHandoverId,'handover');
});
test('a gap, partial return or empty interval cannot silently become a full service month',()=>{
 const p=create()[0],split=d('2027-02-17');
 const firstLeg={status:'READY',startAt:first,endAt:split,endReadingKm:800};
 const lastLeg={status:'READY',startAt:split,endAt:second,endReadingKm:1300};
 assert.equal(drawReceiptReady(p,[firstLeg,lastLeg]),true);
 assert.equal(drawReceiptReady(p,[]),false);
 assert.equal(drawReceiptReady(p,[firstLeg]),false);
 assert.equal(drawReceiptReady(p,[firstLeg,{...lastLeg,startAt:new Date(+split+1)}]),false);
 assert.equal(drawReceiptReady(p,[firstLeg,{...lastLeg,status:'OPEN'}]),false);
 assert.equal(drawReceiptReady(p,[firstLeg,{...lastLeg,endAt:new Date(+second-1)}]),false);
});

import {assertDrawReadings} from '../src/luxury-blindbox/usage-guards';

test('every row must match the verified physical assignment, odometer, and handover in this service month',()=>{
 const split=d('2027-02-17'),p=create()[0];
 const a={id:'a',vehicleId:'car',startAt:first,endAt:split,startReadingKm:9000,endReadingKm:9390,returnHandoverId:'return-1'};
 const b={id:'b',vehicleId:'car2',startAt:split,endAt:d('2027-03-08'),startReadingKm:80,endReadingKm:350,returnHandoverId:'return-2'};
 const x={status:'READY',assignmentId:'a',vehicleId:'car',startAt:first,startReadingKm:9000,endAt:split,endReadingKm:9390,endHandoverId:'return-1'};
 const y={status:'READY',assignmentId:'b',vehicleId:'car2',startAt:split,startReadingKm:80,endAt:null,endReadingKm:280,endHandoverId:null,readingId:'meter-b'};
 const verify=(r:any[],s:any[]=[a,b])=>assertDrawReadings(p,s,r);
 verify([x,y]);assert.throws(()=>verify([x]));assert.throws(()=>verify([x,y],[a]));
 for(const m of [{vehicleId:'car'},{assignmentId:'a'},{startReadingKm:9390},{readingId:null},{endReadingKm:351},
  {endReadingKm:79},{endAt:second},{startAt:new Date(+split-1)}])assert.throws(()=>verify([x,{...y,...m}]));
 for(const m of [{endHandoverId:'another'},{endReadingKm:9410},{status:'OPEN'}])assert.throws(()=>verify([{...x,...m},y]));
});

test('approved R4 early receipt uses real time, rounds allowance up once and never changes the signed slot',()=>{
 const periods=create();
 const actual=d('2027-03-10');
 const paused={...periods[1],status:'READY',drawPauseEventId:'approved-event',drawPauseAt:actual,drawPauseAllowanceKm:484};
 const boundary=drawUsageBoundary(paused)!;
 assert.equal(boundary.end,+actual);
 assert.equal(boundary.nominalEnd,+d('2027-03-31'));
 assert.equal(boundary.start,+second);
 assert.equal(boundary.limited,false);
 const asAdmin=(at:Date)=>periodView(paused,at,'ACTIVE',true,true,pricing as any) as any;
 assert.equal(asAdmin(new Date(+actual-1)).canSettle,false);
 assert.equal(asAdmin(actual).canSettle,true);
 assert.equal(asAdmin(actual).canRequestEvidence,false);
 assert.equal(asAdmin(actual).baseAllowanceKm,484);
 assert.equal(asAdmin(actual).contractBaseAllowanceKm,1500);
 assert.equal(asAdmin(actual).effectiveEndAt,actual.toISOString());
 assert.equal(asAdmin(actual).effectiveEndDate,'2027-03-10');
 assert.equal(asAdmin(actual).endDate,'2027-03-31');
 assert.equal(JSON.stringify(asAdmin(actual)).includes('approved-event'),false);
 assert.equal(canRecordDrawBoundary(paused,actual),false);
 const withPause=[periods[0],paused,{...periods[2],status:'CANCELLED'}];
 assert.equal(drawSlotSource(withPause,src,{deliveryHandoverId:'delivery',deliveredAt:first},pricing).anchor,+first);
 assert.equal(drawUsageBoundary(periods[1])!.end,+d('2027-03-31'));
 for(const invalid of [{drawPauseAt:null},{drawPauseEventId:null},{drawPauseAllowanceKm:null},
  {drawPauseAllowanceKm:483},{drawPauseAt:new Date(+actual+1)},{drawPauseAt:first},{drawPauseAt:d('2027-03-31')},
  {drawPauseAt:second},{drawPauseAt:new Date(NaN)},{pricingSnapshot:pricing}]){
  assert.throws(()=>drawUsageBoundary({...paused,...invalid}));
 }
 assert.throws(()=>drawSlotSource([periods[0],paused,periods[2]],src,{deliveryHandoverId:'delivery',deliveredAt:first},pricing));
});
