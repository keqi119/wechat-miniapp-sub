import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertIndependentStaffReview,requirePartnerCapability} from './capabilities';
import {changedRevision,financeCommand,type RevenueActor} from './revenue-types';
import {checkedEvidence} from './monthly-statement-evidence';
import {transferKey} from './statement-transfer-policy';
import {rejectLegacyReceipt,rejectVerifiedReceipt} from './statement-transfer-receipts';
import {intact,recoveryInput,recoveryDecision,recoveryProgress,assertRecoveryTime,type RecoveryInput} from './statement-recovery-policy';
import {leg,negativeScope,offsetTargets,returnSources,type Scope} from './statement-recovery-sources';
import {recoveryEntries,reportHash,reviewHash,type Entry} from './statement-recovery-ledger';

async function access(tx:any,actor:RevenueActor,id:string,review=false){
 await requirePartnerCapability(tx,actor,review?'partner.payments.review':'partner.payments.record');
 await requirePartnerCapability(tx,actor,'partner.payments.read');
 await requirePartnerCapability(tx,actor,'partner.settlements.read');
 const initial=await tx.partnerSettlement.findUnique({where:{id}});
 ensure(initial,404,'NOT_FOUND','结算单不存在');
 return initial;
}
export async function recoveryOptions(tx:any,actor:RevenueActor,id:string){
 const row=await access(tx,actor,id),scope=await negativeScope(tx,row);
 const existing=await recoveryEntries(tx,row.ownerId,{settlementId:id});
 const progress=recoveryProgress(row.payableAmount,existing);
 ensure(!progress.reviewFen,409,'C04_RECOVERY_PENDING','请先核对上一次处理');
 const returns=(await returnSources(tx,scope)).map(({proofHash,paymentHash,...item})=>item);
 const targets=(await offsetTargets(tx,scope)).map(({proofHash,confirmedAt,reviewedAt,...item})=>item);
 return {revision:row.revision,statementHash:scope.hash,availableFen:progress.outstandingFen,returns,targets};
}

async function checkedEntry(tx:any,scope:Scope,input:RecoveryInput,exclude?:string){
 const {row,hash,proof,line}=scope;
 ensure(hash===input.statementHash,409,'C04_DIGEST','调减单版本已变化，请刷新后核对');
 const {earliest,linked}=await leg(tx,scope,input,exclude);
 assertRecoveryTime(input,Math.max(earliest,+row.reviewedAt,Date.parse(proof.basis.confirmedAt)),Date.now());
 const basisEvidence=await checkedEvidence(tx,row.ownerId,input.basisFileIds,'PAYMENT');
 const evidence=await checkedEvidence(tx,row.ownerId,input.evidenceFileIds,'PAYMENT');
 const hashes=evidence.map(f=>f.sha256);
 const all=[...hashes,...basisEvidence.map(f=>f.sha256)];
 const originals=[...proof.evidenceSha256,...line.sourceSnapshot.evidence.map((f:any)=>f.sha256)];
 ensure(new Set(all).size===all.length&&!all.some(h=>originals.includes(h)),
  409,'C04_RECOVERY_FILES','请分别上传处理依据和实际执行原件，不得沿用调减原件或双方对账凭证');
 await rejectVerifiedReceipt(tx,input.reference,evidence);
 await rejectLegacyReceipt(tx,input.reference,hashes);
 const postingKey=transferKey(input.reference);
 const {idempotencyKey,...data}=input;
 return {...data,evidence,basisEvidence,linked,proofHash:proof.proofHash,postingKey};
}

async function advance(tx:any,actor:RevenueActor,row:any,report:{id:string;targetId:string|null;entryHash:string;amount:number},
 action:'RECORD'|'REJECT'|'APPROVE',remaining:number){
 const status=remaining?'OFFSET_REQUIRED':'RECOVERED';
 const result=await tx.partnerSettlement.update({where:{id:row.id},data:{status,revision:{increment:1}}});
 let targetRevision:number|undefined;
 if(report.targetId){
  const targetId=report.targetId;
  const target=await tx.partnerSettlement.findUniqueOrThrow({where:{id:targetId}});
  const [cash,offsets]=await Promise.all([
   tx.partnerSettlementPayment.aggregate({where:{settlementId:targetId,status:'RECONCILED'},_sum:{amount:true}}),
   recoveryEntries(tx,row.ownerId,{targetId}),
  ]);
  const amount=offsets.reduce((s,o)=>s+(o.decision==='APPROVE'?o.amount:0),0);
  const outstanding=target.payableAmount-amount-(cash._sum.amount||0);
  intact(target.ownerId===row.ownerId&&target.status==='APPROVED'&&outstanding>=0);
  const updated=await tx.partnerSettlement.update({where:{id:targetId},data:{
   status:outstanding?'APPROVED':'SETTLED',revision:{increment:1}}});
  targetRevision=updated.revision;
  await audit(tx,actor.id,'PARTNER_C04_OFFSET_'+action,'partner-settlements',targetId,
   {sourceId:row.id,recoveryId:report.id,revision:targetRevision});
 }
 await audit(tx,actor.id,'PARTNER_C04_RECOVERY_'+action,'partner-settlements',row.id,
  {recoveryId:report.id,targetId:report.targetId,amount:report.amount,revision:result.revision});
 return {recoveryId:report.id,entryHash:report.entryHash,status,revision:result.revision,...(targetRevision?{targetRevision}:{})};
}

