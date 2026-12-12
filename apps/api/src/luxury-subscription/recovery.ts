import {requireCurrentStaff} from '../auth/staff-session';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {archiveCommand} from '../offline-documents/command';
import {currentPhysicalReceipt,requireReceiptMatchesHandover} from '../offline-documents/vehicle-receipt';
import {requireOnlineEvidence,requireOnlineConfirmation} from '../operations/online-handover';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {claimScope,claimCommand,customerChargeSources} from './customer-claims';
import {readBreachTermination} from './breach-source';

async function recoveryStaff(tx:any,actor:any){ensure(['ADMIN','OPERATIONS'].includes(actor?.role),403,'FORBIDDEN');return requireCurrentStaff(tx,actor,'handovers',true);}
async function recoverySource(tx:any,orderId:string,handoverId:string,terminationId:string){
 const {order,subscription}=await claimScope(tx,orderId),h=await tx.handover.findUnique({where:{id:handoverId}});
 ensure(h?.orderId===orderId&&h.customerId===order.customerId&&h.type==='RETURN'&&!h.changeId&&h.luxurySegmentId&&h.executionMode==='ELECTRONIC'&&h.confirmationMode==='ONLINE_RECORD'&&['PUBLISHED','OBJECTION_SUBMITTED','CUSTOMER_CONFIRMED','COMPLETED'].includes(h.status),409,'RECOVERY_HANDOVER_REQUIRED','须先发布本段实际收回查验记录');
 const segment=await tx.luxuryServiceSegment.findUnique({where:{id:h.luxurySegmentId}}),a=await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId??''}}),receipt=await currentPhysicalReceipt(tx,orderId,h.luxurySegmentId),latest=await tx.vehicleReceiptEvent.findFirst({where:{handoverId:h.id},orderBy:{revision:'desc'}});
 ensure(segment?.orderId===orderId&&segment.customerId===order.customerId&&['ACTIVE','RETURNED'].includes(segment.status)&&a?.orderId===orderId&&a.customerId===order.customerId&&a.vehicleId===h.vehicleId&&receipt?.id===latest?.id&&receipt?.handoverId===h.id&&receipt.assignmentId===a.id&&receipt.sourceSnapshot?.handoverRevision===h.revision&&receipt.sourceSnapshot?.manifestHash===h.manifestHash,409,'RECOVERY_CUSTODY_REQUIRED');
 requireReceiptMatchesHandover(receipt,h);await requireOnlineEvidence(tx,h);
 const termination=await readBreachTermination(tx,order,terminationId);
 ensure(Date.parse(termination.effectiveAt)<=+receipt.receivedAt,409,'RECOVERY_BEFORE_EFFECT','专门收回须在解除生效后发生');
 return {order,h,segment,a,receipt,source:{schema:'LUXURY_FORCED_RECOVERY_V2',orderId,customerId:order.customerId,subscriptionSnapshotHash:subscription.snapshotHash,segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,termination,handoverId:h.id,handoverRevision:h.revision,manifestHash:h.manifestHash,assignmentId:a.id,vehicleId:h.vehicleId,receiptId:receipt.id,receiptHash:receipt.factHash,receivedAt:receipt.receivedAt.toISOString(),readingKm:receipt.readingKm,receiptCreatedBy:receipt.createdBy}};
}
function view(r:any,actor:any){return {id:r.id,orderId:r.orderId,segmentId:r.segmentId,handoverId:r.handoverId,terminationId:r.terminationId,status:r.status,revision:r.revision,sourceHash:r.sourceHash,receivedAt:r.source.receivedAt,readingKm:r.source.readingKm,createdBy:r.createdBy,reviewedBy:r.reviewedBy,reviewedAt:r.reviewedAt,canReview:['ADMIN','OPERATIONS'].includes(actor?.role)&&r.status==='PROPOSED'&&r.createdBy!==actor.id};}
export async function readRecoveries(tx:any,orderId:string,actor:any){const s=await claimScope(tx,orderId);ensure(actor.role!=='CUSTOMER'||actor.id===s.order.customerId,404,'NOT_FOUND');let sources:any;
 if(actor.role!=='CUSTOMER'){const choices=await customerChargeSources(tx,s.order),rows=await tx.luxuryServiceSegment.findMany({where:{orderId,customerId:s.order.customerId,status:'ACTIVE'},orderBy:{sequence:'asc'}}),segments:any[]=[];
  for(const segment of rows){const h=await tx.handover.findFirst({where:{orderId,customerId:s.order.customerId,luxurySegmentId:segment.id,type:'RETURN',changeId:null,status:{in:['PUBLISHED','OBJECTION_SUBMITTED','CUSTOMER_CONFIRMED']}},orderBy:{revision:'desc'}});if(h)segments.push({id:segment.id,revision:segment.revision,title:'第'+segment.sequence+'次启用 · 归还查验第'+h.revision+'版',handoverId:h.id});}sources={segments,terminations:choices.terminations};}
 return {orderId,...(sources?{sources}:{}),items:(await tx.luxuryRecoveryCompletion.findMany({where:{orderId},orderBy:{createdAt:'desc'}})).map((r:any)=>view(r,actor))};}
