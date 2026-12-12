import test from 'node:test';
import assert from 'node:assert/strict';
import {workingDayDeadline,scenarioEarliestStart,type WorkingCalendar} from '../src/luxury-scenarios/business-calendar';

const calendar:WorkingCalendar={policyVersion:'WORKING_DAYS_V1',sourceId:'synthetic-approved-calendar',sourceHash:'synthetic-source-hash',fromDate:'2026-11-01',throughDate:'2027-01-31',workingDates:['2026-11-28'],closedDates:['2026-11-30']};
test('工作日时限采用冻结日历及上海时刻，调休工作日计入、休息日跳过',()=>{
 const deadline=workingDayDeadline(new Date('2026-11-27T16:30:00+08:00'),3,calendar);
 assert.equal(deadline.toISOString(),'2026-12-02T08:30:00.000Z');
 assert.equal(scenarioEarliestStart(new Date('2026-11-27T16:30:00+08:00'),false,calendar).toISOString(),deadline.toISOString());
 assert.equal(scenarioEarliestStart(new Date('2026-11-27T16:30:00+08:00'),true,calendar).toISOString(),'2026-12-04T08:30:00.000Z');
});
test('未有明确日历、超出批准期间、冲突日期或无效时刻不得猜测期限',()=>{
 for(const patch of [{sourceId:''},{sourceHash:''},{throughDate:'2026-11-29'},{workingDates:['2026-11-30']},{closedDates:['2026-02-30']},{workingDates:['2026-11-28','2026-11-28']}])assert.throws(()=>workingDayDeadline(new Date('2026-11-27T16:30:00+08:00'),3,{...calendar,...patch}));
 assert.throws(()=>workingDayDeadline(new Date('invalid'),3,calendar));
 assert.throws(()=>workingDayDeadline(new Date('2026-10-31T23:59:00+08:00'),3,calendar));
 assert.throws(()=>workingDayDeadline(new Date('2026-11-27T16:30:00+08:00'),1.5,calendar));
});
