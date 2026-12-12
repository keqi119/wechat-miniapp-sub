import type {Prisma} from '@prisma/client';
import {assertElectronicTaskSnapshot} from '../electronic-documents/repository';
import {ensure} from '../common/errors';
import {hasFailedTerminationQuery,terminationFailedAction} from '../electronic-documents/termination-failed-query';

export function terminationSigningSettled(task:any,rows:any[]){
 if(task.archivedAt||task.legalCompletedAt||task.finalFileId||task.stoppedEvidenceId||task.filedAt||task.filingStatus&&task.filingStatus!=='NOT_STARTED'||['SIGNED','ARCHIVED','ARCHIVING'].includes(task.status))return false;
 if(task.parties.some((p:any)=>p.verifiedAt||p.providerSignedAt||p.status==='SIGNED'||p.queryEvidenceHash))return false;
 const sent=task.parties.filter((p:any)=>p.attemptedAt);
 if(task.operations.some((o:any)=>o.kind==='SIGN'&&!sent.some((p:any)=>p.id===o.partyId)))return false;
 if(!sent.length)return task.parties.every((p:any)=>!p.status||p.status==='PENDING');
 return !!task.withdrawnAt&&task.status==='WITHDRAWN'&&sent.every((p:any)=>hasFailedTerminationQuery(task,p,rows));
}

export async function requireReplacementTerminationResolved(tx:Prisma.TransactionClient,termination:any){
 if(termination.kind!=='AGREED06')return;
 const scope={subjectType:'ORDER_TERMINATION',subjectId:termination.id,kind:'EARLY_TERMINATION',orderId:termination.orderId};
 const tasks=await tx.electronicSigningTask.findMany({where:{OR:[...(termination.contractId?[{contractId:termination.contractId}]:[]),{archiveVersion:{archive:scope}}]},include:{parties:true,contract:true,operations:{where:{kind:'SIGN'}},archiveVersion:{include:{archive:true}}}});
 for(const task of tasks){
  const archive=task.archiveVersion.archive,scopeSnapshot=task.archiveVersion.scopeSnapshot as Record<string,unknown>;
  assertElectronicTaskSnapshot(task);
  ensure(task.kind==='EARLY_TERMINATION'&&task.orderId===termination.orderId&&task.customerId===termination.customerId&&archive.subjectType===scope.subjectType&&archive.subjectId===scope.subjectId&&archive.orderId===scope.orderId&&archive.kind===scope.kind&&scopeSnapshot?.terminationId===termination.id&&scopeSnapshot.sourceHash===termination.sourceHash&&task.businessHash===termination.proposalHash&&task.contract&&task.contract.orderId===termination.orderId&&task.contract.customerId===termination.customerId&&task.contract.kind==='TERMINATION'&&task.contract.documentHash===termination.proposalHash,409,'SCENE_TERMINATION_SOURCE');
  const proofs=await tx.auditLog.findMany({where:{action:terminationFailedAction,actorId:'SYSTEM',actorType:'SYSTEM',resourceType:'electronic-documents',resourceId:task.id}});
  ensure(terminationSigningSettled(task,proofs),409,'SCENE_TERMINATION_SIGNATURE_PENDING','终止协议已有签署尝试，请核对原交易结果和法律生效状态');
 }
}
