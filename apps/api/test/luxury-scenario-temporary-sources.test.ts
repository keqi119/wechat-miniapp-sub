import test from 'node:test';
import assert from 'node:assert/strict';
import {readTemporaryPossessions} from '../src/luxury-scenarios/exception-facts';

const scope={orderId:'o',customerId:'c'};
const body={caseId:'case',revision:1,actorId:'c',sourceHash:'hash'};
const offer={...body,id:'offer',kind:'TEMPORARY_OFFER',sourceJson:{vehicleId:'v',monthlyFen:3400000}};
const decision={...body,id:'response',kind:'TEMPORARY_ACCEPTED',sourceJson:{offerId:offer.id,offerHash:'hash',respondedAt:120}};
const receipt={...body,id:'physical',kind:'TEMPORARY_DELIVERY',sourceJson:{responseId:decision.id,offerId:'offer',assignmentId:'a',handoverId:'h',manifestHash:'m'}};
const db=(manifestHash='m')=>({swapReceiptEvent:{findFirst:async()=>null},vehicleReceiptEvent:{findFirst:async()=>null},vehicleAssignment:{findFirst:async()=>({...scope,id:'a',vehicleId:'v',startAt:new Date(100),endAt:null,deliveryHandoverId:'h'})},handover:{findFirst:async()=>({id:'h',status:'COMPLETED',manifestHash,actualAt:new Date(100),completedAt:new Date(101)})}});
test('only an explicitly bound physical handover makes a temporary acceptance billable',async()=>{
 assert.deepEqual(await readTemporaryPossessions(db(),scope,[offer,decision],150),[]);
 const [p]=await readTemporaryPossessions(db(),scope,[offer,decision,receipt],150);
 assert.equal(p.acceptedAt,120);assert.equal(p.deliveredAt,100);assert.equal(p.monthlyFen,3400000);
 await assert.rejects(readTemporaryPossessions(db('other'),scope,[offer,decision,receipt],150));
 const closed=db(),a=await closed.vehicleAssignment.findFirst();
 const broken={...closed,vehicleAssignment:{findFirst:async()=>({...a,endAt:new Date(140),status:'CLOSED',returnHandoverId:null})}};
 await assert.rejects(readTemporaryPossessions(broken,scope,[offer,decision,receipt],150));
});
