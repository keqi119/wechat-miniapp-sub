import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Db} from '../src/common/db';
import type {PartnerSettlementController} from '../src/partners/settlement-controller';
import {verifyOffsetLast,verifyRecovery} from './partner-statement-recovery-fixture';
import {fixedRentPreview} from '../src/partners/fixed-rent-preview';

const error=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
const key=(revision:number)=>({revision,idempotencyKey:randomUUID()});
const review=(revision:number)=>({...key(revision),decision:'APPROVE',reason:'合成复核'});
const now='2030-12-03T03:02:01+08:00';

export async function verifyAdjustments(db:Db,controller:PartnerSettlementController,rootId:string,a:any,b:any,c:any,alias:any,
 unauthorized:any,file:(name:string,kind?:string,ownerId?:string)=>Promise<any>,evidence:any,foreignId:string){
 const original=await controller.detail(b,rootId),line=original.lines[0],{ownerId,accountVersionId}=original;
 const snapshot=await db.partnerSettlementLine.findUniqueOrThrow({where:{id:line.id}});
 const old=line.sourceSnapshot.preview;
 const input={...old.facts,agreementVersionId:old.agreement.agreementVersionId,vehicleId:old.agreement.vehicleId};
 const updated={...input,events:[input.events[0],{...input.events[1],kind:'PAYABLE',decisionRef:'NEW-DECISION-01',reason:'已查清，可计租'}]};
 const make=async(prior:any,input:any,code:string)=>({...key(prior.revision),accountVersionId,
  originalLineId:prior.lines[0].id,statementHash:prior.c04.statementHash,input,
  previewDigest:(await fixedRentPreview(db,ownerId,input)).digest,reason:'合成更正，依据实际责任重新计算',documentNumber:code,
  occurredOn:'2030-12-02',evidenceFileIds:[(await file(code)).id]});
 const request=await make(original,updated,'FACT-01');
 const issue=(r:any)=>controller.adjustRent(a,rootId,r);
 await assert.rejects(controller.adjustRent({admin:unauthorized},rootId,request),error('FORBIDDEN'));
 await assert.rejects(issue({...request,payableAmount:1}),{name:'ZodError'});
 await assert.rejects(issue({...request,revision:0}),error('REVISION_CONFLICT'));
 await assert.rejects(issue({...request,originalLineId:'different'}),error('C04_ADJUSTMENT_SOURCE'));
 await assert.rejects(issue({...request,statementHash:'1'.repeat(64)}),error('C04_DIGEST'));
 await assert.rejects(issue({...request,previewDigest:'1'.repeat(64)}),error('C04_PREVIEW_CHANGED'));
 await assert.rejects(issue({...request,input:{...updated,month:'2030-10'}}),error('C04_ADJUSTMENT_SCOPE'));
 await assert.rejects(issue({...request,input:{...updated,vehicleId:'another'}}),error('C04_ADJUSTMENT_SCOPE'));
 await assert.rejects(issue({...request,occurredOn:'2030-12-04'}),error('C04_ADJUSTMENT_TIME'));
 await assert.rejects(issue({...request,evidenceFileIds:[foreignId]}),error('SETTLEMENT_EVIDENCE_REQUIRED'));
 await assert.rejects(issue({...request,evidenceFileIds:[(await file('deployment')).id]}),error('C04_ADJUSTMENT_EVIDENCE'));
 await assert.rejects(issue({...request,evidenceFileIds:evidence.evidenceFileIds}),error('C04_ADJUSTMENT_EVIDENCE'));
 await assert.rejects(issue(await make(original,input,'UNCHANGED')),error('C04_ADJUSTMENT_UNCHANGED'));
 const discarded=await issue({...request,...key(original.revision)});
 await controller.discardRent(a,discarded.id,{...key(0),reason:'模拟撤回'});
 const [draft,retry]=await Promise.all([issue(request),issue(request)]);
 assert.equal(draft.id,retry.id);assert.equal(draft.payableAmount,100000);assert.equal(draft.status,'DRAFT');
 await assert.rejects(issue({...request,...key(original.revision)}),error('C04_ADJUSTMENT_EXISTS'));
 const state=async(id:string)=>controller.detail(b,id);
 const oldAgain=await state(rootId);
 assert.equal(oldAgain.status,'PAID');assert.equal(oldAgain.c04.balance.paidFen,2500000);
 assert.equal(oldAgain.c04.statementHash,original.c04.statementHash);
 assert.deepEqual(oldAgain.c04.adjustments.map((p:any)=>p.id).sort(),[discarded.id,draft.id].sort());
 const detail=await state(draft.id),first=detail.lines[0],source=first.sourceSnapshot.adjustment;
 assert.equal(first.originalSettlementLineId,line.id);assert.equal(source.previousFen,2500000);
 assert.equal(source.updatedFen,2600000);assert.equal(source.sequence,1);assert.equal(source.originalSettlementId,rootId);
 assert.equal(source.originalStatementHash,original.c04.statementHash);assert.equal(source.originalProofHash,original.c04.confirmation.proofHash);
 assert.equal(source.deltaFen,100000);assert.equal(source.customerRefundFen,0);
 await assert.rejects(db.partnerSettlementLine.update({where:{id:first.id},data:{payableAmount:200000}}));
 const sign=async (d:any,code:string)=>{
  await controller.submit(a,d.id,key(0));
  await assert.rejects(controller.review(b,d.id,review(1)),error('C04_BILATERAL_REQUIRED'));
  await controller.confirmRent(c,d.id,{...evidence,...key(1),documentNumber:code,statementHash:d.statementHash,evidenceFileIds:[(await file(code)).id]});
  await assert.rejects(controller.review(alias,d.id,review(2)),error('SETTLEMENT_SELF_REVIEW'));
  await controller.review(b,d.id,review(2));return state(d.id);
 };
 const raised=await sign(draft,'CONFIRM-01');
 assert.equal(raised.c04.balance.unpaidFen,100000);
 const reverting={...updated,events:[{...updated.events[0],endsAt:'2030-11-11T00:00:00+08:00'},
   {...updated.events[1],kind:'SUPPLIER',decisionRef:'RD-REVISED-02'}]};
 const later=await make(raised,reverting,'FACT-02');
 await assert.rejects(controller.adjustRent(a,raised.id,await make(raised,input,'UNCERTAIN')),error('C04_NEW_UNRESOLVED_TIME'));
 const down=await controller.adjustRent(a,raised.id,later);
 await assert.rejects(controller.review(b,raised.id,{...review(3),decision:'REJECT'}),error('C04_HAS_ADJUSTMENT'));
 const reduced=await sign(down,'CONFIRM-02');
 assert.equal(reduced.status,'OFFSET_REQUIRED');assert.equal(reduced.payableAmount,-200000);
 const delta=reduced.lines[0].sourceSnapshot.adjustment;
 assert.equal(delta.previousFen,2600000);assert.equal(delta.updatedFen,2400000);assert.equal(delta.rootSettlementId,rootId);
 assert.equal(delta.sequence,2);assert.equal(delta.decreaseFen,200000);assert.equal(delta.increaseFen,0);
 assert.equal(reduced.c04.balance,undefined);assert.equal(reduced.payments.length,0);
 const application={...key(3),requestedAt:now,applicant:'合成申请人',transactionId:randomUUID(),channel:'测试渠道',
  evidenceFileIds:[(await file('additional request','PAYMENT')).id],
  allocations:[{lineId:first.id,amountFen:100000,dueOn:'2030-12-10',dueBasis:'更正单双方确认'}]};
 await assert.rejects(controller.startTransfer(c,down.id,{...application,allocations:[{...application.allocations[0],lineId:reduced.lines[0].id}]}),error('C04_NOT_PAYABLE'));
 const transfer=await controller.startTransfer(c,draft.id,application);
 const report=await controller.observeTransfer(c,draft.id,transfer.transferId,{...key(4),queryRef:'SUP-'+randomUUID(),note:'合成补付',
  paidAt:now,queriedAt:now,amountFen:100000,outcome:'PAID',receipt:randomUUID(),evidenceFileIds:[(await file('supplement','PAYMENT')).id]});
 await controller.reconcileTransfer(b,draft.id,transfer.transferId,{...review(5),observationId:report.eventId});
 assert.equal((await state(draft.id)).c04.balance.paidFen,100000);
 assert.equal((await state(down.id)).status,'OFFSET_REQUIRED');
 assert.deepEqual(await db.partnerSettlementLine.findUniqueOrThrow({where:{id:line.id}}),snapshot);
 assert.equal((await state(rootId)).c04.balance.paidFen,2500000);
 const change=await make(reduced,{...updated,events:[reverting.events[0],updated.events[1]]},'DEC-03');
 const final=await sign(await controller.adjustRent(a,down.id,change),'CONFIRM-03');
 await verifyRecovery(db,controller,reduced,await state(draft.id),final,await state(rootId),a,b,c,alias,unauthorized,file);
 const ids=[discarded.id,draft.id,down.id,final.id];
 let from=await state(final.id);
 for(const cash of [0,40000]){
  const next=await make(from,reverting,'FACT-D-'+cash);
  const credit=await sign(await controller.adjustRent(a,from.id,next),'CONFIRM-D-'+cash);
  const up=await make(credit,{...updated,events:[reverting.events[0],updated.events[1]]},'FACT-U-'+cash);
  const target=await sign(await controller.adjustRent(a,credit.id,up),'CONFIRM-U-'+cash);
  await verifyOffsetLast(db,controller,credit,target,a,b,c,file,cash);
  ids.push(credit.id,target.id);from=await state(target.id);
 }
 return ids;
}