export async function recordRecovery(tx:any,actor:RevenueActor,id:string,raw:unknown){
 const input=recoveryInput.parse(raw),{ownerId}=await access(tx,actor,id);
 return financeCommand(tx,actor,ownerId,'settlement.payment.record:recovery:'+id,input,async()=>{
  const row=await tx.partnerSettlement.findUniqueOrThrow({where:{id}});
  changedRevision(row,input.revision);
  const scope=await negativeScope(tx,row);
  const prior=await recoveryEntries(tx,ownerId,{settlementId:id});
  const progress=recoveryProgress(row.payableAmount,prior);
  ensure(!progress.reviewFen,409,'C04_RECOVERY_PENDING','已有待复核的返还或抵销，请先核对');
  ensure(input.amountFen<=progress.outstandingFen,409,'C04_RECOVERY_AMOUNT','本次金额超过调减待处理余额');
  const entry=await checkedEntry(tx,scope,input);
  const fields={ownerId,settlementId:id,version:prior.length+1,kind:input.kind,amount:input.amountFen,recordedBy:actor.id,
   paymentId:input.kind==='RETURN'?input.paymentId:null,paymentLineId:input.kind==='RETURN'?input.paymentLineId:null,
   targetId:input.kind==='OFFSET'?input.targetId:null,targetLineId:input.kind==='OFFSET'?input.targetLineId:null,entry};
  const saved=await tx.partnerStatementRecovery.create({data:{...fields,entryHash:reportHash(fields)}});
  return advance(tx,actor,row,saved,'RECORD',progress.outstandingFen);
 });
}

function originalInput(report:Entry,key:string){
 const {evidence,basisEvidence,linked,proofHash,postingKey,...fields}=report.entry;
 return recoveryInput.parse({...fields,idempotencyKey:key});
}
export async function resolveRecovery(tx:any,actor:RevenueActor,id:string,recoveryId:string,raw:unknown){
 const input=recoveryDecision.parse(raw),{ownerId}=await access(tx,actor,id,true);
 return financeCommand(tx,actor,ownerId,'settlement.payment.reconcile:recovery:'+id+':'+recoveryId,input,async()=>{
  const row=await tx.partnerSettlement.findUniqueOrThrow({where:{id}});
  changedRevision(row,input.revision);
  const prior=await recoveryEntries(tx,ownerId,{settlementId:id});
  const report=prior.at(-1);
  ensure(row.status==='OFFSET_REQUIRED'&&report&&report.id===recoveryId&&!report.review&&report.entryHash===input.entryHash,
   409,'C04_RECOVERY_CHANGED','当前凭证不属于该调减单或已复核，请刷新核对');
  const {evidence,basisEvidence,postingKey}=report.entry;
  await assertIndependentStaffReview(tx,actor.id,[report.recordedBy,...[...evidence,...basisEvidence].map(f=>f.adminId)]);
  const progress=recoveryProgress(row.payableAmount,prior);
  const approve=input.decision==='APPROVE';
  if(approve){
   const scope=await negativeScope(tx,row);
   const verified=await checkedEntry(tx,scope,originalInput(report,input.idempotencyKey),report.id);
   ensure(canonicalHash(verified)===canonicalHash(report.entry),409,'C04_RECOVERY_CHANGED','原件或关联付款信息已变化，请退回后核对');
  }
  const details={recoveryId,decision:input.decision,reason:input.reason,reviewedBy:actor.id,
   postingKey:approve?postingKey:null,proofSha256:approve?evidence.map((f:any)=>f.sha256):[]};
  await tx.partnerStatementRecoveryReview.create({data:{...details,reviewHash:reviewHash(details,report.entryHash)}});
  return advance(tx,actor,row,report,input.decision,progress.outstandingFen-(approve?report.amount:0));
 });
}
