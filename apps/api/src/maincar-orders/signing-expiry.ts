import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {unsignedCancellationStatus,withdrawUnsignedSubscription} from '../orders/unsigned-cancellation';

// The caller already owns the checkout row lock. An uploaded, partially signed,
// paid or ambiguously dispatched contract cannot be treated as unformed.
export async function withdrawDirect(tx:any,row:any,now:Date,actorId?:string){
 const id=row.id;
 ensure(row.orderId===id&&row.phase==='APPROVED',409,'ORDER_STATE','当前订单不能撤回');
 await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${id} FOR UPDATE`;
 const order=await tx.order.findUniqueOrThrow({where:{id}});
 if(!actorId&&(order.status!=='AWAITING_SIGNATURE'||row.expiresAt>now))return row;
 ensure(order.status==='AWAITING_SIGNATURE'&&order.customerId===row.customerId&&order.vehicleId===row.vehicleId&&order.applicationId===row.applicationId,
  409,'ORDER_STATE','已有签约、付款或履约事实，不能直接取消');
 const actor=actorId??'maincar-reservations';
 const job=await tx.mainCarOrderJob.findUnique({where:{checkoutId_action:{checkoutId:id,action:'START_SIGNATURE'}}});
 const busy=job?.phase==='RUNNING'&&job.runAfter>now;
 await tx.$queryRaw`SELECT id FROM "ElectronicSigningTask" WHERE "orderId"=${id} ORDER BY id FOR UPDATE`;
 const check=await unsignedCancellationStatus(tx,order,true);
 if(busy||!check.eligible){
  ensure(!actorId,409,'CANCELLATION_REVIEW_REQUIRED','签署已开始或有待核实的业务事实，请从本单办理签约撤回');
  if(busy)return row;
  const reason='签约预留已到期，签署或资金状态待核对，保留车辆占用';
  if(job&&job.phase!=='DONE')await tx.mainCarOrderJob.updateMany({where:{id:job.id},data:{phase:'BLOCKED',leaseKey:null,lastError:'MAINCAR_SIGNING_EXPIRED'}});
  if(row.reason===reason)return row;
  await audit(tx,actor,'SIGNING_EXPIRE_REVIEW','maincar-orders',id,{codes:check.blockers.map((b:any)=>b.code)},'SYSTEM');
  return tx.mainCarCheckout.update({where:{id},data:{reason,revision:{increment:1}}});
 }
 const reason=actorId?'客户取消未签约订单':'未签署的订单预留已到期';
 await withdrawUnsignedSubscription(tx,order,reason,actor,true);
 // The common cancellation path unpublishes an ordinary vehicle. Restore only
 // the original shared status, never a disabled or explicitly excluded source.
 await tx.vehicle.updateMany({where:{id:row.vehicleId,status:'UNPUBLISHED',reservedOrderId:null,holdId:null,
   virtualAcceptanceScopeId:null,catalogPublished:true,luxurySupply:{isNot:{excluded:true}}},
  data:{status:'PUBLISHED',revision:{increment:1}}});
 await tx.mainCarOrderJob.updateMany({where:{checkoutId:id,phase:{not:'DONE'}},data:{phase:'DONE',leaseKey:null,lastError:null}});
 const phase=actorId?'CANCELLED':'EXPIRED';
 await audit(tx,actor,phase,'maincar-orders',id,{reason},actorId?'CUSTOMER':'SYSTEM');
 return tx.mainCarCheckout.update({where:{id,revision:row.revision},data:{phase,reason,revision:{increment:1}}});
}
