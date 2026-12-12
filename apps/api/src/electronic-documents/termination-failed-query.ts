import {canonicalHash} from '../customers/types';
import {audit} from '../common/data';
import {ensure} from '../common/errors';

export const terminationFailedAction='EARLY_TERMINATION_SIGNER_FAILED';
const digest=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function failedQuerySource(task:any,party:any,result:any){
 if(task.kind!=='EARLY_TERMINATION'||!task.withdrawnAt||task.status!=='WITHDRAWN'||!task.contractId||!party.attemptedAt||result.status!=='FAILED'||!['3001','3002','3003'].includes(result.verifiedFailureCode)||!digest(result.evidenceHash)||!digest(result.rawResponseHash))return null;
 return {version:1,taskId:task.id,archiveVersionId:task.archiveVersionId,contractId:task.contractId,orderId:task.orderId,customerId:task.customerId,businessHash:task.businessHash,sourceSha256:task.sourceSha256,providerContractId:task.providerContractId,partyId:party.id,role:party.role,subjectId:party.subjectId,providerCustomerId:party.providerCustomerId,transactionId:party.transactionId,attemptedAt:party.attemptedAt.toISOString(),withdrawnAt:task.withdrawnAt.toISOString(),failureCode:result.verifiedFailureCode,rawResponseHash:result.rawResponseHash,queryEvidenceHash:result.evidenceHash};
}
/** Called under the original task and order locks, after its bound provider query. */
export async function recordFailedTerminationQuery(tx:any,task:any,party:any,result:any){
 const source=failedQuerySource(task,party,result);if(!source)return;
 const old=await tx.auditLog.findFirst({where:{action:terminationFailedAction,resourceType:'electronic-documents',resourceId:task.id,data:{path:['source','partyId'],equals:party.id}}});
 if(old){
  ensure(old.actorType==='SYSTEM'&&old.actorId==='SYSTEM'&&old.data?.sourceHash===canonicalHash(old.data?.source),409,'ELECTRONIC_QUERY_SOURCE_CHANGED');
  return;
 }
 await audit(tx,'SYSTEM',terminationFailedAction,'electronic-documents',task.id,{source,sourceHash:canonicalHash(source)},'SYSTEM');
}
export function hasFailedTerminationQuery(task:any,party:any,rows:any[]){
 return rows.some(row=>{
  const data=row.data,source=data?.source;
  if(row.actorType!=='SYSTEM'||row.actorId!=='SYSTEM'||row.resourceId!==task.id||row.resourceType!=='electronic-documents'||row.action!==terminationFailedAction||source?.partyId!==party.id||canonicalHash(source)!==data.sourceHash)return false;
  const expected=failedQuerySource(task,party,{status:'FAILED',verifiedFailureCode:source.failureCode,evidenceHash:source.queryEvidenceHash,rawResponseHash:source.rawResponseHash});
  return !!expected&&canonicalHash(expected)===data.sourceHash;
 });
}
