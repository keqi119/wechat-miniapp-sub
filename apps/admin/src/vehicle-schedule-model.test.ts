import test from 'node:test';
import assert from 'node:assert/strict';
import {membershipText,parseSchedule,scheduleDay,monthShift,displayDateTime} from './vehicle-schedule-model.ts';

const sample={vehicleId:'car',revision:3,year:2026,asOf:'2026-12-15T01:00:00.000Z',shared:true,
 current:['SCENE'],membership:{main:true,mainPlan:true,electric:false,scene:true,pools:[{name:'测试包',random:false,designated:true}],unverified:false},
 intervals:[{startAt:'2026-12-14T16:00:00.000Z',endAt:'2026-12-15T16:00:00.000Z',kind:'SCENE'},
 {startAt:'2026-12-15T02:00:00.000Z',endAt:'2026-12-15T03:00:00.000Z',kind:'MAINTENANCE'}]};
const read=(value:unknown)=>parseSchedule(value,'car',3,2026);
test('model scope is shown separately from a bound plan or current availability',()=>{
 const row={...sample,shared:false,membership:{...sample.membership,main:false,mainPlan:false,modelScope:true}};
 const summary=membershipText(read(row)).join(' ');
 assert.match(summary,/主驾车型范围/);
 assert.doesNotMatch(summary,/已关联主驾|已配主驾|可交付|可申请/);
 assert.throws(()=>read({...row,membership:{...row.membership,modelScope:'true'}}));
 assert.ok(membershipText(read(sample)).includes('已关联主驾商品'));
});
test('a luxury exclusion leaves existing uses visible and is not an electric stop',()=>{
 const exclusion={startAt:sample.asOf,endAt:'2026-12-31T16:00:00.000Z',kind:'EXCLUDED'};
 const row=read({...sample,current:['SCENE','EXCLUDED'],intervals:[...sample.intervals,exclusion]});
 assert.equal(row.shared,true);
 assert.equal(scheduleDay(row,'2026-12-15').kind,'SCENE');
 assert.equal(scheduleDay(row,'2026-12-16').kind,'EXCLUDED');
});
test('Shanghai calendar shows all overlaps and releases the next day exactly at midnight',()=>{
 const view=read(sample);
 const day=scheduleDay(view,'2026-12-15');
 assert.equal(day.kind,'SCENE');assert.equal(day.intervals.length,2);
 assert.equal(scheduleDay(view,'2026-12-16').kind,'FREE');
 assert.equal(displayDateTime(sample.intervals[0].endAt),'2026-12-16 00:00');
 assert.equal(monthShift('2026-12-31',1),'2027-01-01');
 assert.equal(monthShift('2026-01-01',-1),'2025-12-01');
});
test('reject mixed car, year or revision and never turn incomplete or contradictory reads into free inventory',()=>{
 for(const x of [{vehicleId:'wrong'},{revision:2},{year:2027},{shared:null},{current:[]},{intervals:null},{membership:{}},
  {intervals:[{...sample.intervals[0],kind:'UNKNOWN_STATUS'}]},{intervals:[{...sample.intervals[0],endAt:sample.intervals[0].startAt}]},
  {intervals:[{...sample.intervals[0],startAt:'2025-12-31T15:59:00.000Z'}]}])assert.throws(()=>read({...sample,...x}));
 const hidden=read({...sample,shared:null,membership:null});assert.equal(hidden.membership,null);
 assert.equal(scheduleDay(hidden,'2026-12-14').kind,'UNKNOWN');
 assert.equal(scheduleDay(read({...sample,intervals:[...sample.intervals,{...sample.intervals[1],kind:'HELD'}]}),'2026-12-15').intervals.length,3);
});
