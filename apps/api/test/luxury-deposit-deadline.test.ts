import test from 'node:test';
import assert from 'node:assert/strict';
import {depositDeadline,settlementDeadline,acceptedDepositPortion} from '../src/luxury-scenarios/deadlines';
test('an explicitly accepted portion cannot consume the entire deposit across separate original receipts',()=>{
 assert.equal(acceptedDepositPortion(6000,10000,12000,0,2000),6000);
 assert.throws(()=>acceptedDepositPortion(10000,10000,12000,0,2000));
 assert.throws(()=>acceptedDepositPortion(3000,10000,12000,4000,0));
 assert.throws(()=>acceptedDepositPortion(undefined,10000,12000,0,0));
});
test('whole deposit starts at latest of three real events; compensation starts on confirmation',()=>{
 const d=new Date('2026-11-26T01:00:00Z'), end=new Date('2026-11-27T01:00:00Z');
 assert.equal(depositDeadline(end,d,null),null);
 assert.equal(depositDeadline(end,d,d)?.triggerAt,end.toISOString());
 assert.equal(depositDeadline(end,d,d)?.dueAt,'2026-12-02T15:59:59.000Z');
 assert.equal(settlementDeadline(d)?.dueAt,'2026-12-01T15:59:59.000Z');
 assert.equal(settlementDeadline(new Date('2030-01-01T00:00:00Z'))?.status,'CALENDAR_REQUIRED');
});
