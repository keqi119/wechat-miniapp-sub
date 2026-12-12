import {ensure} from '../common/errors';
import {readTermination} from '../orders/termination';
import {assertElectronicTaskSnapshot} from '../electronic-documents/repository';
import {isSegmentedOrder} from './rules';

/** Same withdrawal boundary as TerminationService.propose, retaining actual signing facts. */
export function terminationAllowsNewSegment(record:any,facts:any[],tasks:any[]){
 if(facts.some(f=>f.kind==='EFFECTIVE'))return false;
 if(!tasks.length)return record.state==='REJECTED';
 return tasks.every(task=>{
  if(task.legalCompletedAt||task.archivedAt||['SIGNED','ARCHIVING','ARCHIVED'].includes(task.status)||!Array.isArray(task.parties)||!task.parties.length||task.parties.every((p:any)=>p.status==='SIGNED'))return false;
  // Retired/expired/local withdrawn labels alone cannot settle an attempted provider operation.
  return !!task.withdrawnAt&&(!task.parties.some((p:any)=>p.attemptedAt)||task.stopStatus==='PROVIDER_CLOSED');
 });
}

/** Caller holds the Order lock used by the termination commands. No writes or implicit withdrawal. */
export async function assertSubscriptionContinuationAllowed(tx:any,order:any){
 ensure(isSegmentedOrder(order),409,'SEGMENTED_CONTRACT_REQUIRED');
 const rows=await tx.orderTermination.findMany({where:{orderId:order.id},orderBy:{version:'asc'}});
 for(const row of rows){
  const {record,facts}=await readTermination(tx,row.id);
  ensure(record.orderId===order.id&&record.customerId===order.customerId,409,'TERMINATION_SOURCE_CHANGED');
  const tasks=await tx.electronicSigningTask.findMany({where:{OR:[...(record.contractId?[{contractId:record.contractId}]:[]),{archiveVersion:{archive:{subjectType:'ORDER_TERMINATION',subjectId:record.id,orderId:order.id,kind:'EARLY_TERMINATION'}}}]},include:{parties:true,archiveVersion:{include:{archive:true}}}});
  for(const task of tasks){
   assertElectronicTaskSnapshot(task);
   const archive=task.archiveVersion?.archive,scope=task.archiveVersion?.scopeSnapshot;
   ensure(task.kind==='EARLY_TERMINATION'&&task.orderId===order.id&&task.customerId===order.customerId&&task.businessHash===record.proposalHash&&archive?.subjectType==='ORDER_TERMINATION'&&archive.subjectId===record.id&&archive.orderId===order.id&&archive.kind==='EARLY_TERMINATION'&&scope?.terminationId===record.id&&scope.sourceHash===record.sourceHash,409,'TERMINATION_SOURCE_CHANGED');
  }
  ensure(terminationAllowsNewSegment(record,facts,tasks),409,facts.some((f:any)=>f.kind==='EFFECTIVE')?'SUBSCRIPTION_TERMINATED':'SUBSCRIPTION_TERMINATION_PENDING','年度合同解除已生效或正在办理，须核清原解除及渠道结果后才能新增用车');
 }
}
