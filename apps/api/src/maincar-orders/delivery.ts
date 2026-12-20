import {shanghaiDay} from '../usage/rules';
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
 if(order.businessKind!=='LUXURY_MAINCAR'||order.status!=='AWAITING_PAYMENT')return;
 const id=order.id,resumed=!!order.serviceAnchor;
 const row=await tx.mainCarCheckout.findFirst({where:{id,orderId:id,customerId:order.customerId,phase:'APPROVED'}});
 if(!row)return;
 // This job retries readiness for the current order. Each delivery has a
 // distinct, immutable task keyed by the confirmed segment, even on the same VIN.
 const initialComplete=!!(row.handoverAt&&row.activatedAt);
 if(resumed!==initialComplete||!!row.handoverAt!==!!row.activatedAt)return false;
 const now=new Date();
 const job=await tx.mainCarOrderJob.upsert({where:{checkoutId_action:{checkoutId:id,action}},update:{},
  create:{checkoutId:id,action,phase:'PENDING',runAfter:now}});
 if(job.phase==='DONE'&&!resumed)return;
 const attempts=job.phase==='DONE'?0:job.attempts;
 let done=false,issue:string|null='DELIVERY_CONDITIONS_PENDING';
 if(ready){
  try{
   const facts=await loadFieldFacts(tx,id);
   const batch=deriveFieldHandoverBatch({type:'DELIVERY',orderId:id},facts);
   ensure(batch.batchKey.startsWith('DELIVERY:SEGMENT:')&&batch.vehicleId===order.vehicleId&&(resumed||order.vehicleId===row.vehicleId),
     409,'MAINCAR_DELIVERY_SOURCE','待交车辆与已签方案不一致');
   if(resumed){
    const selected=await currentDeliverySegment(tx,order,{luxurySegmentId:batch.batchKey.slice('DELIVERY:SEGMENT:'.length)});
    ensure(selected&&!facts.tasks.some(t=>t.type==='DELIVERY'&&!['COMPLETED','CANCELLED'].includes(t.status)),
      409,'MAINCAR_DELIVERY_SOURCE','恢复预约或本次交接任务已变更，请核对');
   }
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
 await tx.mainCarOrderJob.update({where:{id:job.id},data:{phase:done?'DONE':'RETRY',lastError:issue,attempts:attempts+1,
  runAfter:new Date(+now+Math.min(900,15*2**Math.min(attempts,6))*1000)}});
 return done;
}
// Called under the same order lock as the approved reservation cancellation.
// An assigned team may already have evidence. Only untouched, undispatched
// automatic tasks can be retired by the reservation workflow.
export async function cancelPendingResumption(tx:any,order:any,segment:any,actorId:string){
 if(!order.serviceAnchor||order.businessKind!=='LUXURY_MAINCAR'||!segment.vehicleId)return;
 const key={orderId:order.id,batchKey:'DELIVERY:SEGMENT:'+segment.id};
 const task=await tx.fieldHandoverTask.findUnique({where:{orderId_batchKey:key}});
 if(!task||task.status==='CANCELLED'||task.createdBy!==system)return;
 const cancelled=await tx.fieldHandoverTask.updateMany({where:{
  ...key,id:task.id,version:task.version,type:'DELIVERY',luxurySegmentId:segment.id,
  vehicleId:segment.vehicleId,status:'AWAITING_ASSIGNMENT',assigneeId:null,currentHandoverId:null,
  files:{none:{}},handovers:{none:{}}
 },data:{status:'CANCELLED',updatedBy:system,version:{increment:1}}});
 ensure(cancelled.count===1,409,'MAINCAR_RESUME_TASK_ACTIVE','该次恢复已有交接人员或材料，请先核对并处理本次现场任务');
 await audit(tx,system,'CANCEL_RESUME_ASSIGNMENT','handover-tasks',task.id,{orderId:order.id,segmentId:segment.id,actorId},'SYSTEM');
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
   if(order.status==='AWAITING_PAYMENT')return advanceToHandover(tx,order.id);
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
// Match the current delivery segment, including a later resumption on a different car.
export function deliveryTaskMatches(order:any,task:any){
 return order.status==='AWAITING_HANDOVER'&&order.contractMode==='ELECTRONIC'&&!order.currentAssignmentId&&
  task?.orderId===order.id&&task.type==='DELIVERY'&&task.vehicleId===order.vehicleId&&!!task.luxurySegmentId&&
  task.batchKey==='DELIVERY:SEGMENT:'+task.luxurySegmentId&&!task.changeId;
}
export function currentDeliveryMatches(order:any,task:any,item:any){
 return deliveryTaskMatches(order,task)&&task.status==='ASSIGNED'&&!!task.assigneeId&&!!item?.id&&
  task.currentHandoverId===item.id&&item.fieldTaskId===task.id&&item.luxurySegmentId===task.luxurySegmentId&&
  item.orderId===order.id&&item.customerId===order.customerId&&item.vehicleId===order.vehicleId&&
  item.type==='DELIVERY'&&!item.changeId&&item.executionMode===order.contractMode&&item.confirmationMode==='ONLINE_RECORD';
}
export async function currentDeliverySegment(tx:any,order:any,task:any){
 const rows=await tx.luxuryServiceSegment.findMany({where:{orderId:order.id,customerId:order.customerId,status:{in:['CONFIRMED','ACTIVE']}},
  select:{id:true,vehicleId:true,status:true,startDate:true,deliveryHandoverId:true},take:2});
 const segment=rows[0];
 return rows.length===1&&segment.id===task.luxurySegmentId&&segment.vehicleId===order.vehicleId&&
  segment.status==='CONFIRMED'&&!segment.deliveryHandoverId?segment:null;
}
export function realDeliveryTime(segment:any,task:any,actualAt:Date,now:Date){
 return segment&&actualAt instanceof Date&&actualAt>=task.createdAt&&actualAt<=now&&
  shanghaiDay(actualAt)===segment.startDate.toISOString().slice(0,10);
}
// Direct deliveries always use the selected task. Only the first one writes the checkout anchor.
export async function directFieldEvidence(tx:any,order:any,taskId:string|undefined,actualAt:Date,current?:any){
 if(order.businessKind!=='LUXURY_MAINCAR')return;
 const checkout=await tx.mainCarCheckout.findFirst({where:{id:order.id,orderId:order.id},
  select:{vehicleId:true,customerId:true,phase:true,activatedAt:true,handoverAt:true}});
 if(!checkout)return;
 const resumed=!!order.serviceAnchor;
 ensure(resumed===!!checkout.activatedAt&&resumed===!!checkout.handoverAt,409,'MAINCAR_HANDOVER_CHANGED','首次交付记录不一致，请核对本单交付状态');
 const tasks=await tx.fieldHandoverTask.findMany({where:{orderId:order.id,type:'DELIVERY',status:{notIn:['COMPLETED','CANCELLED']}},take:2});
 const task=tasks[0];
 ensure(taskId&&task?.id===taskId&&task.status==='ASSIGNED'&&task.assigneeId,409,'MAINCAR_FIELD_REQUIRED','请由本单指派的现场人员在交接任务内提交交接单');
 ensure(tasks.length===1&&checkout.phase==='APPROVED'&&(resumed||checkout.vehicleId===order.vehicleId)&&checkout.customerId===order.customerId&&
  deliveryTaskMatches(order,task)&&
  (current?currentDeliveryMatches(order,task,current):!task.currentHandoverId),
  409,'MAINCAR_HANDOVER_CHANGED','交接单与当前现场任务或待交车辆不一致，请重新核对');
 if(current)ensure(!await tx.handover.count({where:{orderId:order.id,type:'DELIVERY',luxurySegmentId:task.luxurySegmentId,
  id:{not:current.id},status:{not:'SUPERSEDED'}}}),409,'MAINCAR_HANDOVER_CHANGED','同一交付任务存在其他有效交接单，请重新核对');
 const segment=await currentDeliverySegment(tx,order,task);
 const now=new Date();
 ensure(realDeliveryTime(segment,task,actualAt,now),409,'MAINCAR_DELIVERY_TIME','请按约定交付日和实际交车时间填报，交车不得早于款项核清');
 if(current?.status==='CUSTOMER_CONFIRMED')ensure(current.confirmedAt&&current.confirmedAt>=actualAt&&current.confirmedAt<=now,
  409,'MAINCAR_CONFIRMATION_TIME','客户确认时间与实际交付时间不一致，请核对本版确认记录');
 return resumed?'RESUME':'FIRST';
}
