import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

/** Roll back even when an expected database guard is missing. */
export async function expectRejectedMutation(db:any,mutate:(tx:any)=>Promise<unknown>,expected:RegExp){
 const unexpected=new Error('Database allowed a mutation that should have failed');
 await assert.rejects(db.serial(async(tx:any)=>{await mutate(tx);throw unexpected;}),(e:any)=>e!==unexpected&&expected.test(String(e)));
}

export async function pendingReceiptSibling(h:any,ret:any,supplement=false){
 const db=h.db,r1=await db.swapReceiptEvent.findFirstOrThrow({where:{changeId:ret.id,previousEventId:null}});
 const task=await db.fieldHandoverTask.findUniqueOrThrow({where:{id:r1.fieldTaskId}}),file=await h.proof(h.maker);
 async function propose(revision:number,proof=file){
  return h.post('/admin/handovers/'+r1.handoverId+'/received',{receivedAt:r1.receivedAt.toISOString(),readingKm:r1.readingKm+revision,storageLocation:'现场收回后停放库位',evidenceFileIds:[proof.id],revision,previousEventId:r1.id,correctionReason:'根据本份现场材料复核读数',handoverRevision:r1.handoverRevision,manifestHash:r1.manifestHash,taskVersion:task.version,idempotencyKey:randomUUID()});
 }
 const r2=await propose(r1.revision);
 if(supplement){
  const url='/admin/order-changes/'+ret.id+'/receipts';
  await h.post(url+'/review',{eventId:r2.id,revision:r2.revision,factHash:r2.factHash,decision:'REQUEST_EVIDENCE',reason:'请补充接收读数凭据',idempotencyKey:randomUUID()},h.reviewer);
  const r3=await propose(r2.revision,await h.proof(h.maker)),r4=await propose(r3.revision);
  const view=await h.get(url,h.reviewer),entry=view.events.find((e:any)=>e.id===r3.id);
  assert.deepEqual(entry.resolvableEvidenceRequests.map((x:any)=>x.eventId),[r2.id]);
  const review={eventId:r3.id,revision:r3.revision,factHash:r3.factHash,decision:'REJECT',reason:'已核实新增照片，维持原有效接收读数',idempotencyKey:randomUUID()};
  await h.reject(url+'/review',{...review,evidenceRequestEventIds:[r4.id]},h.reviewer,'RECEIPT_SUPPLEMENT_SOURCE');
  const resolved=await h.post(url+'/review',{...review,evidenceRequestEventIds:[r2.id]},h.reviewer);
  assert.equal(resolved.sourceSnapshot.resolvedEvidenceRequests[0].eventId,r2.id);
  return {r1,rejectRemaining:()=>reject(r4)};
 }
 const r3=await propose(r2.revision);
 assert.equal(r2.previousEventId,r1.id);assert.equal(r3.previousEventId,r1.id);
 async function reject(row:any){await h.post('/admin/order-changes/'+ret.id+'/receipts/review',{eventId:row.id,revision:row.revision,factHash:row.factHash,decision:'REJECT',reason:'独立复核后保留已核事实',idempotencyKey:randomUUID()},h.reviewer);}
 await reject(r3);
 return {r1,rejectRemaining:()=>reject(r2)};
}
