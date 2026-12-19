import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Db} from '../src/common/db';
import type {PartnerSettlementController} from '../src/partners/settlement-controller';
import {withPaymentProgress} from '../src/partners/statement-transfer-progress';

const error=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
const key=(revision:number)=>({revision,idempotencyKey:randomUUID()});
const review=(revision:number)=>({...key(revision),decision:'APPROVE',reason:'合成复核'});
const at='2030-12-03T03:02:01+08:00';
const day=at.slice(0,10);

export async function verifyOffsetLast(db:Db,ctrl:PartnerSettlementController,credit:any,target:any,a:any,b:any,c:any,
 file:(name:string,kind?:string,ownerId?:string)=>Promise<any>,cash:number){
 const evidence=async(name:string)=>[(await file('last-'+cash+'-'+name,'PAYMENT')).id];
 const load=(id=target.id)=>ctrl.detail(b,id);
 if(cash){
  const transfer=await ctrl.startTransfer(c,target.id,{...key(target.revision),transactionId:randomUUID(),requestedAt:at,
   applicant:'合成申请',channel:'测试',evidenceFileIds:await evidence('request'),
   allocations:[{lineId:target.lines[0].id,amountFen:cash,dueOn:day,dueBasis:'双方约定'}]});
  const result=await ctrl.observeTransfer(c,target.id,transfer.transferId,{...key(transfer.revision),queriedAt:at,paidAt:at,amountFen:cash,
   note:'测试付款',outcome:'PAID',queryRef:'receipt',receipt:randomUUID(),evidenceFileIds:await evidence('payment')});
  await ctrl.reconcileTransfer(b,target.id,transfer.transferId,{...review(result.revision),observationId:result.eventId});
 }
 const before=await load();
 assert.equal(before.c04.balance.unpaidFen,100000-cash);
 const p={...key(credit.revision),statementHash:credit.c04.statementHash,amountFen:100000-cash,
  kind:'OFFSET',basis:'OFFSET_NOTICE',dueOn:day,basisAt:at,basisRef:'合成通知',basisFileIds:await evidence('notice'),
  reference:randomUUID(),executedAt:at,evidenceFileIds:await evidence('execution'),note:'合成抵销',
  targetId:target.id,targetLineId:target.lines[0].id,targetRevision:before.revision,targetHash:target.c04.statementHash,
  targetDueOn:day,targetDueBasis:'双方约定'};
 const held=await ctrl.recordRecovery(c,credit.id,p);
 const feedback=await ctrl.feedback(a,target.id,{...key(held.targetRevision!),source:'PHONE',message:'对抵销依据有异议'});
 const decision={...review(held.revision),entryHash:held.entryHash};
 await assert.rejects(ctrl.resolveRecovery(b,credit.id,held.recoveryId,decision),error('C04_RECOVERY_TARGET'));
 assert.equal((await load()).c04.balance.pendingOffsetFen,100000-cash);
 await ctrl.resolve(a,feedback.id,{...key(0),resolution:'合成核实，双方确认无异议'});
 await ctrl.resolveRecovery(b,credit.id,held.recoveryId,decision);
 const settled=await load(),closed=await load(credit.id);
 assert.equal(settled.status,'SETTLED');assert.equal(settled.c04.balance.unpaidFen,0);
 assert.equal(settled.c04.balance.paidFen,cash);assert.equal(settled.c04.balance.offsetFen,100000-cash);
 assert.equal(settled.payments.length,cash?1:0);assert.equal(closed.c04.recoveryProgress.outstandingFen,cash);
 assert.equal(closed.status,cash?'OFFSET_REQUIRED':'RECOVERED');
 const actor=await db.adminUser.create({data:{username:'masked-'+randomUUID(),role:'OPERATIONS',staffPersonId:randomUUID(),
  passwordHash:'synthetic-not-used',name:'合成只读',partnerCapabilities:['partner.settlements.read']}});
 const readOnly={admin:{id:actor.id,role:actor.role,authVersion:actor.authVersion}};
 const passive=await ctrl.detail(readOnly,credit.id),paid=await ctrl.detail(readOnly,target.id);
 assert.equal(passive.c04.recoveries,undefined);assert.equal(paid.c04.offsets,undefined);
 assert.equal(passive.c04.recoveryProgress.outstandingFen,cash);assert.equal(paid.c04.balance.offsetFen,100000-cash);
 for(const ref of [p.reference,...p.basisFileIds,...p.evidenceFileIds])assert.ok(!JSON.stringify([passive,paid]).includes(ref));
 await assert.rejects(ctrl.recoveryOptions(readOnly,credit.id),error('FORBIDDEN'));
}

