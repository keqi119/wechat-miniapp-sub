import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ownerRentLine} from './partner-statement-portal-fixture';
import type {Db} from '../src/common/db';
import type {team} from './partner-base-statement-fixture';

const key=(revision=0)=>({revision,idempotencyKey:randomUUID()});
const bj=()=>new Date(Date.now()+28800000).toISOString().replace('Z','+08:00');
const check=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
export async function exerciseRentAdjustment(db:Db,t:Awaited<ReturnType<typeof team>>,source:any){
 const {controller,a,b,c,d,account,limited,none,file}=t;
 const {id:originalId,revision}=source,original=source.lines[0],lineId=original.id;
 const preview=(user=a)=>controller.previewAdjustment(user,originalId,{lineId});
 await assert.rejects(preview(none),check('FORBIDDEN'));
 const p=await preview();
 assert.equal(p.state,'READY');assert.deepEqual(await preview(limited),p);
 assert.equal(p.deltaFen,-75924);assert.equal(p.platformDeltaFen,-23976);
 assert.equal(p.serviceRefundFen,80000);assert.equal(p.transportRefundFen,0);
 assert.equal(p.updatedBasisFen,199800);assert.equal(p.previousBasisFen,299700);
 assert.equal(p.previousFen,227772);assert.equal(p.updatedFen,151848);
 assert.equal(p.statementHash,source.c04.statementHash);assert.equal(p.revision,revision);
 assert.ok(!JSON.stringify(p).includes(original.sourceSnapshot.preview.payments[0].paymentId));
 const instruction=async(n:number)=>({...key(n),transactionId:randomUUID(),applicant:'合成经办',channel:'模拟线下',
  requestedAt:bj(),evidenceFileIds:[await file('PAYMENT')],allocations:[{lineId,amountFen:11848,
   dueOn:source.c04.balance.lines[0].dueOn,dueBasis:'合成原签付款条件'}]});
 await assert.rejects(controller.startTransfer(c,originalId,await instruction(revision)),check('C04_ADJUSTMENT_PENDING'));
 const input=()=>({...key(revision),statementHash:p.statementHash,sourceHash:p.sourceHash,originalLineId:lineId,accountVersionId:account.id});
 const create=(body:any,user=a)=>controller.additionalAdjustment(user,originalId,body);
 await assert.rejects(create(input(),none),check('FORBIDDEN'));
 await assert.rejects(create(input(),limited),check('FORBIDDEN'));
 await assert.rejects(create({...input(),revision:revision-1}),check('REVISION_CONFLICT'));
 await assert.rejects(create({...input(),originalLineId:randomUUID()}),check('C04_ADJUSTMENT_SOURCE'));
 await assert.rejects(create({...input(),sourceHash:'f'.repeat(64)}),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create({...input(),statementHash:'f'.repeat(64)}),check('C04_DIGEST'));
 await assert.rejects(create({...input(),amountFen:-1}),{name:'ZodError'});
 const same=input(),[x,y]=await Promise.all([create(same),create(same)]);
 assert.equal(x.id,y.id);assert.equal((await preview()).state,'CLAIMED');
 await assert.rejects(create(input()),check('C04_DUPLICATE'));
 await controller.discardRent(a,x.id,{...key(),reason:'模拟撤回更正草稿'});
 assert.equal((await preview()).state,'READY');
 const {id}=await create(input()),sheet=await controller.detail(a,id),entry=sheet.lines[0];
 assert.equal(entry.sourceType,'C03_ADJUSTMENT');assert.equal(entry.originalSettlementLineId,lineId);
 assert.equal(sheet.payableAmount,-75924);assert.equal(entry.sourceShareAmount,-99900);
 const adj=entry.sourceSnapshot.adjustment;
 assert.equal(adj.originalDocumentNumber,source.c04.confirmation.documentNumber);
 assert.equal(adj.originalProofHash,source.c04.confirmation.proofHash);assert.equal(adj.sequence,1);
 assert.equal(adj.previousDecisionId,original.sourceSnapshot.preview.decision.id);
 assert.deepEqual(entry.sourceSnapshot.preview.payments,original.sourceSnapshot.preview.payments);
 assert.deepEqual((await controller.detail(limited,id)).lines[0].sourceSnapshot.preview.payments,[]);
 await assert.rejects(db.partnerSettlementLine.update({where:{id:entry.id},data:{payableAmount:0}}),/C02_LINE_IMMUTABLE/);
 await assert.rejects(db.partnerSettlement.update({where:{id},data:{status:'OFFSET_REQUIRED'}}),/C04_BILATERAL_REQUIRED/);
 await controller.submit(a,id,key());
 const approve=(n:number)=>({...key(n),decision:'APPROVE',reason:'核对已确认差额'});
 await assert.rejects(controller.review(b,id,approve(1)),check('C04_BILATERAL_REQUIRED'));
 await controller.confirmRent(c,id,{...key(1),statementHash:sheet.c04.statementHash,documentNumber:'ADJ-'+randomUUID(),
  ownerSigner:'合成车方',platformSigner:'合成平台',ownerAuthority:'合成授权甲',platformAuthority:'合成授权乙',
  confirmedAt:bj(),evidenceFileIds:[await file('SETTLEMENT')]});
 await assert.rejects(controller.review(c,id,approve(2)),check('SETTLEMENT_SELF_REVIEW'));
 assert.equal((await controller.review(b,id,approve(2))).status,'OFFSET_REQUIRED');
 assert.equal((await controller.previewAdjustment(a,id,{lineId:entry.id})).state,'UNCHANGED');
 const recovery=async(kind:'RETURN'|'OFFSET',amountFen:number)=>{
  const opts=await controller.recoveryOptions(c,id),ret=opts.returns[0],target=opts.targets.find(o=>o.targetLineId===lineId)!;
  const linked=kind==='RETURN'?{paymentId:ret.paymentId,paymentLineId:ret.paymentLineId}:
   {targetId:originalId,targetLineId:lineId,targetHash:target.targetHash,targetRevision:target.targetRevision,
    targetDueOn:target.targetDueOn,targetDueBasis:target.targetDueBasis};
  assert.equal(ret.paymentLineId,lineId);assert.equal(target.availableFen,47772);
  assert.equal(opts.availableFen,kind==='RETURN'?75924:35924);
  const body={...key(opts.revision),kind,...linked,amountFen,basis:'BILATERAL',statementHash:opts.statementHash,
   dueOn:bj().slice(0,10),basisRef:randomUUID(),basisAt:bj(),basisFileIds:[await file('PAYMENT')],executedAt:bj(),
   reference:randomUUID(),evidenceFileIds:[await file('PAYMENT')],note:'依据合成凭证处理'};
  if(kind==='RETURN'){
   await assert.rejects(controller.recordRecovery(c,id,{...body,...key(opts.revision),paymentLineId:entry.id}),check('C04_RECOVERY_PAYMENT'));
  }
  const operation=await controller.recordRecovery(c,id,body);
  const decision={...approve(operation.revision),entryHash:operation.entryHash};
  await assert.rejects(controller.resolveRecovery(c,id,operation.recoveryId,decision),check('SETTLEMENT_SELF_REVIEW'));
  const resolve=()=>controller.resolveRecovery(d,id,operation.recoveryId,decision);
  const result=await resolve();assert.deepEqual(await resolve(),result);
  return result;
 };
 assert.equal((await recovery('RETURN',40000)).status,'OFFSET_REQUIRED');
 await assert.rejects(controller.startTransfer(c,originalId,await instruction(revision)),check('C04_ADJUSTMENT_PENDING'));
 assert.equal((await recovery('OFFSET',35924)).status,'RECOVERED');
 const settled=await controller.detail(a,id);
 assert.equal(settled.c04.recoveryProgress.outstandingFen,0);
 assert.equal(settled.c04.recoveryProgress.returnedFen,40000);
 assert.equal(settled.c04.recoveryProgress.offsetFen,35924);
 const updated=await controller.detail(a,originalId);
 assert.equal(updated.c04.statementHash,p.statementHash);assert.deepEqual(updated.lines,source.lines);
 assert.equal(updated.c04.balance.paidFen,180000);assert.equal(updated.c04.balance.unpaidFen,11848);
 assert.equal(updated.c04.adjustments.filter((s:any)=>s.status==='RECOVERED').length,1);
 const move=await controller.startTransfer(c,originalId,await instruction(updated.revision));
 const event=await controller.observeTransfer(c,originalId,move.transferId,{...key(move.revision),outcome:'PAID',queriedAt:bj(),
  queryRef:randomUUID(),note:'模拟余额回单',evidenceFileIds:[await file('PAYMENT')],paidAt:bj(),amountFen:11848,receipt:randomUUID()});
 await controller.reconcileTransfer(d,originalId,move.transferId,{...approve(event.revision),observationId:event.eventId});
 const closed=await controller.detail(b,originalId);
 assert.equal(closed.status,'SETTLED');assert.equal(closed.c04.balance.unpaidFen,0);
 assert.equal(closed.c04.balance.paidFen-40000,151848);
 const originalView=await ownerRentLine(db,b.admin.id,closed);
 const updateView=await ownerRentLine(db,b.admin.id,settled);
 assert.equal(originalView.basisFen,299700);assert.equal(originalView.balance.offsetFen,35924);
 assert.equal(updateView.kind,'DESIGNATION_ADJUSTMENT');assert.equal(updateView.basisFen,199800);
 assert.equal(updateView.previousFen,227772);assert.equal(updateView.updatedFen,151848);
 assert.equal(closed.c04.statementHash,p.statementHash);assert.equal((await preview()).state,'CLAIMED');
}
