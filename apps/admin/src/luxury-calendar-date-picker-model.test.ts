import test from 'node:test';
import assert from 'node:assert/strict';
import {isCalendarDate,monthIndex,monthDays,markCalendarDates,markedDateLabel} from './luxury/calendar-date-picker-model.ts';
const empty=()=>({holidayDates:[] as string[],workingDates:[] as string[],closedDates:[] as string[]});
test('calendar grids use Monday first and validate leap dates without timezone drift',()=>{
 assert.equal(isCalendarDate('2027-02-29'),false);assert.equal(isCalendarDate('2028-02-29'),true);
 const days=monthDays(monthIndex('2027-01-01'));assert.deepEqual(days.slice(0,5),[null,null,null,null,'2027-01-01']);assert.equal(days.filter(Boolean).length,31);
});
test('three markers persist separate timing meanings and allow holiday/rest overlap',()=>{
 let data=markCalendarDates(empty(),'holidayDates','2027-01-01','2027-01-03','2027-01-01','2027-12-31');
 data=markCalendarDates(data,'closedDates','2027-01-01','2027-01-01','2027-01-01','2027-12-31');
 data=markCalendarDates(data,'workingDates','2027-01-09','2027-01-09','2027-01-01','2027-12-31');
 assert.deepEqual(data,{holidayDates:['2027-01-01','2027-01-02','2027-01-03'],workingDates:['2027-01-09'],closedDates:['2027-01-01']});
 assert.equal(markedDateLabel('2027-01-01',data),'2027-01-01，法定假日、工作日休息');
});
test('a conflicting range fails atomically; selected category can toggle and clear removes all',()=>{
 const data={holidayDates:['2027-01-03'],workingDates:[],closedDates:['2027-01-03']},snapshot=structuredClone(data);
 assert.throws(()=>markCalendarDates(data,'workingDates','2027-01-01','2027-01-04','2027-01-01','2027-12-31'),/先选择“清除标记”/);assert.deepEqual(data,snapshot);
 const toggled=markCalendarDates(data,'holidayDates','2027-01-03','2027-01-03','2027-01-01','2027-12-31');assert.deepEqual(toggled,{holidayDates:[],workingDates:[],closedDates:['2027-01-03']});
 assert.deepEqual(markCalendarDates(data,'clear','2027-01-03','2027-01-03','2027-01-01','2027-12-31'),empty());
});
test('out of coverage selection is rejected without deleting existing out of coverage marks',()=>{
 const data={holidayDates:['2026-12-31'],workingDates:[],closedDates:[]};assert.throws(()=>markCalendarDates(data,'holidayDates','2026-12-31','2027-01-01','2027-01-01','2027-12-31'),/覆盖区间/);
 assert.deepEqual(markCalendarDates(data,'holidayDates','2027-01-01','2027-01-01','2027-01-01','2027-12-31').holidayDates,['2026-12-31','2027-01-01']);
});
