import {ensure} from '../common/errors';
import {currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import type {readSettlementRecovery} from './settlement-amounts-backend';

export async function verifiedSwapReceipt(tx:any,changeId:string){
 const approved=await currentSwapReceipt(tx,changeId),projected=await currentSwapReceipt(tx,changeId,true);
 ensure(approved?.id===projected?.id,409,'SCENE_RECEIPT_RECONCILIATION','已核准的实际归还更正尚待财务处理');
 return approved;
}
export function signingOutcomeResolved(contract:any,cancelledAmendment=false){
 const t=contract.electronicTask;
 if(cancelledAmendment){
  if(contract.status==='SIGNED'||contract.signedFileId||contract.signingLeaseUntil)return false;
  if(!t)return ['REJECTED','EXPIRED'].includes(contract.status);
  if(!t.withdrawnAt||!['WITHDRAWN','RETIRED','EXPIRED','DECLINED'].includes(t.status)||t.legalCompletedAt||t.stoppedEvidenceId)return false;
  return t.stopStatus==='PROVIDER_CLOSED'||(t.stopStatus==='STOPPED_LOCAL_ONLY'&&Array.isArray(t.parties)&&t.parties.every((p:any)=>!p.attemptedAt));
 }
 if(contract.status==='SIGNED')return !t||t.status==='ARCHIVED';
 if(!['REJECTED','EXPIRED'].includes(contract.status)||contract.signingLeaseUntil)return false;
 if(!t)return true;
 return ['WITHDRAWN','RETIRED','EXPIRED','DECLINED'].includes(t.status)&&!t.legalCompletedAt&&!t.stoppedEvidenceId&&
  (t.stopStatus==='PROVIDER_CLOSED'||(!t.stopStatus&&!t.parties.some((p:any)=>p.attemptedAt)));
}
export async function requireResolvedSceneSigning(tx:any,booking:any){
 const scope={orderId:booking.orderId,customerId:booking.customerId,scenarioId:booking.id};
 const changes=await tx.orderChange.findMany({where:scope,select:{id:true,kind:true,status:true}});
 ensure(!changes.some((c:any)=>c.kind==='LUXURY_SCENE_AMENDMENT'&&!['APPLIED','REJECTED','CANCELLED'].includes(c.status)),409,'SCENE_AMENDMENT_PENDING');
 const quotes=await tx.delayQuote.findMany({where:{changeId:{in:changes.map((c:any)=>c.id)}},select:{id:true,changeId:true}});
 const cancelled=new Set(changes.filter((c:any)=>c.kind==='LUXURY_SCENE_AMENDMENT'&&c.status==='CANCELLED').map((c:any)=>c.id));
 const cancelledQuotes=new Set(quotes.filter((q:any)=>cancelled.has(q.changeId)).map((q:any)=>q.id));
 const ids=quotes.map((q:any)=>q.id);
 const contracts=await tx.contract.findMany({where:{orderId:scope.orderId,customerId:scope.customerId,delayQuoteId:{in:ids}},include:{electronicTask:{include:{parties:true}}}});
 const historical=await tx.electronicSigningTask.findMany({where:{archiveVersion:{archive:{orderId:scope.orderId,subjectType:'ORDER_CHANGE_QUOTE',subjectId:{in:ids}}}},include:{parties:true,archiveVersion:{select:{archive:{select:{subjectId:true}}}}}});
 ensure(contracts.every((c:any)=>signingOutcomeResolved(c,cancelledQuotes.has(c.delayQuoteId)))&&historical.every((t:any)=>signingOutcomeResolved({status:t.status==='ARCHIVED'?'SIGNED':'REJECTED',electronicTask:t},cancelledQuotes.has(t.archiveVersion.archive.subjectId))),409,'SCENE_EXPIRY_SIGNATURE_PENDING','场景签署结果尚未核清');
}
export function requireDeferralSource(ctx:any,ref:{id:string;hash:string}|undefined,start:number,end:number|null){
 const f=ref&&ctx.facts.find((f:any)=>f.id===ref.id&&f.sourceHash===ref.hash&&f.kind==='CUSTOMER_DEFERRED'&&f.actorId===ctx.booking.customerId&&f.caseId===ctx.record.id);
 ensure(f&&f.sourceJson.bookingId===ctx.booking.id&&f.sourceJson.startAt<=start&&end!==null&&end<=f.sourceJson.endAt,409,'EXCEPTION_DEFERRED_EVIDENCE','须有本客户对已通知备车时段的推迟确认');
 return f;
}
export function recoveryAcceptance(r:Awaited<ReturnType<typeof readSettlementRecovery>>,acceptedHash:string|undefined){
 if(!r.totalAmountFen){ensure(!acceptedHash,409,'SETTLEMENT_RECOVERY_CHANGED');return null;}
 ensure(acceptedHash===r.recoveryHash,409,'SETTLEMENT_RECOVERY_ACCEPTANCE_REQUIRED','请确认本方案列出的已付补偿追回金额及来源');
 return {...r,acceptedAt:new Date().toISOString()};
}
