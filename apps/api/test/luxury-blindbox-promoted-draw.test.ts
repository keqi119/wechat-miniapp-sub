import assert from 'node:assert/strict';
import test from 'node:test';
import type {Prisma} from '@prisma/client';
import {publicCandidates} from '../src/luxury-blindbox/draw';
import {blindBoxDrawStore} from '../src/luxury-blindbox/store';

const owner={customerId:'customer-1',appId:'app-1'};
const at=new Date('2026-12-10T00:00:00Z');
const base={
 ...owner,id:'allocation-1',orderId:'order-1',contractId:'contract-1',poolVersionId:'pool-1',ruleVersionId:'BLIND_BOX_V1_9',
 sourceKey:'reservation:reservation-1',status:'READY',currentVehicleId:'vehicle-1',currentHoldId:'hold-1',currentModelKey:null,
 startsAt:new Date('2026-12-11T00:00:00Z'),endsAt:new Date('2027-01-11T00:00:00Z'),revision:0,redrawCount:0,
 poolSnapshot:[{key:'urus',label:'Urus',years:[{modelId:'model-1',year:2022}]}],
};
const proof={
 contractId:'contract-1',paidBillIds:['deposit-1','rent-1'],paymentIds:['paid-deposit-1','paid-rent-1'],
 signedFileId:'archive-file-1',archiveVersionId:'archive-version-1',reservationId:'reservation-1',packageHash:'a'.repeat(64),
};
function store(readinessSnapshot:unknown){
 const tx={
  async $queryRaw(){},
  luxuryBlindBoxAllocation:{async findFirst(){return {...base,readinessSnapshot};}},
  luxuryBlindBoxReservation:{async findFirst(){return null;}},
  order:{async findFirst(){return{id:base.orderId,status:'AWAITING_HANDOVER',finalPlanSnapshot:{lessorSnapshot:{ownerId:'lessor-1'}}};}},
 };
 return blindBoxDrawStore(tx as unknown as Prisma.TransactionClient);
}
const refused=(error:unknown)=>(error as {getResponse?:()=>{error?:{code:string}}}).getResponse?.().error?.code==='BLIND_BOX_SOURCE_INVALID';

test('legacy PAID bill identifiers alone cannot admit an allocation to draw',async()=>{
 await assert.rejects(publicCandidates(store({paidBillIds:proof.paidBillIds}),owner,base.id,'FIRST',at),refused);
});

test('a complete proof-shaped snapshot still needs a persisted promoted reservation',async()=>{
 await assert.rejects(publicCandidates(store(proof),owner,base.id,'FIRST',at),refused);
});
