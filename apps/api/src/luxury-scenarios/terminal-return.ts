import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {completeSceneSegmentReturn} from '../luxury-subscription/scene-return';
import {requireReceiptCorrectionsResolved} from './terminal-receipt-corrections';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {swapReceiptMeteringSource} from '../vehicle-changes/swap-receipt';
import {currentPhysicalReceipt} from '../offline-documents/vehicle-receipt';
import {sceneServiceEndAt,readSceneServiceSource as readServiceStage} from './service-source';
import {inspectUnstartedReturn,releaseUnstartedReturn} from './release-unstarted-return';
import {releaseSceneHold} from './capacity';
import {requireResolvedSceneSigning,verifiedSwapReceipt} from './exception-evidence';
import {requireScenarioLegSource} from './source';
import {requireScenarioAgreement} from './contracts';
import {currentFacts} from './exception-facts';

async function collectedScene(tx:any,order:any,b:any,ret:any){
 const src=await requireScenarioLegSource(tx,ret.id),{assignment:a,q}=src;
 const returned=src.s.serviceScope==='SEGMENT'&&b.closedAt?await tx.luxuryServiceSegment.findFirst({where:{id:b.termsSourceId,orderId:order.id,customerId:order.customerId,status:'RETURNED',returnHandoverId:ret.returnHandoverId}}):null;
 ensure(src.booking.id===b.id&&src.order.id===order.id&&(returned||!order.currentAssignmentId)&&a.changeId===src.outbound.changeId&&a.status==='CLOSED'&&(returned||a.vehicleId===order.vehicleId)&&ret.returnHandoverId===a.returnHandoverId&&!ret.deliveryHandoverId,409,'SCENE_TERMINAL_CUSTODY');
 await requireScenarioAgreement(tx,src);
 const event=await verifiedSwapReceipt(tx,ret.id);
 ensure(event&&event.quoteId===q.id&&event.assignmentId===a.id&&event.handoverId===a.returnHandoverId&&+event.receivedAt===+a.endAt&&event.readingKm===a.endReadingKm,409,'SCENE_TERMINAL_CUSTODY');
 const source=await swapReceiptMeteringSource(tx,{assignment:a,vehicleId:a.vehicleId,endHandoverId:a.returnHandoverId,endAt:a.endAt,endReadingKm:a.endReadingKm});
 const normalReceipt=returned?null:src.s.serviceScope==='SEGMENT'?await currentPhysicalReceipt(tx,order.id,b.termsSourceId):await tx.vehicleReceiptEvent.count({where:{orderId:order.id,isCurrent:true}});
 ensure(source?.receipt.eventId===event.id&&!normalReceipt,409,'SCENE_TERMINAL_CUSTODY');
 return {a,event,pin:{eventId:event.id,revision:event.revision,factHash:event.factHash,assignmentId:a.id,vehicleId:a.vehicleId,changeId:ret.id,quoteId:q.id,handoverId:event.handoverId,manifestHash:event.manifestHash,receivedAt:+event.receivedAt,readingKm:event.readingKm}};
}
export async function startedSceneReturn(tx:any,ctx:any){
 const ret=await tx.orderChange.findFirst({where:{scenarioId:ctx.booking.id,orderId:ctx.order.id,kind:'LUXURY_SCENE',leg:'RETURN',status:'SWAP_RETURNED'}});
 if(!ret)return null;
 return {ret,...await collectedScene(tx,ctx.order,ctx.booking,ret)};
}
async function dependencies(tx:any,ctx:any,started:NonNullable<Awaited<ReturnType<typeof startedSceneReturn>>>){
 const {ret,event}=started,b=ctx.booking;
 await requireReceiptCorrectionsResolved(tx,event);
 await requireResolvedSceneSigning(tx,b);
 ensure(!await tx.payment.count({where:{customerId:b.customerId,bill:{orderId:b.orderId},OR:[{status:{in:['CREATING','PENDING']}},{reconciliationRequired:true}]}}),409,'SCENE_EXPIRY_PAYMENT_PENDING');
 const holds=await tx.vehicleHold.findMany({where:{orderId:b.orderId,scenarioId:b.id,capacityRole:'RETURN',kind:'LUXURY_SCENE',status:'HELD'}});
 const hold=holds[0];ensure(holds.length===1&&hold.changeId===ret.id&&hold.quoteId===event.quoteId&&hold.vehicleId===ret.targetVehicleId,409,'SCENE_HOLD_CHANGED');
 const car=await tx.vehicle.findUnique({where:{id:hold.vehicleId}});
 ensure(car?.holdId===hold.id&&!car.reservedOrderId,409,'SCENE_HOLD_CHANGED');
 ensure(await tx.handover.count({where:{changeId:ret.id}})===1,409,'SCENE_EXPIRY_TASK_STARTED');
 const tasks=await tx.fieldHandoverTask.findMany({where:{orderId:b.orderId,changeId:ret.id,status:{not:'CANCELLED'}},include:{_count:{select:{files:true}}}});
 const unused=[];
 for(const t of tasks){
  ensure(t.quoteId===event.quoteId,409,'SCENE_EXPIRY_TASK_STARTED');
  if(t.id===event.fieldTaskId)ensure(t.type==='SWAP_RETURN'&&t.materialGeneration===event.materialGeneration&&t.vehicleId===event.vehicleId&&t.vehicleAssignmentId===event.assignmentId&&t.currentHandoverId===event.handoverId&&['ASSIGNED','COMPLETED'].includes(t.status),409,'SCENE_TERMINAL_CUSTODY');
  else {ensure(t.type==='SWAP_DELIVERY'&&t.status==='ASSIGNED'&&!t.currentHandoverId&&!t._count.files&&!Object.keys(t.draft??{}).length,409,'SCENE_EXPIRY_TASK_STARTED');unused.push(t);}
 }
 const collectionTask=tasks.find((t:any)=>t.id===event.fieldTaskId);
 ensure(!event.fieldTaskId||collectionTask,409,'SCENE_TERMINAL_CUSTODY');
 return {hold,unused,collectionTask};
}
export async function inspectTerminalReturn(tx:any,ctx:any,origin:any,disposition:string){
 const started=await startedSceneReturn(tx,ctx);
 if(started){await dependencies(tx,ctx,started);return;}
 await inspectUnstartedReturn(tx,ctx,origin,disposition);
}
export async function releaseTerminalReturn(tx:any,ctx:any,actorId:string,origin:any,disposition:string){
 const started=await startedSceneReturn(tx,ctx);
 if(!started)return releaseUnstartedReturn(tx,ctx,actorId,origin,disposition);
 const {a,ret,event,pin}=started,{hold,unused,collectionTask}=await dependencies(tx,ctx,started);
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${hold.vehicleId} FOR UPDATE`;
 for(const t of unused){
  ensure((await tx.fieldHandoverTask.updateMany({where:{id:t.id,version:t.version,status:'ASSIGNED'},data:{status:'CANCELLED',updatedBy:actorId,version:{increment:1}}})).count===1,409,'SCENE_EXPIRY_TASK_CHANGED');
 }
 await releaseSceneHold(tx,hold);
 const h=await tx.handover.findUniqueOrThrow({where:{id:event.handoverId}});
 const segmented=isSegmentedMainCar(ctx.order);
 if(segmented){
  const reason=+event.receivedAt>=+ctx.booking.serviceEndAt?'NORMAL_SEGMENT_END':origin.termination?'LEGAL_TERMINATION':'PROVIDER_FAULT';
  await completeSceneSegmentReturn(tx,ctx.order,ctx.booking,h,pin,actorId,reason);
 }else{const {recordUsageReturn}=await import('../usage/returns');await recordUsageReturn(tx,ctx.order,{...h,actualAt:event.receivedAt,readingKm:event.readingKm},pin);}
 if(collectionTask?.status==='ASSIGNED')ensure((await tx.fieldHandoverTask.updateMany({where:{id:collectionTask.id,version:collectionTask.version,status:'ASSIGNED',currentHandoverId:h.id},data:{status:'COMPLETED',updatedBy:actorId,version:{increment:1}}})).count===1,409,'SCENE_EXPIRY_TASK_CHANGED');
 await tx.orderChange.update({where:{id:ret.id},data:{status:'CANCELLED',revision:{increment:1}}});
 if(!segmented)await tx.order.update({where:{id:a.orderId},data:{status:'SETTLING',confirmedMileageKm:event.readingKm,revision:{increment:1}}});
 await tx.luxuryScenarioBooking.update({where:{id:ctx.booking.id},data:{closedAt:new Date(),revision:{increment:1}}});
 const {EntitlementService}=await import('../entitlements/service');
 if(!segmented)await new EntitlementService().expire(tx,a.orderId);
 return {returnChangeId:ret.id,releasedHoldIds:[hold.id],cancelledTaskIds:unused.map(t=>t.id),terminalReceipt:pin};
}
export async function terminalSceneCustody(tx:any,order:any,reason?:'PROVIDER_REPLACEMENT',bookingId?:string){
 const ret=await tx.orderChange.findFirst({where:{orderId:order.id,customerId:order.customerId,kind:'LUXURY_SCENE',leg:'RETURN',status:'CANCELLED',returnHandoverId:{not:null},...(reason?{scenario:{reason}}:{}),...(bookingId?{scenarioId:bookingId}:{})},orderBy:{createdAt:'desc'}});
 if(!ret)return null;
 const b=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id:ret.scenarioId}});
 if(isSegmentedMainCar(order)&&!bookingId){const latest=await tx.luxuryServiceSegment.findFirst({where:{orderId:order.id,status:{in:['ACTIVE','CONFIRMED','RETURNED']}},orderBy:{sequence:'desc'}});if(latest?.id!==b.termsSourceId)return null;}
 const {pin,event}=await collectedScene(tx,order,b,ret);
 const custody={kind:'SCENE_RETURN',id:event.id,hash:event.factHash,revision:event.revision,receivedAt:event.receivedAt,readingKm:event.readingKm,handoverId:event.handoverId,assignmentId:event.assignmentId};
 if(b.reason==='PROVIDER_REPLACEMENT'){
  const proof=await(await import('./replacement-expiry')).readReplacementExpiry(tx,order,b,ret,pin);
  return {...custody,naturalExpiryAt:b.serviceEndAt,terminalBasis:'SCENE_REPLACEMENT_NATURAL_EXPIRY',terminalFactHash:proof.sourceHash};
 }
 const c=await tx.luxuryFulfillmentCase.findUnique({where:{bookingId:b.id},include:{facts:{orderBy:{revision:'asc'}}}});
 ensure(b.closedAt&&c?.orderId===order.id&&c.customerId===order.customerId&&c.revision===c.facts.length,409,'SCENE_TERMINAL_CUSTODY');
 const fact=currentFacts(c.id,c.facts).find(f=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind));
 ensure(fact&&canonicalHash(fact.sourceJson.terminalReceipt)===canonicalHash(pin)&&fact.sourceJson.returnChangeId===ret.id,409,'SCENE_TERMINAL_CUSTODY');
 let naturalExpiryAt=null;
 if(fact.kind==='NATURAL_EXPIRY'){
  const {stage,snapshot}=await readServiceStage(tx,order,b.termsSourceId);
  ensure(stage.id===fact.sourceJson.stageId&&stage.snapshotHash===fact.sourceJson.stageHash&&sceneServiceEndAt(snapshot)===+b.serviceEndAt&&fact.sourceJson.effectiveAt===+b.serviceEndAt&&Date.now()>=+b.serviceEndAt,409,'SCENE_EXPIRY_SOURCE');
  const before=currentFacts(c.id,c.facts.slice(0,fact.revision-1));
  ensure(before.some(f=>f.id===fact.sourceJson.responsibility?.id&&f.sourceHash===fact.sourceJson.responsibility.hash&&f.kind==='RESPONSIBILITY'&&f.sourceJson.kind==='PLATFORM_RESTORE_DELAY'&&f.sourceJson.startAt<+b.serviceEndAt&&(f.sourceJson.endAt??Infinity)>=+b.serviceEndAt),409,'SCENE_EXPIRY_RESPONSIBILITY');
  naturalExpiryAt=b.serviceEndAt;
 }else{
  const basis=await(await import('./termination-exit')).verifiedScenarioTermination(tx,b);
  ensure(basis?.factHash===fact.sourceHash,409,'SCENE_TERMINATION_SOURCE');
 }
 return {...custody,naturalExpiryAt,terminalFactHash:fact.sourceHash};
}
