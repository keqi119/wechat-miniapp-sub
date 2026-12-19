import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {LuxuryBlindBoxAllocation} from '@prisma/client';
import {drawAllocation,publicCandidates} from '../src/luxury-blindbox/draw';
import {blindBoxDrawStore} from '../src/luxury-blindbox/store';
import type {JourneyHarness} from './seven-module-journey-fixtures';

/** Simulate a later disclosure clock only inside a deliberately rejected test transaction. */
export async function verifyDrawClockRollback(h:JourneyHarness,allocation:LuxuryBlindBoxAllocation){
 const {db}=h,{id,customerId,appId}=allocation,owner={customerId,appId};
 const read=async()=>({
  allocation:await db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id}}),
  holds:await db.vehicleHold.findMany({where:{blindBoxAllocationId:id},orderBy:{id:'asc'}}),
  points:await db.luxuryPointsAccount.findUniqueOrThrow({where:{customerId}}),
  entries:await db.luxuryPointsJournal.count({where:{customerId}}),
  draws:await db.luxuryBlindBoxDraw.count({where:{allocationId:id}}),
  disclosures:await db.auditLog.count({where:{resourceId:id,actorId:customerId,action:'BLIND_BOX_DRAW_DISCLOSED'}}),
 });
 const before=await read();
 assert.equal(before.draws,0);
 assert.equal(before.disclosures,0);
 assert.ok(before.holds.some(h=>h.status==='HELD'&&h.id===allocation.currentHoldId));
 await assert.rejects(db.serial(async tx=>{
  const at=new Date();
  const disclosed=await publicCandidates(blindBoxDrawStore(tx),owner,id,'FIRST',at);
  await tx.auditLog.create({data:{
   actorType:'CUSTOMER',actorId:customerId,resourceType:'luxury-blind-box-allocations',resourceId:id,
   action:'BLIND_BOX_DRAW_DISCLOSED',data:{fingerprint:disclosed.fingerprint},createdAt:new Date('2099-01-01T00:00:00Z'),
  }});
  await drawAllocation(blindBoxDrawStore(tx),owner,id,{revision:disclosed.revision,round:'FIRST',
   candidateFingerprint:disclosed.fingerprint,idempotencyKey:randomUUID()},at);
  assert.fail('a reversed clock cannot produce a signed delivery');
 }),(e:any)=>e.getStatus?.()===409&&e.getResponse().error?.code==='BLIND_BOX_DRAW_TIME_CONFLICT');
 assert.deepEqual(await read(),before);
}
