import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentedRemainingRent,segmentedReceiptCorrectionSource,segmentTerminationReturnAt,segmentedTerminationVehicleId} from '../src/orders/termination-source';
test('annual gaps do not consume commitment and a partial final month caps termination compensation',()=>{
 const months=[{startDate:'2026-01-01',endDate:'2026-02-01',stopAt:'2026-02-01T00:00:00+08:00'}, {startDate:'2026-06-01',endDate:'2026-07-01',stopAt:'2026-07-01T00:00:00+08:00'}, {startDate:'2026-09-01',endDate:'2026-10-01',stopAt:'2026-09-16T00:00:00+08:00'}];
 assert.equal(segmentedRemainingRent(3000000,3,months),1500000);
 assert.equal(segmentedRemainingRent(3000000,3,months.slice(0,1)),6000000);
 assert.equal(segmentedRemainingRent(3000000,3,[]),9000000);
 assert.equal(segmentedRemainingRent(3000000,3,[...months.slice(0,2),{...months[2],priorCompletedPause:true}]),0);
});
test('annual termination vehicle remains the original signed vehicle after later segment or scene changes',()=>{
 const order={vehicleId:'current-scene-car',finalPlanSnapshot:{lessorSnapshot:{vehicleId:'original-car'}}},version={scopeSnapshot:{vehicleId:'original-car'}};
 assert.equal(segmentedTerminationVehicleId(order,version),'original-car');
 assert.throws(()=>segmentedTerminationVehicleId(order,{scopeSnapshot:{vehicleId:'current-scene-car'}}));
 assert.throws(()=>segmentedTerminationVehicleId(order,{scopeSnapshot:{}}));
});
test('a receipt correction changes only its bound returned segment and later dates are not capped by the old return',()=>{
 const order={id:'order',customerId:'customer',currentAssignmentId:null},segment={id:'segment',orderId:'order',customerId:'customer',status:'RETURNED',snapshotHash:'segment-hash',actualDeliveryAt:new Date('2026-09-01T00:00:00+08:00'),actualReturnAt:new Date('2026-09-11T00:00:00+08:00'),returnHandoverId:'handover'};
 const prior={id:'prior',orderId:'order',handoverId:'handover',assignmentId:'assignment',vehicleId:'vehicle',receivedAt:segment.actualReturnAt,isCurrent:true,factHash:'prior-hash'},h={id:'handover',orderId:'order',customerId:'customer',vehicleId:'vehicle',assignmentId:'assignment'},assignment={id:'assignment',orderId:'order',customerId:'customer',vehicleId:'vehicle',status:'CLOSED',startAt:segment.actualDeliveryAt,startReadingKm:100,returnHandoverId:'handover'};
 for(const day of [6,16]){
  const at=new Date(`2026-09-${String(day).padStart(2,'0')}T00:00:00+08:00`),event={...prior,id:'corrected',receivedAt:at,readingKm:200,isCurrent:false,previousEventId:'prior',sourceSnapshot:{},factHash:'corrected-hash',revision:2};
  const pin=segmentedReceiptCorrectionSource(order,[segment],at,event,prior,h,assignment,event),stop=segmentTerminationReturnAt(segment,pin);
  assert.equal(stop?.toISOString(),at.toISOString());assert.equal(segmentTerminationReturnAt({...segment,id:'other'},pin)?.toISOString(),segment.actualReturnAt.toISOString());
  const remaining=segmentedRemainingRent(3000000,3,[{startDate:'2026-09-01',endDate:'2026-10-01',stopAt:stop!.toISOString()}]);assert.equal(remaining,9000000-(day-1)*100000);
  assert.equal(pin.previousReceiptId,'prior');assert.equal(pin.segmentId,'segment');assert.equal(pin.receiptHash,'corrected-hash');
  for(const mutate of [{orderId:'other'},{handoverId:'other'},{assignmentId:'other'},{vehicleId:'other'},{previousEventId:'other'},{isCurrent:true}])assert.throws(()=>segmentedReceiptCorrectionSource(order,[segment],at,{...event,...mutate},prior,h,assignment,event));
  assert.throws(()=>segmentedReceiptCorrectionSource(order,[segment],at,event,prior,{...h,customerId:'other'},assignment,event));
  assert.throws(()=>segmentedReceiptCorrectionSource(order,[segment],at,event,prior,h,assignment,{...event,id:'later'}));
  assert.throws(()=>segmentedReceiptCorrectionSource(order,[{...segment,actualReturnAt:new Date('2026-09-12T00:00:00+08:00')}],at,event,prior,h,assignment,event));
 }
});
