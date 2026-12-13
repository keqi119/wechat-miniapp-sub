import test from 'node:test';
import assert from 'node:assert/strict';
import {projectSceneInventory} from '../src/luxury-scenarios/inventory';
import {actualLuxuryPeriod,plannedMonthlyPeriod,luxuryTermMatches,preciseAuthority} from '../src/partners/luxury-authority';

const day=86400000,base=new Date('2028-02-15T00:00:00+08:00'),endsAt=new Date(+base+4*day);
const range={fromDate:'2028-02-15',throughDate:'2028-02-18',start:base,end:endsAt};
const code=(e:any)=>e?.getResponse?.().error?.code==='LUXURY_AGREEMENT_CHANGED';

test('场景库存只把整天都获得授权的车辆计入当日，按时预约可以使用同日部分授权',()=>{
 const earliest=new Date(+base+3600000),latestEnd=new Date(+earliest+3*day);
 const candidate={vehicleId:'car',validFrom:null,validUntil:null,authorizedFrom:earliest,authorizedUntil:latestEnd};
 const result=projectSceneInventory(range,[candidate],[],{earliest,latestEnd});
 assert.deepEqual(result.days.map(d=>d.availableVehicleCount),[0,1,1,0]);
 assert.deepEqual(result.days.map(d=>d.plannedAvailableVehicleCount),[0,1,1,0]);
 assert.equal(result.earliestBookableDate,'2028-02-15');
 const open={earliest:base,latestEnd};
 assert.equal(projectSceneInventory(range,[candidate],[],open).earliestBookableDate,'2028-02-15');
 const delayed={vehicleId:'car',start:base,end:earliest};
 assert.equal(projectSceneInventory(range,[{...candidate,authorizedFrom:base}],[delayed],open).earliestBookableDate,'2028-02-15');
 assert.equal(projectSceneInventory(range,[candidate],[{...delayed,end:new Date(+earliest+1)}],open).earliestBookableDate,null);
 for(const c of [{...candidate,authorizedFrom:new Date(+earliest+1)},{...candidate,authorizedUntil:new Date(+latestEnd-1)}]){
  assert.equal(projectSceneInventory(range,[c],[],{earliest,latestEnd}).earliestBookableDate,null);
 }
});

test('三档月付使用固定天数，实际交付只核对剩余时长且不穿透首次交车起的年度期限',()=>{
 for(const months of [3,6,12]){
  const expected=new Date(+base+months*30*day);
  assert.deepEqual(plannedMonthlyPeriod(range.fromDate,months),{startsAt:base,endsAt:expected});
 }
 const at=new Date(+base+9*3600000),remainingMs=2*day+32000;
 assert.deepEqual(actualLuxuryPeriod(at,{remainingMs,validUntil:null}),{startsAt:at,endsAt:new Date(+at+remainingMs)});
 const limit=new Date(+at+1);
 assert.deepEqual(actualLuxuryPeriod(at,{remainingMs,validUntil:limit.toISOString()}),{startsAt:at,endsAt:limit});
 assert.throws(()=>actualLuxuryPeriod(at,{remainingMs,validUntil:at.toISOString()}),code);
 assert.throws(()=>actualLuxuryPeriod(at,{remainingMs:0,validUntil:null}),code);
 assert.throws(()=>actualLuxuryPeriod(at,{remainingMs,validUntil:'bad'}),code);
});

test('按时段核对要与北京时间日期和冻结摘要分别匹配，旧协议不产生额外字段',()=>{
 const leaseRange={startDate:range.fromDate,endDate:range.throughDate},period={startsAt:base,endsAt};
 const luxuryTerm={schema:'LUXURY_COOPERATION_R4',mode:'FIXED_RENT',termHash:'original'};
 assert.deepEqual(preciseAuthority(leaseRange,period),period);
 assert.throws(()=>preciseAuthority(leaseRange,{...period,endsAt:new Date(+endsAt+1)}),code);
 assert.throws(()=>preciseAuthority(leaseRange,{...period,startsAt:new Date(+base-1)}),code);
 assert.throws(()=>preciseAuthority(leaseRange,{startsAt:endsAt,endsAt:base}),code);
 assert.equal(luxuryTermMatches({},{ }),true);
 assert.equal(luxuryTermMatches({luxuryTerm},{}),false);
 assert.equal(luxuryTermMatches({},{luxuryTerm}),false);
 assert.equal(luxuryTermMatches({luxuryTerm},{luxuryTerm:{...luxuryTerm}}),true);
 assert.equal(luxuryTermMatches({luxuryTerm},{luxuryTerm:{...luxuryTerm,mode:'REVENUE_SHARE'}}),false);
});
