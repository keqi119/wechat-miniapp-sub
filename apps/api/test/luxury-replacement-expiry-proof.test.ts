import test from 'node:test';
import assert from 'node:assert/strict';
import {replacementWorkOrderProof} from '../src/luxury-scenarios/replacement-work-order-proof';
test('a completed repair keeps its accepted replacement evidence and rejects a changed vehicle, occurrence or linked service request',()=>{
 const scope={id:'order',customerId:'client'},occurredAt=new Date(1700000000000);
 const w={id:'repair',kind:'REPAIR',vehicleId:'car',occurredAt,sourceServiceRequestId:'ticket',sourceServiceRequest:{id:'ticket',orderId:scope.id,customerId:scope.customerId}};
 const frozen={id:w.id,kind:w.kind,vehicleId:w.vehicleId,occurredAt:occurredAt.toISOString(),sourceServiceRequestId:'ticket'};
 assert.deepEqual(replacementWorkOrderProof({...w,status:'CLOSED'},scope,frozen),frozen);
 for(const delta of [{vehicleId:'other'},{occurredAt:new Date(0)},{sourceServiceRequestId:null},{sourceServiceRequest:{orderId:'foreign',customerId:scope.customerId}}])assert.throws(()=>replacementWorkOrderProof({...w,...delta},scope,frozen));
});
