import type {Order,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import type {ArchiveParty} from '../offline-documents/parties';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {luxuryAppId} from '../business-scope/policy';
import {allocationDocumentKinds} from './allocation-document-kinds';
import {verifyDeliveryArchives} from './allocation-signing';
import {assertActualDelivery,assertPriorCustody,custodyClock} from './custody-facts';
import type {DrawCandidateSnapshot} from './draw';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {flexRule,drawUseEnd} from './flex-policy';
import {isDrawRule} from './draw-release';

type Tx=Prisma.TransactionClient;
const mismatch='BLIND_BOX_CHAIN_MISMATCH';
const message='请核对本单配车确认单、签署归档、实车交还和当前车辆';

// B01 establishes the signed pool, not a promise to drive the reservation's fallback VIN.
// Replay B02/B03 + actual handovers. No change to the original commercial terms is implied.
export async function verifiedCustodyHead(tx:Tx,order:Order,contractId:string,parties:ArchiveParty[],now:Date,
 verifiedSupplies?:import('../partners/rent-performance-policy').Supply[]){
 const authorized:NonNullable<typeof verifiedSupplies>=[];
 const rows=await tx.luxuryBlindBoxCustody.findMany({where:{orderId:order.id},orderBy:[{deliveredAt:'asc'},{id:'asc'}],
  include:{delivery:true,returned:true,allocation:{include:{draws:{orderBy:{revision:'asc'}}}},reservation:true,assignment:true}});
 const assignments=await tx.vehicleAssignment.count({where:{orderId:order.id}});
 ensure(order.originAppId===luxuryAppId&&assignments>=rows.length,409,mismatch,message);
 if(!rows.length){
  ensure(!order.currentAssignmentId&&!['ACTIVE','SETTLING','COMPLETED'].includes(order.status),409,mismatch,message);
  return null;
 }
 const history=rows[0].allocation.ruleVersionId===flexRule?
  await tx.vehicleAssignment.findMany({where:{orderId:order.id},select:{startAt:true,endAt:true},orderBy:{startAt:'asc'}}):[];
 const original=parties.find(p=>p.role==='OWNER');
 const plan=order.finalPlanSnapshot as any,pkg=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot);
 ensure(original&&original.partyId===plan.lessorSnapshot.ownerId&&parties.some(p=>p.role==='CUSTOMER'&&p.partyId===order.customerId)&&
  parties.some(p=>p.role==='PLATFORM')&&isDrawRule(pkg.ruleVersionId),409,mismatch,message);
 let prior:typeof rows[number]|null=null;
 let supply:{custodyId:string;assignmentId:string;vehicleId:string;vin:string;lessorId:string;
  allocationId:string;cooperationVersionId:string;allocationArchiveId:string;crossArchiveId:string|null;actualOwner:ArchiveParty}|null=null;
 let counted=rows.length;
 let extra:Awaited<ReturnType<typeof import('./designation-transfer-facts').exchangeHead>>|null=null;
 for(const c of rows){
  const {allocation:a,assignment,delivery:h,returned, reservation:s}=c;
  const draw=a.draws.at(-1);
  ensure(c.customerId===order.customerId&&c.contractId===contractId&&a.contractId===contractId&&a.customerId===c.customerId&&
   a.appId===order.originAppId&&a.ruleVersionId===pkg.ruleVersionId&&a.status==='CONFIRMED'&&a.currentVehicleId===c.vehicleId&&
   a.startsAt<=c.deliveredAt&&a.endsAt>c.deliveredAt&&s.orderId===order.id&&s.customerId===order.customerId&&
   s.appId===a.appId&&s.packageHash===pkg.snapshotHash&&s.ruleVersionId===a.ruleVersionId&&(a.ruleVersionId===flexRule?
    +c.segmentEndAt===drawUseEnd(s.segmentMonths,history.filter(x=>x.startAt<c.deliveredAt),c.deliveredAt):s.endsAt>=c.segmentEndAt)&&
   h.blindBoxLeg==='DELIVERY'&&h.blindBoxAllocationId===a.id&&+assignment.startAt===+c.deliveredAt&&
   +c.rotationDueAt===+custodyClock(c.deliveredAt,c.segmentEndAt).rotationDueAt&&draw&&draw.revision+1===a.revision&&
   draw.vehicleId===c.vehicleId&&draw.holdId===a.currentHoldId&&draw.modelKey===a.currentModelKey&&draw.createdAt<=c.deliveredAt,
   409,mismatch,message);
  const resumed=a.sourceKey.startsWith('resume:')?await (await import('./flex-resume-events')).resumeEvidence(tx,a,prior):null;
  assertPriorCustody(prior,c.vehicleId,c.segmentReservationId,a.sourceKey,c.deliveredAt,extra,resumed?.bridge);
  let recoveryPosition;
  if(resumed)extra=null;
  if(extra){
   const {source,proof}=await (await import('./designation-recovery')).readRecovery(tx,a,now);
   recoveryPosition=proof.position;
   ensure(source.s.v.d.status==='CLOSED'&&source.s.v.offer.status==='COMPLETED'&&source.s.custody.id===prior?.id,409,mismatch,message);
   extra=null;
  }
  assertActualDelivery(h,assignment,{startsAt:s.startsAt,endsAt:c.segmentEndAt},now);
  await requireOnlineConfirmation(tx,h);
  const snap=draw.candidateSnapshot as unknown as DrawCandidateSnapshot;
  const vehicle=snap?.items?.find(m=>m.key===draw.modelKey)?.vehicles.find(v=>v.vehicleId===c.vehicleId);
  const disclosure=await tx.auditLog.findFirst({where:{actorType:'CUSTOMER',actorId:order.customerId,
   resourceType:'luxury-blind-box-allocations',resourceId:a.id,action:'BLIND_BOX_DISCLOSURE_RECEIVED',
   createdAt:{lte:c.deliveredAt},data:{path:['drawId'],equals:draw.id}},orderBy:{createdAt:'desc'}});
  const fingerprint=(disclosure?.data as {fingerprint?:string}|null)?.fingerprint;
  ensure(vehicle&&vehicle.agreementVersionId===draw.agreementVersionId&&vehicle.vehicleModelId===draw.vehicleModelId&&
   vehicle.modelYear===draw.modelYear&&fingerprint&&/^[0-9a-f]{64}$/.test(fingerprint),409,mismatch,message);
  const {lessorId,agreementVersionId,agreementHash}=vehicle;
  const docs=await verifyDeliveryArchives(tx,{row:a,kinds:allocationDocumentKinds(original.partyId,lessorId),package:pkg,
   parties:lessorId===original.partyId?parties:[...parties,{role:'ACTUAL_OWNER',partyId:lessorId}],
   facts:{orderId:order.id,customerId:order.customerId,mainContractId:contractId,allocationId:a.id,allocationRevision:a.revision,
    packageHash:pkg.snapshotHash,vehicleId:c.vehicleId,vin:c.vin,originalLessorId:original.partyId,actualLessorId:lessorId,
    ...(resumed?(await import('./flex-resume-events')).resumeArchive(resumed):{}),
    ...(recoveryPosition?{position:recoveryPosition}:{}),
    agreementVersionId,agreementHash,disclosureHash:fingerprint}},c.deliveredAt);
  const checklist=h.checklist as {label:string;value:string}[];
  ensure(Array.isArray(checklist)&&checklist.some(i=>i.label==='车辆确认单档案版本'&&i.value===docs.allocation.archiveVersionId)&&
   (!docs.crossLessor||checklist.some(i=>i.label==='跨出租方确认单档案版本'&&i.value===docs.crossLessor!.archiveVersionId)),409,mismatch,message);
  if(verifiedSupplies)authorized.push({source:'DRAW',segmentId:c.segmentReservationId,assignmentId:c.assignmentId,
   ownerId:lessorId,vehicleId:c.vehicleId,vin:c.vin,agreementVersionId,contentHash:agreementHash,
   archiveIds:[docs.allocation.archiveVersionId,...(docs.crossLessor?[docs.crossLessor.archiveVersionId]:[])]});
  if(!c.returnedAt){
   const role=lessorId===original.partyId?'OWNER':'ACTUAL_OWNER';
   const approved=await tx.archiveVersion.findUniqueOrThrow({where:{id:docs.allocation.archiveVersionId},select:{partiesSnapshot:true}});
   const actual=(approved.partiesSnapshot as unknown as ArchiveParty[]).find(p=>p.role===role&&p.partyId===lessorId);
   ensure(actual,409,mismatch,message);
   supply={custodyId:c.id,assignmentId:c.assignmentId,vehicleId:c.vehicleId,vin:c.vin,lessorId,
    allocationId:a.id,cooperationVersionId:agreementVersionId,allocationArchiveId:docs.allocation.archiveVersionId,
    crossArchiveId:docs.crossLessor?.archiveVersionId??null,actualOwner:actual};
  }
  if(c.returnedAt){
   ensure(returned&&returned.status==='COMPLETED'&&returned.orderId===order.id&&returned.customerId===order.customerId&&
    returned.vehicleId===c.vehicleId&&returned.assignmentId===assignment.id&&returned.id===assignment.returnHandoverId&&
    (c.returnKind==='EXCHANGE_RETURN'?!returned.blindBoxAllocationId:returned.blindBoxAllocationId===a.id)&&returned.type==='RETURN'&&assignment.status==='CLOSED'&&assignment.endAt&&
    +assignment.endAt===+c.returnedAt&&c.returnedAt<=now&&c.returnedAt>=c.deliveredAt&&c.receiptEventId,409,mismatch,message);
   const receipt=await tx.vehicleReceiptEvent.findFirst({where:{id:c.receiptEventId,handoverId:returned.id,assignmentId:assignment.id,
    orderId:order.id,vehicleId:c.vehicleId,isCurrent:true,receivedAt:c.returnedAt}});
   ensure(receipt&&receipt.readingKm===assignment.endReadingKm&&receipt.evidenceFileIds.length,409,mismatch,message);
   await verifyReceiptFact(tx,receipt);
   if(c.returnKind==='EXCHANGE_RETURN'){
    extra=await (await import('./designation-transfer-facts')).exchangeHead(tx,c,now,verifiedSupplies?authorized:undefined);
    counted+=extra.count;
   }
  }else ensure(assignment.status==='ACTIVE'&&!assignment.endAt&&!returned&&!c.receiptEventId,409,mismatch,message);
  prior=c;
 }
 const last=rows[rows.length-1];
 ensure(counted===assignments&&order.currentAssignmentId===(extra?extra.assignmentId:last.returnedAt?null:last.assignmentId),409,mismatch,message);
 // Release proof references only after the complete custody chain checks out.
 if(verifiedSupplies)verifiedSupplies.push(...authorized);
 return {vehicleId:extra?.vehicleId??last.vehicleId,assignmentId:order.currentAssignmentId,supply};
}