export async function verifyRecovery(db:Db,ctrl:PartnerSettlementController,reduced:any,raised:any,target:any,root:any,
 a:any,b:any,c:any,alias:any,unauthorized:any,file:(name:string,kind?:string,ownerId?:string)=>Promise<any>){
 const id=reduced.id,ownerId=reduced.ownerId;
 const evidence=async(name:string)=>[(await file(name,'PAYMENT')).id];
 const load=async(p=id)=>ctrl.detail(b,p);
 const options=async()=>ctrl.recoveryOptions(c,id);
 const record=(body:any)=>ctrl.recordRecovery(c,id,body);
 const confirm=(p:any,body:any,who=b)=>ctrl.resolveRecovery(who,id,p.recoveryId,{...body,entryHash:p.entryHash});
 const start=await options();
 assert.equal(start.returns.length,3);assert.equal(start.targets.length,1);
 assert.equal(start.targets[0].targetRevision,target.revision);
 assert.equal(start.targets[0].availableFen,100000);
 const original=raised.payments[0];
 const from=start.returns.find((s:any)=>s.paymentId===original.id);
 assert.ok(from,'退款必须指向原收款行');
 assert.equal(from.availableFen,100000);assert.equal(from.paymentLineId,raised.lines[0].id);
 assert.equal(from.reference,original.reference);assert.equal(from.settlementId,raised.id);
 assert.ok(!JSON.stringify(start).includes('accountNumber'));
 const basis=async(name:string)=>({...key((await load()).revision),statementHash:reduced.c04.statementHash,
  basis:'BILATERAL',basisRef:'B-'+name,basisAt:at,dueOn:day,basisFileIds:await evidence('basis-'+name),
  reference:'EXEC-'+randomUUID(),executedAt:at,evidenceFileIds:await evidence('execution-'+name),note:'合成真实依据录入流程'});
 const refund={...await basis('A'),kind:'RETURN',paymentId:original.id,paymentLineId:from.paymentLineId,amountFen:100000};
 await assert.rejects(ctrl.recoveryOptions({admin:unauthorized},id),error('FORBIDDEN'));
 await assert.rejects(ctrl.recordRecovery({admin:unauthorized},id,refund),error('FORBIDDEN'));
 await assert.rejects(ctrl.recordRecovery(c,root.id,{...refund,revision:root.revision}),error('C04_RECOVERY_SOURCE'));
 await assert.rejects(record({...refund,ownerId:'x'}),{name:'ZodError'});
 await assert.rejects(record({...refund,revision:0}),error('REVISION_CONFLICT'));
 await assert.rejects(record({...refund,statementHash:'0'.repeat(64)}),error('C04_DIGEST'));
 await assert.rejects(record({...refund,paymentLineId:'foreign'}),error('C04_RECOVERY_PAYMENT'));
 await assert.rejects(record({...refund,paymentId:root.payments[0].id}),error('C04_RECOVERY_PAYMENT'));
 await assert.rejects(record({...refund,amountFen:100001}),error('C04_RECOVERY_PAYMENT'));
 await assert.rejects(record({...refund,reference:original.reference.toLowerCase()}),error('C04_RECEIPT_DUPLICATE'));
 await assert.rejects(record({...refund,evidenceFileIds:original.evidenceFileIds}),error('C04_RECEIPT_DUPLICATE'));
 await assert.rejects(record({...refund,evidenceFileIds:refund.basisFileIds}),error('C04_RECOVERY_FILES'));
 const [p,retry]=await Promise.all([record(refund),record(refund)]);
 assert.deepEqual(p,retry);
 const waiting=await load();
 assert.equal(waiting.c04.recoveryProgress.phase,'IN_REVIEW');assert.equal(waiting.c04.recoveryProgress.outstandingFen,200000);
 assert.equal(waiting.c04.recoveries.length,1);
 await assert.rejects(record({...refund,...key(waiting.revision)}),error('C04_RECOVERY_PENDING'));
 await assert.rejects(confirm(p,review(waiting.revision),c),error('SETTLEMENT_SELF_REVIEW'));
 await assert.rejects(confirm(p,review(waiting.revision),alias),error('SETTLEMENT_SELF_REVIEW'));
 await assert.rejects(confirm(p,review(waiting.revision),a),error('SETTLEMENT_SELF_REVIEW'));
 const returned=await confirm(p,{...review(waiting.revision),decision:'REJECT'});
 assert.equal((await load()).c04.recoveryProgress.phase,'OPEN');
 const accepted=await record({...refund,...key(returned.revision)});
 const approve=review(accepted.revision);
 const [ok,again]=await Promise.all([confirm(accepted,approve),confirm(accepted,approve)]);
 assert.deepEqual(ok,again);
 await assert.rejects(db.partnerStatementRecovery.update({where:{id:accepted.recoveryId},data:{amount:1}}));
 await assert.rejects(db.partnerStatementRecoveryReview.delete({where:{recoveryId:accepted.recoveryId}}));
 const after=await load();
 assert.equal(after.c04.recoveryProgress.returnedFen,100000);assert.equal(after.c04.recoveryProgress.outstandingFen,100000);
 assert.equal(after.status,'OFFSET_REQUIRED');assert.equal(after.payments.length,0);
 assert.equal((await options()).returns.some((s:any)=>s.paymentId===original.id),false);
 await assert.rejects(record({...refund,...key(after.revision),amountFen:1}),error('C04_RECOVERY_PAYMENT'));
 const another={...refund,...key(after.revision),paymentId:root.payments[0].id,paymentLineId:root.lines[0].id};
 await assert.rejects(record({...another,evidenceFileIds:await evidence('dup-ref'),reference:' '+refund.reference.toLowerCase()}),error('C04_RECEIPT_DUPLICATE'));
 await assert.rejects(record({...another,reference:randomUUID()}),error('C04_RECEIPT_DUPLICATE'));

 const offset={...await basis('B'),kind:'OFFSET',targetId:target.id,targetLineId:target.lines[0].id,
  targetRevision:target.revision,targetHash:target.c04.statementHash,targetDueOn:day,targetDueBasis:'合成已确认付款期',amountFen:60000};
 await assert.rejects(record({...offset,targetId:raised.id}),error('C04_RECOVERY_TARGET'));
 await assert.rejects(record({...offset,targetRevision:0}),error('REVISION_CONFLICT'));
 await assert.rejects(record({...offset,targetLineId:'alien'}),error('C04_RECOVERY_TARGET'));
 await assert.rejects(record({...offset,targetHash:'f'.repeat(64)}),error('C04_DIGEST'));
 await assert.rejects(record({...offset,amountFen:100001}),error('C04_RECOVERY_AMOUNT'));
 await assert.rejects(record({...offset,basis:'OFFSET_NOTICE',targetDueOn:'2030-12-04'}),error('C04_RECOVERY_TIME'));
 const held=await record(offset);
 const positive=await load(target.id);
 assert.equal(positive.revision,target.revision+1);assert.equal(positive.c04.balance.phase,'OFFSET_REVIEW');
 assert.equal(positive.c04.balance.pendingOffsetFen,60000);assert.equal(positive.c04.balance.unpaidFen,100000);
 const request={...key(positive.revision),requestedAt:at,applicant:'合成申请',channel:'测试',transactionId:randomUUID(),
  allocations:[{lineId:target.lines[0].id,amountFen:40000,dueOn:day,dueBasis:'约定'}],evidenceFileIds:await evidence('payment')};
 await assert.rejects(ctrl.startTransfer(c,target.id,request),error('C04_OFFSET_PENDING'));
 await assert.rejects(ctrl.review(b,target.id,{...review(positive.revision),decision:'REJECT'}),error('C04_HAS_RECOVERY'));
 const voided=await confirm(held,{...review(held.revision),decision:'REJECT'});
 const retryTarget=await load(target.id);assert.equal(retryTarget.c04.balance.pendingOffsetFen,0);
 const booked=await record({...offset,...key(voided.revision),targetRevision:retryTarget.revision});
 const checked=await confirm(booked,review(booked.revision));
 const applied=await load(target.id);assert.equal(applied.c04.balance.offsetFen,60000);
 assert.equal(applied.c04.offsets.at(-1).linked.sourceDocumentNumber,reduced.c04.confirmation.documentNumber);
 assert.equal((await load()).c04.recoveries.at(-1).linked.targetDocumentNumber,target.c04.confirmation.documentNumber);
 assert.equal(applied.c04.balance.unpaidFen,40000);assert.equal(applied.c04.balance.paidFen,0);
 assert.equal(applied.c04.balance.lines[0].offsetFen,60000);
 assert.equal(applied.c04.balance.lines[0].dueOn,day);assert.equal(applied.payments.length,0);
 assert.equal(checked.targetRevision,applied.revision);
 await assert.rejects(ctrl.startTransfer(c,target.id,{...request,...key(applied.revision),
  allocations:[{...request.allocations[0],amountFen:40001}]}),error('C04_ALLOCATION'));
 const transfer=await ctrl.startTransfer(c,target.id,{...request,...key(applied.revision)});
 const result={...key(transfer.revision),queriedAt:at,paidAt:at,amountFen:40000,note:'合成到账',outcome:'PAID',queryRef:'result',
  receipt:randomUUID(),evidenceFileIds:await evidence('payment-proof')};
 await assert.rejects(ctrl.observeTransfer(c,target.id,transfer.transferId,{...result,receipt:refund.reference}),error('C04_RECEIPT_DUPLICATE'));
 const observed=await ctrl.observeTransfer(c,target.id,transfer.transferId,result);
 await ctrl.reconcileTransfer(b,target.id,transfer.transferId,{...review(observed.revision),observationId:observed.eventId});
 const cleared=await load(target.id);
 assert.equal(cleared.status,'SETTLED');assert.equal(cleared.c04.balance.paidFen,40000);assert.equal(cleared.c04.balance.unpaidFen,0);
 assert.equal(cleared.payments.length,1);assert.equal(cleared.payments[0].amount,40000);
 const rest={...another,...await basis('C'),amountFen:40000};
 const last=await record(rest);
 await confirm(last,review(last.revision));
 const closed=await load();
 assert.equal(closed.status,'RECOVERED');
 assert.deepEqual(closed.c04.recoveryProgress,{phase:'RECOVERED',returnedFen:140000,offsetFen:60000,reviewFen:0,outstandingFen:0});
 await assert.rejects(record({...rest,...key(closed.revision)}),error('C04_RECOVERY_SOURCE'));
 const [summary,adjustment]=await withPaymentProgress(db,[cleared,closed].map(({ownerId,id,status,payableAmount})=>({ownerId,id,status,payableAmount})),ownerId);
 assert.equal(summary.paymentProgress?.phase,'SETTLED');assert.equal(summary.paymentProgress?.offsetFen,60000);
 assert.equal(summary.paymentProgress?.paidFen,40000);assert.equal(summary.paymentProgress?.unpaidFen,0);
 assert.deepEqual(adjustment.recoveryProgress,closed.c04.recoveryProgress);assert.ok(!JSON.stringify(adjustment).includes('reference'));
 assert.deepEqual((await load(root.id)).payments,root.payments);
}
