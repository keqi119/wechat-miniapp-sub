import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {command} from './seven-module-journey-fixtures';
import {withAcceptedSceneSettlement} from './luxury-scenario-exception-fixture';

test('scoped responsibility revisions, frozen remedies, customer exit request and correction',{skip:process.env.NODE_ENV!=='test'},()=>withAcceptedSceneSettlement(async(h,order,customer,vehicle,ctx)=>{
 const {db,b,c,q,scope,assignmentId,proof,proposal,add,url,mine,a,now,serviceEndAt,foreign}=ctx;
 const exit={...command(1),settlementId:proposal.id,sourceHash:proposal.sourceHash};
 await h.reject(mine+'/exit-request',exit,foreign,'NOT_FOUND');
 const requested=await h.post(mine+'/exit-request',exit,customer);
 assert.deepEqual(await h.post(mine+'/exit-request',exit,customer),requested);
 assert.equal(requested.fact.kind,'EXIT_REQUESTED');
 assert.equal((await db.luxurySettlement.findUniqueOrThrow({where:{id:proposal.id}})).status,'CUSTOMER_CONFIRMED');
 assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'ACTIVE');
 const amended=await h.post(url+'/responsibilities',{...add,...command(requested.revision),replaces:{id:a.fact.id,hash:a.fact.sourceHash}});
 assert.equal(amended.revision,3);
 assert.equal((await db.luxurySettlement.findUniqueOrThrow({where:{id:proposal.id}})).status,'INVALIDATED');
 assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'ACTIVE');

 const hold=await db.vehicleHold.create({data:{orderId:order.id,kind:'LUXURY_SCENE',scenarioId:b.id,capacityRole:'RETURN',changeId:c.id,quoteId:q.id,vehicleId:vehicle.id}});
  await db.vehicle.update({where:{id:vehicle.id},data:{holdId:hold.id,status:'UNPUBLISHED',reservedOrderId:null}});
 const startAt=new Date(now).toISOString(),endAt=new Date(now+60000).toISOString();
 const defer={kind:'CUSTOMER_DEFERRED_HANDOVER',startAt,endAt,evidenceId:proof.id,readyEvidenceId:proof.id,noticeEvidenceId:proof.id};
 Date.now=()=>now+60000;
 await h.reject(url+'/responsibilities',{...command(amended.revision),...defer},h.maker,'EXCEPTION_DEFERRED_EVIDENCE');
 const notice=await h.post(url+'/ready-notices',{...command(amended.revision),holdId:hold.id,evidenceId:proof.id,place:'本单交接点'});
 const reply={...command(notice.revision),notice:{id:notice.fact.id,hash:notice.fact.sourceHash},startAt,endAt};
 await h.reject(mine+'/defer-handover',reply,foreign,'NOT_FOUND');
 const postponed=await h.post(mine+'/defer-handover',reply,customer);
 const recorded=await h.post(url+'/responsibilities',{...command(postponed.revision),...defer,deferral:{id:postponed.fact.id,hash:postponed.fact.sourceHash}});
 assert.equal(recorded.fact.kind,'RESPONSIBILITY');
 // Advance only the application clock driving exception cutoffs, preserving the actual service calendar and contract.
 const clock=Date.now,at=+serviceEndAt+12*3600000;
 try{
  Date.now=()=>at;
  const boundary=await h.post(url+'/responsibilities',{...add,...command(recorded.revision),startAt:new Date(+serviceEndAt-12*3600000).toISOString(),endAt:new Date(at).toISOString(),replaces:{id:amended.fact.id,hash:amended.fact.sourceHash}});
  const asOf=new Date(at).toISOString();
  const before=await h.post(url+'/settlements',{...command(boundary.revision),asOf});
  assert.equal(before.calculation.netFen,-124998);assert.equal(before.calculation.stopSource,'NATURAL_EXPIRY');
  const renewal=await db.orderChange.create({data:{...scope,kind:'RENEWAL',priorTermsHash:c.priorTermsHash,priorTerms:{},originalContractId:c.originalContractId,reason:'合成未签续期',createdBy:h.maker.id,idempotencyKey:randomUUID(),requestHash:randomUUID()}});
  const pay=await db.payment.findFirstOrThrow({where:{customerId:customer.id,bill:{orderId:order.id}}});
  await db.payment.update({where:{id:pay.id},data:{reconciliationRequired:true}});
  await h.reject(url+'/natural-expiry',command(boundary.revision),h.maker,'SCENE_EXPIRY_PAYMENT_PENDING');
  assert.equal((await db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'HELD');
  await db.payment.update({where:{id:pay.id},data:{reconciliationRequired:false}});
  const expired=await h.post(url+'/natural-expiry',command(boundary.revision));
  assert.equal(expired.fact.kind,'NATURAL_EXPIRY');
  assert.equal((await db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'RELEASED');
  assert.equal((await db.vehicleAssignment.findUniqueOrThrow({where:{id:assignmentId}})).status,'ACTIVE');
  assert.equal((await db.orderChange.findUniqueOrThrow({where:{id:renewal.id}})).status,'DRAFT');
  const after=await h.post(url+'/settlements',{...command(expired.revision),asOf});
  assert.equal(after.calculation.netFen,-124998);assert.equal(after.status,'PROPOSED');
  assert.equal((await db.delayQuote.findUniqueOrThrow({where:{id:q.id}})).commercialHash,q.commercialHash);
 }finally{Date.now=clock;}
}));
