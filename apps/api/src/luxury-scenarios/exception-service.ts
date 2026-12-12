import {z} from 'zod';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {readSettlementRecovery} from './settlement-amounts-backend';
import {requireDeferralSource,requireResolvedSceneSigning,recoveryAcceptance} from './exception-evidence';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import type {CustomerBusinessScope} from '../business-scope/types';
import {archiveCommand} from '../offline-documents/command';
import {hasRestorationChoice} from './exception-amendments';
import {commandInput} from '../luxury-maincar/types';
import {sceneOffer,distanceSource} from './source-readiness';
import {readEvidenceBytes} from '../operations/online-handover';
import {caseDto,lockCase,lockExceptionBooking,settlementDto} from './exception-views';
import {assembleException,confirmedSource,factHash,responseToOffer} from './exception-facts';
import {applyNaturalExpiry} from './natural-expiry';

const id=z.string().trim().min(1).max(200),digest=z.string().regex(/^[0-9a-f]{64}$/);
const instant=z.string().datetime({offset:true});
const ref=z.object({id,hash:digest}).strict();
const segmentInput=commandInput.extend({kind:z.enum(['CUSTOMER_LATE','PLATFORM_CANNOT_RECEIVE','CUSTOMER_DEFERRED_HANDOVER','PLATFORM_RESTORE_DELAY']),startAt:instant,endAt:instant.nullable(),evidenceId:id,readyEvidenceId:id.optional(),noticeEvidenceId:id.optional(),deferral:ref.optional(),replaces:ref.optional()}).strict();
const offerInput=commandInput.extend({offerVersionId:id,vehicleId:id}).strict();
const answerInput=commandInput.extend({offerId:id,offerHash:digest,decision:z.enum(['ACCEPT','DECLINE'])}).strict();
const proposeInput=commandInput.extend({asOf:instant}).strict();
const requestExitInput=commandInput.extend({settlementId:id,sourceHash:digest}).strict();
const reviewInput=commandInput.extend({sourceHash:digest}).strict();
const decisionInput=reviewInput.extend({decision:z.enum(['ACCEPTED','DISPUTED']),acceptedRecoveryHash:digest.optional(),disputedLineKeys:z.array(id).max(2000).default([])}).strict();
function current(record:any,revision:number){ensure(record.revision===revision,409,'REVISION_CONFLICT','版本已变化，请重新核对');}
const customerActor=(scope:CustomerBusinessScope)=>({id:scope.customerId,role:'CUSTOMER'});
export async function openFulfillmentCase(tx:any,actor:StaffActor,bid:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=commandInput.parse(raw),{order,booking}=await lockExceptionBooking(tx,bid);
 return archiveCommand(tx,actor,'scene:'+bid,'OPEN_FULFILLMENT_CASE',i,async()=>{
  current(booking,i.revision);await confirmedSource(tx,booking);
  const c=await tx.luxuryFulfillmentCase.upsert({where:{bookingId:bid},create:{bookingId:bid,orderId:order.id,customerId:booking.customerId},update:{}});
  return {id:c.id,bookingId:bid,revision:c.revision};
 });
}
export {append as appendCaseFact};
async function append(tx:any,ctx:any,actor:{id:string;role:string},kind:string,sourceJson:any){
 const c=ctx.record,revision=c.revision+1;
 const body={caseId:c.id,revision,actorId:actor.id,kind,sourceJson};
 const f=await tx.luxuryExceptionFact.create({data:{...body,sourceHash:factHash(body)}});
 await tx.luxuryFulfillmentCase.update({where:{id:c.id},data:{revision}});
 // Exit is a customer instruction to commence termination, not a change to prior economic facts.
 if(kind!=='EXIT_REQUESTED')await tx.luxurySettlement.updateMany({where:{caseId:c.id,executedAt:null,status:{in:['PROPOSED','REVIEWED','CUSTOMER_CONFIRMED']}},data:{status:'INVALIDATED',revision:{increment:1}}});
 await audit(tx,actor.id,kind,'luxury-fulfillment-cases',c.id,{factId:f.id,sourceHash:f.sourceHash,revision},actor.role==='CUSTOMER'?'CUSTOMER':'ADMIN');
 return {id:c.id,revision,fact:{id:f.id,kind,sourceHash:f.sourceHash}};
}
export async function publishReadyNotice(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=commandInput.extend({holdId:id,evidenceId:id,place:z.string().trim().min(1).max(500)}).strict().parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'READY_NOTICE',i,async()=>{
  current(ctx.record,i.revision);
  const b=ctx.booking;
  ensure(!b.closedAt&&!ctx.facts.some(f=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind))&&Date.now()<+b.serviceEndAt,409,'SCENE_NOTICE_CLOSED');
  const h=await tx.vehicleHold.findFirst({where:{id:i.holdId,orderId:b.orderId,scenarioId:b.id,kind:'LUXURY_SCENE',capacityRole:'RETURN',status:'HELD'}});
  const vehicle=h&&await tx.vehicle.findFirst({where:{id:h.vehicleId,holdId:h.id}});
  ensure(vehicle&&vehicle.status!=='IN_USE'&&!await tx.vehicleAssignment.count({where:{vehicleId:vehicle.id,status:'ACTIVE'}}),409,'SCENE_HOLD_CHANGED');
  await requireVehicleUnrestricted(tx,vehicle.id,'ALLOCATION');
  const readyEvidence=await distanceSource(tx,i.evidenceId,actor.id);
  await readEvidenceBytes(await tx.storedFile.findUniqueOrThrow({where:{id:i.evidenceId}}));
  const n=await tx.notification.create({data:{customerId:b.customerId,title:'主驾车辆已备妥',content:i.place,resourceType:'luxury-fulfillment-cases',resourceId:caseId}});
  return append(tx,ctx,actor,'READY_NOTICE',{bookingId:b.id,holdId:h.id,vehicleId:h.vehicleId,quoteId:h.quoteId,place:i.place,notificationId:n.id,notifiedAt:+n.createdAt,readyEvidence});
 });
}
export async function deferHandover(tx:any,scope:CustomerBusinessScope,caseId:string,raw:unknown){
 const i=commandInput.extend({notice:ref,startAt:instant,endAt:instant}).strict().parse(raw),ctx=await lockCase(tx,caseId,scope),actor=customerActor(scope);
 return archiveCommand(tx,actor,caseId,'CUSTOMER_DEFERRED',i,async()=>{
  current(ctx.record,i.revision);
  const n=ctx.facts.find(f=>f.kind==='READY_NOTICE'&&f.id===i.notice.id&&f.sourceHash===i.notice.hash);
  const startAt=Date.parse(i.startAt),endAt=Date.parse(i.endAt);
  ensure(n&&startAt>=n.sourceJson.notifiedAt&&endAt>startAt&&endAt<=+ctx.booking.serviceEndAt,409,'EXCEPTION_DEFERRED_EVIDENCE');
  ensure(await tx.notification.findFirst({where:{id:n.sourceJson.notificationId,customerId:scope.customerId,resourceType:'luxury-fulfillment-cases',resourceId:caseId}}),409,'EXCEPTION_DEFERRED_EVIDENCE');
  ensure(await tx.vehicleHold.findFirst({where:{id:n.sourceJson.holdId,scenarioId:ctx.booking.id,vehicleId:n.sourceJson.vehicleId,status:'HELD'}}),409,'SCENE_HOLD_CHANGED');
  return append(tx,ctx,actor,'CUSTOMER_DEFERRED',{bookingId:ctx.booking.id,notice:i.notice,startAt,endAt,notificationId:n.sourceJson.notificationId,readyEvidence:n.sourceJson.readyEvidence});
 });
}
export async function recordResponsibility(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=segmentInput.parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'RESPONSIBILITY',i,async()=>{
  current(ctx.record,i.revision);const now=Date.now(),startAt=Date.parse(i.startAt),endAt=i.endAt?Date.parse(i.endAt):null;
  ensure(startAt>=+ctx.booking.endAt&&startAt<=now&&(endAt===null||endAt>startAt&&endAt<=now),409,'EXCEPTION_INTERVAL_INVALID');
  const active=ctx.facts.filter(f=>f.kind==='RESPONSIBILITY');
  if(i.replaces)ensure(active.some(f=>f.id===i.replaces!.id&&f.sourceHash===i.replaces!.hash),409,'EXCEPTION_SOURCE_CHANGED');
  ensure(!active.some(f=>f.id!==i.replaces?.id&&f.sourceJson.startAt<(endAt??Infinity)&&(f.sourceJson.endAt??Infinity)>startAt),409,'EXCEPTION_INTERVAL_INVALID','责任区间不能重叠');
  const deferred=i.kind==='CUSTOMER_DEFERRED_HANDOVER';
  const decision=deferred?requireDeferralSource(ctx,i.deferral,startAt,endAt):null;
  ensure(deferred||(!i.deferral&&!i.readyEvidenceId&&!i.noticeEvidenceId),400,'EXCEPTION_DEFERRED_EVIDENCE');
  async function evidence(fileId:string){const pin=await distanceSource(tx,fileId,actor.id),file=await tx.storedFile.findUniqueOrThrow({where:{id:fileId}});await readEvidenceBytes(file);return pin;}
  const result=await append(tx,ctx,actor,'RESPONSIBILITY',{kind:i.kind,startAt,endAt,evidence:await evidence(i.evidenceId),...(deferred?{deferral:i.deferral,readyEvidence:decision.sourceJson.readyEvidence,noticeEvidence:{id:decision.sourceJson.notificationId}}:{}),...(i.replaces?{replaces:i.replaces}:{})});
  await assembleException(tx,await lockCase(tx,caseId),now);return result;
 });
}
export async function offerTemporaryVehicle(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=offerInput.parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'TEMPORARY_OFFER',i,async()=>{
  current(ctx.record,i.revision);
  ensure(await hasRestorationChoice(tx,ctx,Date.now()),409,'TEMPORARY_OFFER_CLOSED');
  const offer=await sceneOffer(tx,i.offerVersionId);
  ensure(offer.vehicleIds.includes(i.vehicleId),409,'TEMPORARY_VEHICLE_SOURCE');
  return append(tx,ctx,actor,'TEMPORARY_OFFER',{offerVersionId:i.offerVersionId,vehicleId:i.vehicleId,snapshotHash:offer.snapshotHash,monthlyFen:offer.monthlyFeeAmount,title:offer.title});
 });
}
export async function respondTemporaryVehicle(tx:any,scope:CustomerBusinessScope,caseId:string,raw:unknown){
 const i=answerInput.parse(raw),ctx=await lockCase(tx,caseId,scope),actor=customerActor(scope);
 return archiveCommand(tx,actor,caseId,'TEMPORARY_RESPONSE',i,async()=>{
  current(ctx.record,i.revision);responseToOffer(ctx.facts,i.offerId,i.offerHash);
  ensure(await hasRestorationChoice(tx,ctx,Date.now()),409,'TEMPORARY_OFFER_CLOSED');
  return append(tx,ctx,actor,i.decision==='ACCEPT'?'TEMPORARY_ACCEPTED':'TEMPORARY_DECLINED',{offerId:i.offerId,offerHash:i.offerHash,respondedAt:Date.now()});
 });
}
export async function bindTemporaryDelivery(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=commandInput.extend({responseId:id,responseHash:digest,handoverId:id,manifestHash:digest}).strict().parse(raw);
 const ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'TEMPORARY_DELIVERY',i,async()=>{
  current(ctx.record,i.revision);
  const decision=ctx.facts.find(f=>f.kind==='TEMPORARY_ACCEPTED'&&f.id===i.responseId&&f.sourceHash===i.responseHash);
  const offer=ctx.facts.find(f=>f.id===decision?.sourceJson.offerId&&f.kind==='TEMPORARY_OFFER'&&f.sourceHash===decision?.sourceJson.offerHash);
  ensure(offer&&decision&&!ctx.facts.some(f=>f.kind==='TEMPORARY_DELIVERY'&&(f.sourceJson.handoverId===i.handoverId||f.sourceJson.responseId===i.responseId)),409,'TEMPORARY_OFFER_CHANGED');
  const scope={orderId:ctx.order.id,customerId:ctx.booking.customerId},vehicleId=offer.sourceJson.vehicleId;
  const h=await tx.handover.findFirst({where:{...scope,id:i.handoverId,vehicleId,manifestHash:i.manifestHash,status:'COMPLETED',type:{in:['DELIVERY','SWAP_DELIVERY']}}});
  const a=h?.assignmentId&&await tx.vehicleAssignment.findFirst({where:{...scope,id:h.assignmentId,deliveryHandoverId:h.id,vehicleId}});
  ensure(h?.completedAt&&a&&+h.actualAt===+a.startAt&&+a.startAt<=Date.now()&&(!a.endAt||+a.endAt>decision.sourceJson.respondedAt),409,'EXCEPTION_PHYSICAL_SOURCE');
  return append(tx,ctx,actor,'TEMPORARY_DELIVERY',{responseId:decision.id,offerId:offer.id,assignmentId:a.id,handoverId:h.id,manifestHash:h.manifestHash});
 });
}
export async function proposeFulfillmentSettlement(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=proposeInput.parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'PROPOSE_SETTLEMENT',i,async()=>{
  current(ctx.record,i.revision);
  const source=await assembleException(tx,ctx,Date.parse(i.asOf));
  const existing=await tx.luxurySettlement.findFirst({where:{caseId,sourceHash:source.sourceHash}});
  if(existing)return settlementDto(existing);
  await tx.luxurySettlement.updateMany({where:{caseId,executedAt:null,status:{in:['PROPOSED','REVIEWED','CUSTOMER_CONFIRMED']}},data:{status:'INVALIDATED',revision:{increment:1}}});
  const row=await tx.luxurySettlement.create({data:{...source,caseId,orderId:ctx.order.id,customerId:ctx.booking.customerId,factRevision:ctx.record.revision,createdBy:actor.id}});
  await audit(tx,actor.id,'PROPOSE_SETTLEMENT','luxury-settlements',row.id,{sourceHash:source.sourceHash});return settlementDto(row);
 });
}
async function lockedSettlement(tx:any,id:string,scope?:CustomerBusinessScope){
 const found=await tx.luxurySettlement.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
 ensure(found,404,'NOT_FOUND');const ctx=await lockCase(tx,found.caseId,scope);
 await tx.$queryRaw`SELECT id FROM "LuxurySettlement" WHERE id=${id} FOR UPDATE`;
 const row=await tx.luxurySettlement.findUniqueOrThrow({where:{id}});
 ensure(row.orderId===ctx.order.id&&row.customerId===ctx.booking.customerId,409,'EXCEPTION_SOURCE_CHANGED');return {ctx,row};
}
export async function requireCurrentSettlementSource(tx:any,ctx:any,row:any){
 const fresh=await assembleException(tx,ctx,row.sourceJson.physicalFacts.asOf);
 ensure(fresh.sourceHash===row.sourceHash&&canonicalHash(row.sourceJson)===row.sourceHash&&canonicalHash(fresh.calculationJson)===canonicalHash(row.calculationJson),409,'SETTLEMENT_SOURCE_CHANGED','实际履约或冻结方案已变化');
}