export async function proposeRecovery(tx:any,orderId:string,actor:any,raw:unknown){const i=claimCommand.extend({handoverId:z.string().min(1),terminationId:z.string().min(1)}).strict().parse(raw);await recoveryStaff(tx,actor);await lockOrder(tx,orderId);return archiveCommand(tx,actor,'luxury-recovery:'+orderId,'PROPOSE',i,async()=>{const s=await recoverySource(tx,orderId,i.handoverId,i.terminationId);ensure(s.segment.status==='ACTIVE'&&s.segment.revision===i.revision&&s.a.status==='ACTIVE'&&s.order.currentAssignmentId===s.a.id&&s.h.status!=='COMPLETED',409,'REVISION_CONFLICT');ensure(!await tx.luxuryRecoveryCompletion.findUnique({where:{segmentId:s.segment.id}}),409,'RECOVERY_EXISTS');const r=await tx.luxuryRecoveryCompletion.create({data:{orderId,customerId:s.order.customerId,segmentId:s.segment.id,handoverId:s.h.id,terminationId:i.terminationId,source:s.source,sourceHash:canonicalHash(s.source),createdBy:actor.id}});await audit(tx,actor.id,'LUXURY_FORCED_RECOVERY_PROPOSED','orders',orderId,{recoveryId:r.id,sourceHash:r.sourceHash});return view(r,actor);});}
/** A completed independent custody decision substitutes only for return confirmation, never for delivery/signature consent. */
export async function requireReturnConfirmationOrRecovery(tx:any,event:any){
 const r=await tx.luxuryRecoveryCompletion?.findUnique({where:{handoverId:event.id}});
 if(!r){await requireOnlineConfirmation(tx,event);return null;}
 ensure(r.status==='COMPLETED'&&r.reviewedBy&&r.reviewedAt&&r.sourceHash===canonicalHash(r.source)&&r.orderId===event.orderId&&r.customerId===event.customerId,409,'RECOVERY_REVIEW_REQUIRED');
 const s=await recoverySource(tx,r.orderId,r.handoverId,r.terminationId);ensure(canonicalHash(s.source)===r.sourceHash&&s.h.status==='COMPLETED',409,'RECOVERY_SOURCE_CHANGED');
 await assertIndependentStaffReview(tx,r.reviewedBy,[r.createdBy,s.receipt.createdBy,...(s.receipt.evidenceSnapshot??[]).map((e:any)=>e.adminId).filter(Boolean)],'RECOVERY_INDEPENDENT_REVIEW');return r;
}
export async function reviewAndCompleteRecovery(tx:any,orderId:string,id:string,actor:any,raw:unknown){const i=claimCommand.strict().parse(raw);await recoveryStaff(tx,actor);await lockOrder(tx,orderId);return archiveCommand(tx,actor,'luxury-recovery:'+id,'COMPLETE',i,async()=>{
 let r=await tx.luxuryRecoveryCompletion.findFirst({where:{id,orderId}});ensure(r&&r.status==='PROPOSED'&&r.revision===i.revision&&r.sourceHash===canonicalHash(r.source),409,'REVISION_CONFLICT');
 const s=await recoverySource(tx,orderId,r.handoverId,r.terminationId);ensure(canonicalHash(s.source)===r.sourceHash&&s.segment.status==='ACTIVE'&&s.a.status==='ACTIVE'&&s.order.currentAssignmentId===s.a.id,409,'RECOVERY_SOURCE_CHANGED');
 await assertIndependentStaffReview(tx,actor.id,[r.createdBy,s.receipt.createdBy,...(s.receipt.evidenceSnapshot??[]).map((e:any)=>e.adminId).filter(Boolean)],'RECOVERY_INDEPENDENT_REVIEW');
 ensure(!await tx.luxuryScenarioBooking.count({where:{orderId,closedAt:null}})&&!await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}),409,'RECOVERY_SCENE_PENDING','请先核清场景车辆实际接收及场景结算');
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:s.h.vehicleId}});ensure(vehicle.reservedOrderId===orderId&&vehicle.status==='IN_USE'&&s.h.readingKm>=Math.max(vehicle.mileageKm,s.order.confirmedMileageKm),409,'RECOVERY_VEHICLE_CHANGED');
 r=await tx.luxuryRecoveryCompletion.update({where:{id},data:{status:'COMPLETED',reviewedBy:actor.id,reviewedAt:new Date(),revision:{increment:1}}});
 const h=await tx.handover.update({where:{id:s.h.id},data:{status:'COMPLETED',completedAt:new Date()}});
 await (await import('./lifecycle')).completeSegmentReturn(tx,s.order,h,'CUSTOMER_BREACH');
 await tx.vehicle.update({where:{id:h.vehicleId},data:{mileageKm:h.readingKm,status:'UNPUBLISHED',reservedOrderId:null,revision:{increment:1}}});
 await tx.order.update({where:{id:orderId},data:{confirmedMileageKm:h.readingKm}});
 await tx.fieldHandoverTask.updateMany({where:{currentHandoverId:h.id,status:'ASSIGNED'},data:{status:'COMPLETED',version:{increment:1}}});
 await (await import('./finance-late-return')).prepareSegmentLateReturnBills(tx,s.order,await tx.luxuryServiceSegment.findUniqueOrThrow({where:{id:s.segment.id}}),h,actor.id);
 await audit(tx,actor.id,'LUXURY_FORCED_RECOVERY_COMPLETED','orders',orderId,{recoveryId:id,sourceHash:r.sourceHash,handoverId:h.id,customerConfirmationCreated:false});
 await notify(tx,r.customerId,'车辆收回事实已核验','车辆实际接收及严重违约处理依据已留存；费用请从本单核对或提出异议。','orders',orderId);return view(r,actor);
 });}
