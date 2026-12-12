import type {LuxuryBlindBoxAllocation,Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {lockOrder} from '../offline-documents/readiness';
import {publicCandidates} from './draw';
import {blindBoxR4RuleVersion} from './r4-documents';
import {rotationProof} from './rotation-policy';
import {readEffectiveRotationDeadline} from './retention-policy';
import {blindBoxDrawStore} from './store';
import {deliveryProof,rotationIssue,verifyRotationNotice} from './rotation-notice-policy';

type Tx=Prisma.TransactionClient;
type Choices=Awaited<ReturnType<typeof publicCandidates>>;

// The caller holds the order lock. The bulletin is scoped to this app, never to a
// shared phone number. Issuing a bulletin cannot produce a customer receipt.
async function issue(tx:Tx,row:LuxuryBlindBoxAllocation,fresh:Choices,at:Date){
 const proof=rotationProof.parse(row.readinessSnapshot);
 const custody=await tx.luxuryBlindBoxCustody.findFirstOrThrow({where:{
  id:proof.custodyId,orderId:row.orderId,contractId:row.contractId,customerId:row.customerId,
 }});
 const deadlineAt=await readEffectiveRotationDeadline(tx,custody);
 ensure(custody.noticeDueAt&&deadlineAt<custody.segmentEndAt&&row.appId===luxuryAppId&&
  row.sourceKey==='rotation:'+custody.id&&row.status==='READY'&&row.ruleVersionId===blindBoxR4RuleVersion&&
  (!proof.deadlineAt||proof.deadlineAt===deadlineAt.toISOString())&&
  fresh.allocationId===row.id&&fresh.revision===row.revision&&fresh.round==='FIRST'&&fresh.items.length,
  409,'BLIND_BOX_ROTATION_NOTICE_STALE','本次轮换条件已变化，请核对最新交接与候选');
 const data=rotationIssue({
  orderId:row.orderId,customerId:row.customerId,appId:row.appId,allocationId:row.id,custodyId:custody.id,
  revision:row.revision,packageHash:proof.packageHash,deadlineAt,exchangeAt:row.startsAt,endsAt:row.endsAt,
  candidateFingerprint:fresh.fingerprint,handoverLocation:proof.handoverLocation,items:fresh.items,
 },at);
 const last=await tx.luxuryBlindBoxRotationNotice.findFirst({where:{allocationId:row.id,withdrawnAt:null}});
 if(last?.contentHash===data.contentHash){
  verifyRotationNotice(last);
  return last;
 }
 if(last)await tx.luxuryBlindBoxRotationNotice.update({where:{id:last.id,withdrawnAt:null},
  data:{withdrawnAt:at,withdrawalCode:'DISCLOSURE_CHANGED'}});
 if(proof.notice){
  // The original receipt remains in the immutable disclosure history and in the audit log.
  const {notice,...unchanged}=proof;
  await tx.luxuryBlindBoxAllocation.update({where:{id:row.id,status:'READY',revision:row.revision},
   data:{readinessSnapshot:unchanged}});
  await audit(tx,'SYSTEM','BLIND_BOX_ROTATION_REDISCLOSED','luxury-blind-box-allocations',row.id,
   {orderId:row.orderId,custodyId:custody.id,prior:notice,contentHash:data.contentHash},'SYSTEM');
 }
 const created=await tx.luxuryBlindBoxRotationNotice.create({data});
 await audit(tx,'SYSTEM','BLIND_BOX_ROTATION_ISSUED','luxury-blind-box-notices',created.id,
  {allocationId:row.id,orderId:row.orderId,revision:row.revision,contentHash:data.contentHash},'SYSTEM');
 return created;
}

export async function publishRotationNotice(tx:Tx,orderId:string,allocationId:string,at:Date){
 await lockOrder(tx,orderId);
 const row=await tx.luxuryBlindBoxAllocation.findUnique({where:{id:allocationId}});
 if(!row||row.orderId!==orderId||row.appId!==luxuryAppId||row.ruleVersionId!==blindBoxR4RuleVersion||
    row.status!=='READY'||!row.sourceKey.startsWith('rotation:')||row.startsAt<at)return;
 const proof=rotationProof.parse(row.readinessSnapshot);
 const fresh=await publicCandidates(blindBoxDrawStore(tx),row,row.id,'FIRST',at);
 ensure(fresh.items.length,409,'BLIND_BOX_NO_STOCK','当前没有可用的轮换车辆，请重新安排');
 // An old matching authenticated acknowledgement stays effective, never create a backdated receipt.
 if(proof.notice?.candidateFingerprint===fresh.fingerprint&&proof.notice.revision===row.revision)return;
 return issue(tx,row,fresh,at);
}

export async function receiveRotationNotice(tx:Tx,row:LuxuryBlindBoxAllocation,fresh:Choices,at:Date){
 const bulletin=await issue(tx,row,fresh,at);
 const proof=rotationProof.parse(row.readinessSnapshot);
 ensure(!bulletin.receivedAt,409,'BLIND_BOX_NOTICE_ALREADY_RECEIVED','请刷新后查看当前通知');
 const result=deliveryProof(bulletin,at);
 await tx.luxuryBlindBoxRotationNotice.update({where:{id:bulletin.id,receivedAt:null,withdrawnAt:null},data:result});
 const receipt={receivedAt:at.toISOString(),noticeDueAt:bulletin.noticeDueAt.toISOString(),timely:result.timely};
 const notice={...receipt,revision:row.revision,candidateFingerprint:fresh.fingerprint,items:fresh.items,
  receiptId:bulletin.id,receiptHash:result.receiptHash};
 await tx.luxuryBlindBoxAllocation.update({where:{id:row.id,status:'READY',revision:row.revision},
  data:{readinessSnapshot:{...proof,notice}}});
 await audit(tx,row.customerId,'BLIND_BOX_ROTATION_RECEIVED','luxury-blind-box-notices',bulletin.id,
  {allocationId:row.id,orderId:row.orderId,revision:row.revision,receiptHash:result.receiptHash,timely:result.timely},'CUSTOMER');
 return receipt;
}
