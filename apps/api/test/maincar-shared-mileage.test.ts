import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../src/customers/types';
import {monthlyBillingPolicy,prepaidMonthMs} from '../src/luxury-subscription/monthly-policy';
import {monthlyReservation} from '../src/luxury-subscription/monthly-source';
import {initializeMonthlyUsagePeriods,readSegmentPeriodAllowance} from '../src/usage/segmented';

const day=86400000,at=(n:number)=>new Date(Date.UTC(2027,0,1,2)+n*day);
const rule='SHARED_30D_V1',price={policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',sourceHash:'fee',baseAllowanceKm:2000,excessPriceAmount:1500,monthlyMileageRule:rule};

async function meter(parts:{days:number;km:number}[],priorMonths=0){
 const snapshot={mainCarSnapshot:{billingPolicy:monthlyBillingPolicy,monthlyMileageRule:rule}};
 const sub={id:'sub',snapshot,snapshotHash:canonicalHash(snapshot),customerId:'c',orderId:'o',availableMonths:6,monthlyFeeAmount:3899900,validUntil:at(365)};
 let elapsed=priorMonths*prepaidMonthMs,start=priorMonths*30,sequence=0,used=0;
 const previous:any[]=[];
 async function leg(index:number){
  const term=monthlyReservation(sub,at(start).toISOString().slice(0,10),elapsed,elapsed?sub.validUntil:null);
  const segment:any={id:'s'+index,status:'ACTIVE',orderId:'o',customerId:'c',subscriptionId:'sub',actualDeliveryAt:at(start),deliveryHandoverId:'out'+index,
   snapshot:term,snapshotHash:canonicalHash(term),months:term.months,validUntil:sub.validUntil};
  const rows:any[]=[];
  await initializeMonthlyUsagePeriods({usagePeriod:{findMany:async()=>[],aggregate:async()=>({_max:{sequence}}),create:async({data}:any)=>rows.push(data)}},
   {id:'o'},segment,{actualAt:at(start),readingKm:500},{id:'a'},price);
  sequence+=rows.length;
  return {row:rows[0],rows,segment};
 }
 for(const [i,part] of parts.entries()){
  const {row,segment}=await leg(i);
  const end=at(start+part.days),base=Math.min(part.km,Math.max(0,price.baseAllowanceKm-used));
  const earlyReturn={handoverId:'in'+i,actualReturnAt:end.toISOString(),allowanceKm:price.baseAllowanceKm,reason:'CUSTOMER_VOLUNTARY'};
  Object.assign(segment,{status:'RETURNED',actualReturnAt:end,returnHandoverId:earlyReturn.handoverId});
  Object.assign(row.pricingSnapshot,{earlyReturn,earlyReturnHash:canonicalHash(earlyReturn),monthlyMileage:{
   subscriptionMonth:priorMonths+1,usedBeforeKm:used,allowanceAtStartKm:Math.max(0,price.baseAllowanceKm-used),
   remainingMonthKm:Math.max(0,price.baseAllowanceKm-used-part.km),
  }});
  previous.unshift({...row,id:'p'+i,status:'SETTLED',settledAt:end,settlementKey:'key'+i,luxurySegment:segment,
   usedKm:part.km,baseUsedKm:base,packUsedKm:0,excessKm:part.km-base,excessAmount:(part.km-base)*1500,billId:part.km>base?'bill'+i:null});
  used+=part.km;elapsed+=part.days*day;start+=part.days+7;
 }
 const {row,rows,segment}=await leg(parts.length);
 const tx={usagePeriod:{findMany:async()=>previous},luxuryServiceSegment:{findUnique:async()=>segment},luxurySubscription:{findUnique:async()=>sub}};
 return {previous,row,rows,sub,segment,get:(r=row)=>readSegmentPeriodAllowance(tx,r,price)};
}
test('first day and last day of an interrupted paid month share one signed allowance',async()=>{
 for(const [days,km,left] of [[1,1640,360],[10,20,1980],[29,0,2000],[10,2000,0],[5,2180,0]]){
  const m=await meter([{days,km}]);
  assert.equal(await m.get(),left);
  assert.equal(await m.get(m.rows[1]),2000);
 }
});
test('several short returns within the third subscription month consume the same allowance only once',async()=>{
 const m=await meter([{days:3,km:1500},{days:5,km:420},{days:2,km:30}],2);
 assert.equal(await m.get(),50);
 assert.equal(await m.get(m.rows[1]),2000);
 assert.equal(await (await meter([{days:2,km:2005},{days:8,km:45}])).get(),0);
});
test('an intact total cannot conceal an excess charge reassigned to another handover',async()=>{
 const m=await meter([{days:4,km:1900},{days:6,km:200}]);
 assert.equal(await m.get(),0);
 const [second,first]=m.previous;
 Object.assign(first,{baseUsedKm:1800,excessKm:100,excessAmount:150000,billId:'moved'});
 Object.assign(second,{baseUsedKm:200,excessKm:0,excessAmount:0,billId:null});
 await assert.rejects(m.get(),(e:any)=>e.getResponse?.().error.code==='MONTHLY_ALLOWANCE_SOURCE');
});
test('do not infer a fresh allowance from missing, unrelated, unconfirmed or repriced mileage',async()=>{
 for(const damage of [
  (m:any)=>m.previous.pop(),(m:any)=>m.previous[0].status='READY',(m:any)=>m.previous[0].orderId='another',
  (m:any)=>m.previous[0].accountId='other',(m:any)=>m.previous[0].luxurySegment.subscriptionId='another',
  (m:any)=>m.previous[0].pricingSnapshot.sourceHash='new fee',(m:any)=>m.previous[0].baseUsedKm++,
  (m:any)=>m.previous[0].pricingSnapshot.earlyReturn.actualReturnAt=at(8).toISOString(),
  (m:any)=>m.previous[0].luxurySegment.actualReturnAt=at(9),
  (m:any)=>m.previous[0].pricingSnapshot.monthlySlice.elapsedBeforeMs=0,
  (m:any)=>m.previous[0].pricingSnapshot.monthlyMileage.usedBeforeKm=0,
  (m:any)=>m.previous[1].pricingSnapshot.monthlyMileage.subscriptionMonth=2,
  (m:any)=>m.previous[1].pricingSnapshot.monthlyMileage.remainingMonthKm++,
  (m:any)=>delete m.previous[1].pricingSnapshot.monthlyMileage,
  (m:any)=>m.sub.snapshot.mainCarSnapshot.monthlyMileageRule=undefined,
 ]){
  const m=await meter([{days:4,km:200},{days:6,km:100}]);damage(m);
  await assert.rejects(m.get(),(e:any)=>e.getResponse?.().error.code==='MONTHLY_ALLOWANCE_SOURCE');
 }
});
