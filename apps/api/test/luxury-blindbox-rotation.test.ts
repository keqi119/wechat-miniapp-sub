import assert from 'node:assert/strict';
import test from 'node:test';
import {requireReschedulableRotation,rotationNoticeReceipt,rotationWindow} from '../src/luxury-blindbox/rotation-policy';
import {cancelUnusedRotation} from '../src/luxury-blindbox/rotation-service';
import {vehicleInsuredForWindow} from '../src/insurance/delivery-coverage';
import {addPublicationFacts} from './publish-readiness-fixture';

const delivered=new Date('2026-12-01T04:00:00Z');
const hour=3_600_000;
const after=(hours:number)=>new Date(+delivered+hours*hour);

test('normal rotation covers the next VIN until its 720-hour boundary or the earlier segment end',()=>{
 assert.deepEqual(rotationWindow(delivered,after(720),after(72*24)),{startsAt:after(720),endsAt:after(1440)});
 assert.deepEqual(rotationWindow(delivered,after(720),after(721)),{startsAt:after(720),endsAt:after(721)});
 assert.throws(()=>rotationWindow(delivered,after(719),after(720)));
 assert.throws(()=>rotationWindow(delivered,after(800),after(750)));
});

test('on-time receipt needs 72 hours before the deadline and an executable handover before that deadline',()=>{
 assert.equal(rotationNoticeReceipt(after(648),after(648),after(720),after(720)).timely,true);
 assert.equal(rotationNoticeReceipt(new Date(+after(648)+1),after(648),after(720),after(720)).timely,false);
 assert.equal(rotationNoticeReceipt(after(600),after(648),after(721),after(720)).timely,false);
 assert.throws(()=>rotationNoticeReceipt(after(649),after(648),after(640),after(720)));
});

test('segment return releases only the unused allocation hold and supports replay',async()=>{
 const row={id:'next',orderId:'order',currentHoldId:'replacement-hold',currentVehicleId:'B',status:'DRAWN',revision:1};
 const writes:any[]=[];
 const tx:any={
  luxuryBlindBoxAllocation:{findUnique:async()=>row,update:async(command:any)=>Object.assign(row,command.data)},
  luxuryBlindBoxRotationNotice:{updateMany:async()=>({count:0})},
  luxuryBlindBoxCustody:{findUnique:async()=>null},vehicleHold:{updateMany:async(command:any)=>{writes.push(command);return {count:1};}},
  vehicle:{updateMany:async(command:any)=>{writes.push(command);return {count:1};}},
 };
 await cancelUnusedRotation(tx,'order','custody-A',after(720));
 await cancelUnusedRotation(tx,'order','custody-A',after(720));
 assert.equal(row.status,'CANCELLED');
 assert.equal(writes.length,2);
 assert.equal(writes[0].where.blindBoxAllocationId,'next');
 assert.equal(writes[1].where.id,'B');
 assert.equal(writes[1].where.holdId,'replacement-hold');
});

test('a missed handover slot may be corrected only against the current undrawn revision',()=>{
 assert.doesNotThrow(()=>requireReschedulableRotation('READY',2,2));
 for(const [state,revision] of [['READY',1],['READY',undefined],['DRAWN',2],['CONFIRMED',2]] as const){
  assert.throws(()=>requireReschedulableRotation(state,2,revision));
 }
});

test('rotation requires both policies throughout the candidate window, including mid-period cancellation',async()=>{
 const vehicle={id:'vehicle',modelDefinitionId:'model',vin:'SYNTHET1C00000002',plateNumber:'沪TEST01'};
 const tx:any={vehicle:{findUnique:async()=>vehicle}};
 const {policies}=addPublicationFacts(tx,vehicle);
 assert.equal(await vehicleInsuredForWindow(tx,vehicle.id,delivered,after(720)),true);
 const insurance=policies[0],version=insurance.versions[0];
 insurance.versions.push({...structuredClone(version),id:'cancelled',version:2,effectiveAt:after(240),changeKind:'CANCELLATION'});
 assert.equal(await vehicleInsuredForWindow(tx,vehicle.id,delivered,after(240)),true);
 assert.equal(await vehicleInsuredForWindow(tx,vehicle.id,delivered,after(720)),false);
});