export async function reviewFulfillmentSettlement(tx:any,actor:StaffActor,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury-settlements',true);
 const i=reviewInput.parse(raw),{ctx,row}=await lockedSettlement(tx,id);
 return archiveCommand(tx,actor,id,'REVIEW_SETTLEMENT',i,async()=>{
  current(row,i.revision);ensure(['FINANCE','ADMIN'].includes(actor.role),403,'INDEPENDENT_FINANCE_REQUIRED');
  await assertIndependentStaffReview(tx,actor.id,[row.createdBy],'INDEPENDENT_FINANCE_REQUIRED');
  ensure(row.status==='PROPOSED'&&row.sourceHash===i.sourceHash,409,'SETTLEMENT_SOURCE_CHANGED');await requireCurrentSettlementSource(tx,ctx,row);
  const result=await tx.luxurySettlement.update({where:{id},data:{status:'REVIEWED',reviewedBy:actor.id,reviewedAt:new Date(),revision:{increment:1}}});
  await audit(tx,actor.id,'REVIEW_SETTLEMENT','luxury-settlements',id,{sourceHash:row.sourceHash});return settlementDto(result);
 });
}
export async function previewRecovery(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const i=z.object({sourceHash:digest,disputedLineKeys:z.array(z.string()).max(2000).default([])}).strict().parse(raw);
 const {ctx,row}=await lockedSettlement(tx,id,scope);
 ensure(row.status==='REVIEWED'&&!row.customerRespondedAt&&row.sourceHash===i.sourceHash,409,'SETTLEMENT_SOURCE_CHANGED');
 await requireCurrentSettlementSource(tx,ctx,row);
 ensure(i.disputedLineKeys.every(k=>row.calculationJson.lines.some((l:any)=>l.key===k)),400,'SETTLEMENT_DISPUTE_LINES');
 return readSettlementRecovery(tx,row,i.disputedLineKeys);
}
export async function respondFulfillmentSettlement(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const i=decisionInput.parse(raw),{ctx,row}=await lockedSettlement(tx,id,scope),actor=customerActor(scope);
 return archiveCommand(tx,actor,id,'RESPOND_SETTLEMENT',i,async()=>{
  current(row,i.revision);ensure(row.status==='REVIEWED'&&row.reviewedBy&&row.sourceHash===i.sourceHash&&!row.customerRespondedAt,409,'SETTLEMENT_SOURCE_CHANGED');
  await requireCurrentSettlementSource(tx,ctx,row);
  const keys=row.calculationJson.lines.map((l:any)=>l.key),disputed=i.disputedLineKeys;
  ensure(new Set(disputed).size===disputed.length&&disputed.every(k=>keys.includes(k))&&(i.decision==='DISPUTED'?disputed.length>0:!disputed.length),400,'SETTLEMENT_DISPUTE_LINES');
  const confirmed=i.decision==='ACCEPTED'||disputed.length<keys.length,at=new Date();
  const recovery=recoveryAcceptance(await readSettlementRecovery(tx,row,disputed),i.acceptedRecoveryHash);
  const result=await tx.luxurySettlement.update({where:{id},data:{...(recovery?{recoveryAcceptanceJson:recovery}:{}),status:confirmed?'CUSTOMER_CONFIRMED':'REVIEWED',customerResponse:i.decision,customerRespondedAt:at,confirmedAt:confirmed?at:null,disputedLineKeys:disputed,revision:{increment:1}}});
  await audit(tx,actor.id,'RESPOND_SETTLEMENT','luxury-settlements',id,{sourceHash:row.sourceHash,decision:i.decision,disputed},'CUSTOMER');return settlementDto(result);
 });
}
export async function requestUnfulfilledExit(tx:any,scope:CustomerBusinessScope,caseId:string,raw:unknown){
 const i=requestExitInput.parse(raw),ctx=await lockCase(tx,caseId,scope),actor=customerActor(scope);
 return archiveCommand(tx,actor,caseId,'REQUEST_EXIT',i,async()=>{
  current(ctx.record,i.revision);
  const row=await tx.luxurySettlement.findFirst({where:{id:i.settlementId,caseId,customerId:scope.customerId,sourceHash:i.sourceHash,status:{in:['REVIEWED','CUSTOMER_CONFIRMED','EXECUTED']}}});
  ensure(row?.calculationJson.qualifiesForExit&&!ctx.facts.some(f=>f.kind==='EXIT_REQUESTED'),409,'EXIT_REQUEST_UNAVAILABLE');
  await requireResolvedSceneSigning(tx,ctx.booking);
  const fresh=await assembleException(tx,ctx,Date.now());ensure(fresh.calculationJson.qualifiesForExit,409,'EXIT_REQUEST_UNAVAILABLE');
  return append(tx,ctx,actor,'EXIT_REQUESTED',{settlementId:row.id,settlementHash:i.sourceHash,eligibilitySource:fresh.sourceJson,eligibilityHash:fresh.sourceHash,requestedAt:Date.now(),remedies:['REFUND_UNPERFORMED_PREPAYMENT','SETTLE_ACCRUED_COMPENSATION','STOP_FUTURE_UNPERFORMED_BILLING']});
 });
}
export async function recordNaturalExpiry(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);const i=commandInput.parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'NATURAL_EXPIRY',i,async()=>{
  current(ctx.record,i.revision);const calculation=await assembleException(tx,ctx,Date.now());
  ensure(calculation.calculationJson.stopSource==='NATURAL_EXPIRY',409,'SCENE_EXPIRY_SOURCE');
  return append(tx,ctx,actor,'NATURAL_EXPIRY',await applyNaturalExpiry(tx,ctx,actor.id));
 });
}
export {caseDto};
