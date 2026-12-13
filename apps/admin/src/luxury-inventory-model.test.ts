import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryDay,inventoryMonth,parseLuxuryInventory} from './luxury/inventory-model.ts';

const data={year:2026,asOf:'2026-12-07T01:00:00.000Z',vehicles:[{
 vehicleId:'car-a',plateNumber:'沪TEST1',title:'合成车辆',modelDefinitionId:'model-a',intervals:[
  {startAt:'2026-12-07T16:00:00Z',endAt:'2026-12-08T16:00:00Z',status:'PROJECTED_FREE'},
  {startAt:'2026-12-08T00:30:00Z',endAt:'2026-12-08T05:00:00Z',status:'BOOKED',scenarioId:'booking-a'},
  {startAt:'2026-12-09T16:00:00Z',endAt:'2026-12-10T16:00:00Z',status:'PROJECTED_FREE'},
 ]}],pendingBookings:[]};

test('booked hours override a forecast and midnight uses Shanghai business days',()=>{
 const {vehicles}=parseLuxuryInventory(data,2026);
 assert.equal(inventoryDay(vehicles[0],'2026-12-07').status,'FREE');
 assert.equal(inventoryDay(vehicles[0],'2026-12-08').status,'BOOKED');
 assert.equal(inventoryDay(vehicles[0],'2026-12-08').intervals.find(interval=>interval.scenarioId)?.scenarioId,'booking-a');
 assert.equal(inventoryDay(vehicles[0],'2026-12-09').status,'FREE');
 assert.equal(inventoryDay(vehicles[0],'2026-12-10').status,'PROJECTED_FREE');
 assert.equal(inventoryMonth(2028,2).length,29);
 assert.equal(inventoryMonth(2026,2).length,28);
});

test('a malformed schedule or response for another year cannot look like an available car',()=>{
 assert.throws(()=>parseLuxuryInventory(data,2027));
 assert.throws(()=>parseLuxuryInventory({...data,vehicles:[{...data.vehicles[0],intervals:[{...data.vehicles[0].intervals[0],status:'NEW_UNKNOWN_STATE'}]}]},2026));
 assert.throws(()=>parseLuxuryInventory({...data,vehicles:[data.vehicles[0],data.vehicles[0]]},2026));
});

test('a current blind-box hold distinguishes the fulfillment window from exclusive lock outside it',()=>{
 const base=data.vehicles[0];
 const hold={holdId:'hold-a',reservationId:'reserve-a',allocationId:'allocation-a',orderId:'box-order',poolVersionId:'pool-1',
  stage:'AWAITING_DRAW',startsAt:'2026-12-09T02:00:00Z',endsAt:'2027-01-09T02:00:00Z',expiresAt:null,
  expiryReviewRequired:false,globallyBlocksAdmission:true};
 const car={...base,blindBoxHold:hold,intervals:[{startAt:'2026-12-07T16:00:00Z',endAt:'2027-01-01T00:00:00Z',status:'HELD'}]};
 const [parsed]=parseLuxuryInventory({...data,vehicles:[car]},2026).vehicles;
 assert.equal(inventoryDay(parsed,'2026-12-09').holdStage,'AWAITING_DRAW');
 assert.equal(inventoryDay(parsed,'2026-12-08').holdStage,'LOCKED');
 for(const stage of ['BOOKED_OUTBOUND','BOOKED_RETURN']){
  const leg={...hold,stage,expiresAt:null};
  const parse=(blindBoxHold:unknown)=>parseLuxuryInventory({...data,vehicles:[{...car,blindBoxHold}]},2026).vehicles[0];
  assert.equal(inventoryDay(parse(leg),'2026-12-09').holdStage,stage);
  assert.throws(()=>parse({...leg,expiresAt:'2026-12-09T01:59:00Z'}));
 }
 for(const stage of ['DESIGNATION_OUTBOUND','DESIGNATION_RETURN']){
  const leg={...hold,stage,expiresAt:'2026-12-09T01:59:00Z'};
  const parse=(blindBoxHold:typeof leg)=>parseLuxuryInventory({...data,vehicles:[{...car,blindBoxHold}]},2026).vehicles[0];
  assert.equal(inventoryDay(parse(leg),'2026-12-09').holdStage,stage);
  assert.throws(()=>parse({...leg,expiresAt:'2026-12-10T01:00:00Z'}));
 }
 assert.throws(()=>parseLuxuryInventory({...data,vehicles:[{...car,blindBoxHold:{...hold,allocationId:null}}]},2026));
});
