import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {releaseSceneHold} from './capacity';
import {requireResolvedSceneSigning} from './exception-evidence';

/** The caller has verified the legal end basis and holds the order, booking and case locks. */
export async function inspectUnstartedReturn(tx:any,ctx:any,origin:any,disposition:string){
 const {order,booking:b}=ctx,{out,quote,s}=origin,scope={orderId:order.id,customerId:b.customerId};
 const ret=await tx.orderChange.findFirst({where:{...scope,scenarioId:b.id,leg:'RETURN',kind:'LUXURY_SCENE'}});
 ensure(!ret||!ret.returnHandoverId&&!ret.deliveryHandoverId&&!['APPLIED','SWAP_RETURNED'].includes(ret.status),409,'SCENE_EXPIRY_PHYSICAL_CONFLICT');
 await requireResolvedSceneSigning(tx,b);
 ensure(!await tx.payment.count({where:{customerId:b.customerId,bill:{orderId:b.orderId},OR:[{status:{in:['PENDING','CREATING']}},{reconciliationRequired:true}]}}),409,'SCENE_EXPIRY_PAYMENT_PENDING','订单支付状态尚未核清');
 const holds=await tx.vehicleHold.findMany({where:{orderId:order.id,scenarioId:b.id,kind:'LUXURY_SCENE',capacityRole:'RETURN',status:'HELD'},orderBy:{vehicleId:'asc'}});
 const returnQuote=ret?.activeQuoteId&&await tx.delayQuote.findFirst({where:{id:ret.activeQuoteId,changeId:ret.id}});
 ensure(!returnQuote||canonicalHash(returnQuote.snapshot)===returnQuote.commercialHash,409,'SCENE_EXPIRY_SOURCE');
 const candidate=s.candidates.find((v:any)=>v.role==='RETURN');
 ensure(disposition==='RESTORE_MAINCAR'?holds.length===1:!holds.length,409,'SCENE_HOLD_CHANGED');
 for(const h of holds){
  ensure(h.scenarioId===b.id&&h.orderId===order.id&&(h.changeId===out.id&&h.quoteId===quote.id&&candidate?.vehicleId===h.vehicleId||ret&&h.changeId===ret.id&&h.quoteId===returnQuote?.id&&ret.targetVehicleId===h.vehicleId),409,'SCENE_HOLD_CHANGED');
  const car=await tx.vehicle.findUnique({where:{id:h.vehicleId}});ensure(car?.holdId===h.id&&!car.reservedOrderId,409,'SCENE_HOLD_CHANGED');
 }
 if(ret)ensure(!await tx.handover.count({where:{orderId:order.id,changeId:ret.id}}),409,'SCENE_EXPIRY_TASK_STARTED');
 const tasks=ret?await tx.fieldHandoverTask.findMany({where:{orderId:order.id,changeId:ret.id,status:{not:'CANCELLED'}},include:{_count:{select:{files:true}}}}):[];
 for(const t of tasks){
  ensure(t.status==='ASSIGNED'&&t.quoteId===returnQuote?.id&&!t.currentHandoverId&&!t._count.files&&!Object.keys(t.draft??{}).length,409,'SCENE_EXPIRY_TASK_STARTED','请先核对已开始的交接');
 }
 return {ret,holds,tasks};
}
export async function releaseUnstartedReturn(tx:any,ctx:any,actorId:string,origin:any,disposition:string){
 const {order,booking:b}=ctx;
 const {ret,holds,tasks}=await inspectUnstartedReturn(tx,ctx,origin,disposition);
 for(const h of holds)await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${h.vehicleId} FOR UPDATE`;
 for(const t of tasks){
  const done=await tx.fieldHandoverTask.updateMany({where:{id:t.id,orderId:order.id,changeId:ret.id,quoteId:t.quoteId,version:t.version,status:'ASSIGNED'},data:{status:'CANCELLED',updatedBy:actorId,version:{increment:1}}});
  ensure(done.count===1,409,'SCENE_EXPIRY_TASK_CHANGED');
 }
 for(const h of holds)await releaseSceneHold(tx,h);
 if(ret)await tx.orderChange.update({where:{id:ret.id},data:{status:'CANCELLED',revision:{increment:1}}});
 await tx.luxuryScenarioBooking.update({where:{id:b.id},data:{revision:{increment:1}}});
 await tx.order.update({where:{id:order.id},data:{revision:{increment:1}}});
 return {returnChangeId:ret?.id??null,releasedHoldIds:holds.map((h:any)=>h.id),cancelledTaskIds:tasks.map((t:any)=>t.id)};
}
