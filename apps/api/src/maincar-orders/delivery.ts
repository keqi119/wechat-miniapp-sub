import {MainCarJobBatch} from './job-batch';
import {refreshPaidCustomer,type Accounts} from './identity';
import {HttpException} from '@nestjs/common';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {loadFieldFacts,taskSource,unoccupiedTaskBatch} from '../field-handover/task-context';
import {deriveFieldHandoverBatch} from '../field-handover/batches';
import {lockOrder} from '../offline-documents/readiness';

const system='maincar-orders',action='ARRANGE_DELIVERY';
const pending={in:['PENDING','RETRY']};
export async function requestAssignment(tx:any,order:any,ready:boolean){
 if(order.businessKind!=='LUXURY_MAINCAR'||order.serviceAnchor)return;
 const id=order.id;
 const row=await tx.mainCarCheckout.findFirst({where:{id,orderId:id,customerId:order.customerId,phase:'APPROVED'}});
 if(!row||order.status!=='AWAITING_PAYMENT')return;
 const now=new Date();
 const job=await tx.mainCarOrderJob.upsert({where:{checkoutId_action:{checkoutId:id,action}},update:{},
  create:{checkoutId:id,action,phase:'PENDING',runAfter:now}});
 if(job.phase==='DONE')return;
 let done=false,issue:string|null='DELIVERY_CONDITIONS_PENDING';
 if(ready){
  try{
   const facts=await loadFieldFacts(tx,id);
   const batch=deriveFieldHandoverBatch({type:'DELIVERY',orderId:id},facts);
   ensure(batch.batchKey.startsWith('DELIVERY:SEGMENT:')&&batch.vehicleId===order.vehicleId&&order.vehicleId===row.vehicleId,
     409,'MAINCAR_DELIVERY_SOURCE','待交车辆与已签方案不一致');
   unoccupiedTaskBatch(batch,facts);
   const task=await tx.fieldHandoverTask.create({data:{orderId:id,type:'DELIVERY',status:'AWAITING_ASSIGNMENT',
     batchKey:batch.batchKey,luxurySegmentId:batch.batchKey.slice('DELIVERY:SEGMENT:'.length),
     vehicleId:batch.vehicleId,createdBy:system,updatedBy:system,createdAt:now}});
   await audit(tx,system,'AWAIT_ASSIGNMENT','handover-tasks',task.id,{orderId:id,batchKey:batch.batchKey},'SYSTEM');
   issue=null;done=true;
  }catch(e){
   if(!(e instanceof HttpException))throw e;
   issue=(e.getResponse() as any)?.error?.code||'FIELD_TASK_SOURCE';
  }
 }
 await tx.mainCarOrderJob.update({where:{id:job.id},data:{phase:done?'DONE':'RETRY',lastError:issue,attempts:{increment:1},
  runAfter:new Date(+now+Math.min(900,15*2**Math.min(job.attempts,6))*1000)}});
 return done;
}
export async function retryAssignments(db:any,only?:string,accounts?:Accounts,batch=new MainCarJobBatch()){
 await batch.run<{id:string;checkoutId:string}>('assignment',10,page=>db.mainCarOrderJob.findMany({
  where:{...(only?{checkoutId:only}:{}),action,phase:pending,runAfter:{lte:new Date()}},
  orderBy:[{runAfter:'asc'},{id:'asc'}],...page
 }),async job=>{
  const {advanceToHandover}=await import('../orders/readiness');
  if(accounts){
   // A provider outage must not roll back receipts or prevent unrelated
   // orders from progressing. The transaction below reschedules on failure.
   try{await refreshPaidCustomer(db,accounts,job);}
   catch{ /* Re-evaluate the stored evidence and all delivery gates. */ }
  }
  await db.serial(async(tx:any)=>{
   await lockOrder(tx,job.checkoutId);
   const current=await tx.mainCarOrderJob.findFirst({where:{id:job.id,phase:pending,runAfter:{lte:new Date()}}});
   if(!current)return;
   const order=await tx.order.findUniqueOrThrow({where:{id:job.checkoutId}});
   if(order.status==='AWAITING_PAYMENT'&&!order.serviceAnchor)return advanceToHandover(tx,order.id);
   await tx.mainCarOrderJob.update({where:{id:job.id},data:{phase:'DONE',lastError:null}});
  });
 });
}
export async function requireCurrentAssignment(tx:any,task:any){
 const facts=await loadFieldFacts(tx,task.orderId),source=taskSource(task,facts);
 const {deliveryReady}=await import('../orders/readiness');
 ensure(!source.contextChanged&&source.batch?.vehicleId===task.vehicleId&&(facts.order as any).status==='AWAITING_HANDOVER'
  &&await deliveryReady(tx,task.orderId,undefined,'STAFF'),409,'MAINCAR_DELIVERY_CHANGED','交付资料、车辆或款项状态已变化，请重新核对');
}
export async function directFieldEvidence(tx:any,order:any,taskId:string|undefined,actualAt:Date){
 if(order.businessKind!=='LUXURY_MAINCAR'||order.serviceAnchor||!await tx.mainCarCheckout.count({where:{id:order.id,orderId:order.id}}))return;
 const task=taskId&&await tx.fieldHandoverTask.findFirst({where:{id:taskId,orderId:order.id,type:'DELIVERY',status:'ASSIGNED',vehicleId:order.vehicleId}});
 ensure(task?.assigneeId,409,'MAINCAR_FIELD_REQUIRED','请由本单指派的现场人员在交接任务内提交交接单');
 const segment=await tx.luxuryServiceSegment.findFirst({where:{id:task.luxurySegmentId,orderId:order.id,status:'CONFIRMED',vehicleId:order.vehicleId}});
 const {shanghaiDay}=await import('../usage/rules');
 ensure(segment&&actualAt>=task.createdAt&&actualAt<=new Date()&&shanghaiDay(actualAt)===segment.startDate.toISOString().slice(0,10),409,
  'MAINCAR_DELIVERY_TIME','请按约定交付日和实际交车时间填报，交车不得早于款项核清');
 return true;
}
