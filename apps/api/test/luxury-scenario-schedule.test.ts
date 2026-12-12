import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleHold,scheduleInput} from '../src/luxury-scenarios/schedule';

test('expired quote remains exclusive in operations until its actual hold is released',()=>{
 const h={id:'h',vehicleId:'v',capacityRole:'RETURN',status:'HELD',quoteId:'q',expiresAt:new Date('2026-11-25T00:00:00Z')};
 const out=scheduleHold(h,new Date('2026-11-26T00:00:00Z'));
 assert.equal(out.exclusive,true);assert.equal(out.awaitingRelease,true);
 assert.equal(out.availableToSell,false);
 assert.equal(scheduleHold({...h,expiresAt:null},new Date()).awaitingRelease,false);
 assert.equal(scheduleHold({...h,status:'RELEASED'},new Date()).exclusive,false);
 assert.equal(scheduleHold({...h,status:'RELEASED'},new Date()).availableToSell,false,'released historical reservation is not proof of current vehicle availability');
});
test('schedule accepts bounded pagination and a coherent date range only',()=>{
 assert.equal(scheduleInput.parse({}).pageSize,20);
 assert.equal(scheduleInput.safeParse({pageSize:101}).success,false);
 assert.equal(scheduleInput.safeParse({fromAt:'2026-11-27T00:00:00Z',toAt:'2026-11-26T00:00:00Z'}).success,false);
 assert.equal(scheduleInput.safeParse({fromAt:'2026-11-26T00:00:00Z'}).success,false);
});
