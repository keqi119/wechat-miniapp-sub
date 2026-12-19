import {flexRule,flexMillis} from './flex-policy';
import {fundedDelivery,reconnectMonth} from './flex-month';
import {initialMonths} from './term-plan';
import {drawClockRows} from './usage-clock';
import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {receiptFactHash} from '../offline-documents/return-receipt-review';
import {filePrivacyBoundary} from '../files/files';
import {archiveOnlineCompletion,freezeOnlineRecord,readEvidenceBytes,requireOnlineConfirmation} from '../operations/online-handover';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {periods,shanghaiDay} from '../usage/rules';
import {openSegments} from '../vehicle-changes/assignments';
import {closeAssignment} from '../vehicle-changes/handovers';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {custodyClock} from './custody-facts';
import {reconcileBlindBoxHandover} from './custody-service';
import {deliveryPartyScope,proofCommand} from './handover-input';
import {requireSignedDraw} from './r4-contract';
import {freezeUsagePricing} from '../usage/pricing';
import {blindBoxFundingInclude,readBlindBoxInitialFunds} from './reservations-funding';
import {blindBoxReservationStore} from './reservations-store';
import {readBlindBoxWindowStock} from './stock';
import {requireBlindBoxDeliveryDocuments} from './allocation-signing';

type Tx=Prisma.TransactionClient;
async function deliverySource(tx:Tx,orderId:string,allocationId:string,at:Date){
 const contract=await requireSignedDraw(tx,orderId);
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 const row=await tx.luxuryBlindBoxAllocation.findFirst({where:{id:allocationId,orderId,customerId:contract.customerId,contractId:contract.contractId,
  appId:contract.appId,ruleVersionId:contract.ruleVersionId,status:'CONFIRMED'}});
 ensure(row?.currentVehicleId&&row.currentHoldId&&row.updatedAt<=at&&at>=contract.effectiveAt&&at>=row.startsAt&&at<row.endsAt,
  409,'BLIND_BOX_NOT_CONFIRMED','交付前须在本段档期内完成本车抽取和车辆确认');
 const previous=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId},orderBy:{deliveredAt:'desc'}});
 const initial=row.sourceKey.startsWith('reservation:');
 const returning=row.sourceKey.startsWith('recovery:');
 const resumed=row.sourceKey.startsWith('resume:');
 let checkedReturn:Parameters<typeof requireBlindBoxDeliveryDocuments>[5];
 let continued:Awaited<ReturnType<typeof fundedDelivery>>|null=null;
 if(resumed){
  const proof=await (await import('./flex-resume-events')).resumeEvidence(tx,row,previous);
  ensure(!order.currentAssignmentId&&order.status==='ACTIVE'&&at.getTime()>=proof.bridge.from,
   409,'DRAW_RESUME_STATE','请核对恢复用车时间与上一台实车的交还凭据');
 }else if(returning){
  const {source,forDocument}=await (await import('./designation-recovery')).verifyRecoveryDelivery(tx,row,at,new Date());
  checkedReturn=forDocument;
  ensure(!order.currentAssignmentId&&order.status==='ACTIVE'&&previous?.id===source.s.custody.id,
   409,'BLIND_BOX_RECOVERY_RECEIPT','请核对当前订单的指定车实际归还凭据');
  continued=await (await import('./designation-recovery')).requireLiveRecovery(tx,source,at);
 }else ensure(!order.currentAssignmentId&&(initial?order.status==='AWAITING_HANDOVER'&&!previous:order.status==='ACTIVE'&&previous?.returnKind==='ROTATION'&&
  previous.returnedAt&&previous.returnedAt<=at&&row.sourceKey==='rotation:'+previous.id&&previous.vehicleId!==row.currentVehicleId),
  409,'BLIND_BOX_PREVIOUS_RETURN_REQUIRED','请核对订单当前车辆及原车实际归还');
 const reservation=await blindBoxReservationStore(tx).readReservation(initial?row.sourceKey.slice(12):previous!.segmentReservationId);
 ensure(reservation?.orderId===orderId&&reservation.customerId===order.customerId&&reservation.status==='PROMOTED'&&reservation.packageHash===contract.packageHash&&
  (!initial||reservation.allocationId===row.id)&&reservation.startsAt<=at&&(at<reservation.endsAt||!initial&&contract.ruleVersionId===flexRule),409,'BLIND_BOX_ACTIVE_SEGMENT_REQUIRED','本段档期预留与签约来源不一致');
 const [identity,bills]=await Promise.all([tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:order.customerId,appId:contract.appId}}}),
  tx.bill.findMany({where:{orderId,customerId:order.customerId,OR:[{type:'DEPOSIT',sequence:0},{type:'SUBSCRIPTION',sequence:{gte:1,lte:initialMonths(reservation.packageSnapshot,reservation.segmentMonths)}}]},include:blindBoxFundingInclude})]);
 ensure(identity&&readBlindBoxInitialFunds(reservation,bills,identity.openId,contract.effectiveAt),409,'BLIND_BOX_DELIVERY_FUNDS_REQUIRED','请核对本段订阅租金及保证金的有效到账');
 const vehicleId=row.currentVehicleId;
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:vehicleId}});
 const hold=await tx.vehicleHold.findFirst({where:{id:row.currentHoldId,kind:'LUXURY_BLIND_BOX',blindBoxAllocationId:row.id,vehicleId,orderId,status:'HELD'}});
 ensure(vehicle.vin&&hold&&vehicle.holdId===hold.id,409,'BLIND_BOX_HOLD_CHANGED','当前配车单未锁定实际交付车辆');
 const draw=await tx.luxuryBlindBoxDraw.findFirst({where:{allocationId,vehicleId,holdId:hold.id,revision:row.revision-1}});
 ensure(draw,409,'BLIND_BOX_DRAW_SOURCE_INVALID','缺少当前版本抽取结果');
 await requireVehicleUnrestricted(tx,vehicleId,'DELIVERY');
 const day=shanghaiDay(contract.effectiveAt),expiry=+contract.effectiveAt+(+periods(day,12).at(-1)!.endDate-Date.parse(day));
 if(!continued&&contract.ruleVersionId===flexRule&&!initial)continued=await fundedDelivery(tx,orderId,at,resumed);
 const segmentEnd=new Date(continued?Math.min(+at+continued.balance.totalLeftMs,continued.balance.expiresAt!):
  contract.ruleVersionId===flexRule?+at+flexMillis.period:Math.min(+reservation.endsAt,expiry));
 ensure(at<segmentEnd,409,'BLIND_BOX_ACTIVE_SEGMENT_REQUIRED','交付时本段或合同已届满');
 const end=new Date(Math.min(+segmentEnd,+custodyClock(at,segmentEnd).rotationDueAt));
 const stock=await readBlindBoxWindowStock(tx,{startsAt:at,endsAt:end,scope:reservation.packageSnapshot.scope},new Date(),
  {vehicleId,ownHold:{id:hold.id,vehicleId},requireInsurance:true});
 const current=stock.find(v=>v.id===vehicleId&&v.modelId===draw.vehicleModelId&&v.agreementVersionId===draw.agreementVersionId);
 ensure(current,409,'BLIND_BOX_DELIVERY_SUPPLY_CHANGED','请核对实际交付期间的车辆库存、保险和合作协议');
 const docs=await requireBlindBoxDeliveryDocuments(tx,allocationId,orderId,vehicleId,at,checkedReturn);
 deliveryPartyScope(current.lessorId,reservation.supplySnapshot.lessorId,docs);
 return {order,row,vehicle,vehicleId,hold,reservation,contract,docs,current,initial,continued};
}

export async function originalFiles(tx:Tx,actorId:string,orderId:string,ids:string[]){
 const files=await tx.storedFile.findMany({where:{id:{in:ids},adminId:actorId,customerId:null,purpose:{in:['handover','evidence']}},orderBy:{id:'asc'}});
 ensure(files.length===ids.length,403,'FILE_OWNERSHIP','请选择本人上传的本次现场交接凭证');
 ensure(!await tx.handover.count({where:{orderId:{not:orderId},fileIds:{hasSome:ids}}}),403,'FILE_OWNERSHIP','本次凭证已关联其他订单');
 for(const file of files){
  ensure(['image/jpeg','image/png','application/pdf'].includes(file.mimeType)&&!Object.values(await filePrivacyBoundary(tx,file.id)).some(Boolean),
   403,'HANDOVER_PROOF_REQUIRED','请使用本次交接现场照片或 PDF 原件');
  await readEvidenceBytes(file);
 }
 return files.map(({id,sha256,size,adminId})=>({id,sha256,size,adminId}));
}

export async function recordBlindBoxHandover(tx:Tx,orderId:string,actorId:string,raw:unknown,now=new Date()){
 const input=proofCommand.parse(raw);
 await lockOrder(tx,orderId);
 const scope=await requireSignedDraw(tx,orderId);
 const requestHash=canonicalHash({...input,actorId});
 const prior=await tx.handover.findFirst({where:{orderId,blindBoxRequestKey:input.idempotencyKey}});
 if(prior){ensure(prior.blindBoxRequestHash===requestHash,409,'IDEMPOTENCY_CONFLICT','重复提交的交接事实已变化');return {id:prior.id,status:prior.status};}
 const actualAt=new Date(input.actualAt);
 ensure(actualAt<=now&&actualAt>=scope.effectiveAt,400,'HANDOVER_DATE_REQUIRED','请登记合同生效后已经发生的真实交接时间');
 const proof=await originalFiles(tx,actorId,orderId,input.fileIds);
 const common={orderId,customerId:scope.customerId,executionMode:'ELECTRONIC',blindBoxAllocationId:input.allocationId,
  blindBoxRequestKey:input.idempotencyKey,blindBoxRequestHash:requestHash,blindBoxLeg:input.direction,actualAt,
  fileIds:input.fileIds,readingKm:input.readingKm};
 const checklist=[{label:'交接地点',value:input.location},{label:'查验事实',value:input.inspection}];
 if(input.direction==='DELIVERY'){
  const source=await deliverySource(tx,orderId,input.allocationId,actualAt);
  ensure(input.readingKm>=source.vehicle.mileageKm,409,'MILEAGE_REGRESSION','交付里程低于本车已核对里程');
  const previous=await tx.handover.findFirst({where:{blindBoxAllocationId:input.allocationId,blindBoxLeg:'DELIVERY',status:{not:'SUPERSEDED'}}});
  ensure(!previous||previous.status==='OBJECTION_SUBMITTED'&&previous.revision===input.previousRevision,
   409,'HANDOVER_EXISTS','请核对原交付凭据及客户异议，再提交本次更正');
  if(previous)await tx.handover.update({where:{id:previous.id,revision:previous.revision},data:{status:'SUPERSEDED'}});
  checklist.push({label:'实车 VIN',value:source.vehicle.vin!},{label:'实际出租方',value:source.current.lessorName},
   {label:'车辆确认单档案版本',value:source.docs.allocation.archiveVersionId});
  if(source.docs.crossLessor)checklist.push({label:'跨出租方确认单档案版本',value:source.docs.crossLessor.archiveVersionId});
  const data={...common,checklist,vehicleId:source.vehicleId,type:source.initial?'DELIVERY':'SWAP_DELIVERY',confirmationMode:'ONLINE_RECORD'};
  const handover=await tx.handover.create({data:{...data,manifestHash:canonicalHash(data),...(previous?{
   previousHandoverId:previous.id,revision:previous.revision+1,resolutionNote:input.inspection,resolvedBy:actorId}:{})}});
  const online=await freezeOnlineRecord(tx,handover,actorId);
  const snapshot={...online.onlineRecordSnapshot,parties:{...online.onlineRecordSnapshot.parties,
   lessor:{id:source.current.lessorId,name:source.current.lessorName}}};
  await tx.handover.update({where:{id:handover.id},data:{onlineRecordSnapshot:snapshot,manifestHash:canonicalHash(snapshot),status:'PUBLISHED'}});
  await audit(tx,actorId,'BLIND_BOX_DELIVERY_EVIDENCE','handovers',handover.id,{allocationId:input.allocationId,documents:source.docs});
  await notify(tx,scope.customerId,'请核对实车交付','请打开本次交接凭据，确认或提出异议。','handovers',handover.id);
  return {id:handover.id,status:'PUBLISHED'};
 }
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId,customerId:scope.customerId,allocationId:input.allocationId,returnedAt:null}});
 ensure(custody&&actualAt>=custody.deliveredAt,409,'BLIND_BOX_NOT_IN_CUSTODY','该配车单没有对应的当前实车占用');
 const assignment=await tx.vehicleAssignment.findUniqueOrThrow({where:{id:custody.assignmentId}});
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 ensure(assignment.status==='ACTIVE'&&order.currentAssignmentId===assignment.id&&input.readingKm>=assignment.startReadingKm,
  409,'BLIND_BOX_RETURN_SOURCE','归还车辆、里程或当前关联已变化');
 if(input.direction==='ROTATION_RETURN')ensure(custody.noticeDueAt&&await tx.luxuryBlindBoxAllocation.count({where:{sourceKey:'rotation:'+custody.id,
  orderId,contractId:scope.contractId,status:{in:['READY','DRAWN','CONFIRMED']}}}),409,'BLIND_BOX_ROTATION_SOURCE','请核对本次轮换安排；分段还车请登记分段归还');
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${custody.vehicleId} FOR UPDATE`;
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:custody.vehicleId}});
 ensure(vehicle.status==='IN_USE'&&vehicle.reservedOrderId===orderId&&vehicle.mileageKm<=input.readingKm,409,'VEHICLE_OWNERSHIP','归还车辆或里程与本单占用不符');
 const data={...common,vehicleId:vehicle.id,assignmentId:assignment.id,type:'RETURN',checklist,confirmationMode:'PHYSICAL_RECEIPT'};
 const handover=await tx.handover.create({data:{...data,manifestHash:canonicalHash(data),completedAt:now,status:'COMPLETED'}});
 const receipt={orderId,vehicleId:vehicle.id,assignmentId:assignment.id,handoverId:handover.id,receivedAt:actualAt,readingKm:input.readingKm,
  storageLocation:input.location,evidenceFileIds:input.fileIds,evidenceSnapshot:proof,sourceSnapshot:{allocationId:input.allocationId,manifestHash:handover.manifestHash},
  revision:1,createdBy:actorId,idempotencyKey:'r4-return:'+handover.id,requestHash};
 await tx.vehicleReceiptEvent.create({data:{...receipt,factHash:receiptFactHash(receipt)}});
 await closeAssignment(tx,assignment,handover);
 // Return eligible inventory to the shared pool; current stock, permission and insurance checks still run for each allocation.
 await tx.vehicle.update({where:{id:vehicle.id},data:{status:vehicle.catalogPublished?'PUBLISHED':'UNPUBLISHED',revision:{increment:1}}});
 await reconcileBlindBoxHandover(tx,orderId,handover.id,actorId,now);
 await audit(tx,actorId,'BLIND_BOX_PHYSICAL_RECEIPT','handovers',handover.id,{allocationId:input.allocationId,assignmentId:assignment.id});
 return {id:handover.id,status:'COMPLETED'};
}

export async function completeBlindBoxDelivery(tx:Tx,handoverId:string,actorId:string){
 const h=await tx.handover.findUniqueOrThrow({where:{id:handoverId}});
 ensure(h.blindBoxLeg==='DELIVERY'&&h.blindBoxAllocationId&&h.actualAt&&h.status==='CUSTOMER_CONFIRMED',409,'BLIND_BOX_HANDOVER_REQUIRED','须先由客户确认本版实车交接凭据');
 const source=await deliverySource(tx,h.orderId,h.blindBoxAllocationId,h.actualAt);
 ensure(h.vehicleId===source.vehicleId&&h.readingKm>=source.vehicle.mileageKm,409,'BLIND_BOX_HANDOVER_CHANGED','配车实车或里程已变化');
 await requireOnlineConfirmation(tx,h);
 await requireElectronicCustomerIdentity(tx,h.customerId);
 const allocation=await tx.vehicleAssignment.create({data:{orderId:h.orderId,customerId:h.customerId,vehicleId:source.vehicleId,
  deliveryHandoverId:h.id,startAt:h.actualAt,startReadingKm:h.readingKm}});
 const firstDay=shanghaiDay(h.actualAt);
 if(source.initial){
  ensure(!await tx.usageAccount.count({where:{orderId:h.orderId}}),409,'USAGE_EXISTS','本单已有服务月，请核对首次交付');
  const pricing=freezeUsagePricing(source.order.finalPlanSnapshot);
  await tx.usageAccount.create({data:{orderId:h.orderId,customerId:h.customerId,policyVersion:source.contract.ruleVersionId,
   pricingSnapshot:pricing,startedOn:new Date(firstDay),periods:{create:drawClockRows(source.reservation,h.id,h.actualAt,pricing).map((period,index)=>({
    ...period,orderId:h.orderId,...(index===0?{startReadingKm:h.readingKm}:{})}))}}});
 }else ensure(await tx.usageAccount.count({where:{orderId:h.orderId,customerId:h.customerId,policyVersion:source.contract.ruleVersionId}}),
  409,'USAGE_NOT_ACTIVE','无法匹配本次轮换的原服务月');
 if(source.continued)await reconnectMonth(tx,allocation,source.continued);
 await openSegments(tx,allocation);
 await tx.vehicleHold.update({where:{id:source.hold.id},data:{status:'CONSUMED',releasedAt:new Date()}});
 await tx.vehicle.update({where:{id:source.vehicleId},data:{status:'IN_USE',holdId:null,reservedOrderId:h.orderId,mileageKm:h.readingKm,revision:{increment:1}}});
 await tx.order.update({where:{id:h.orderId},data:{status:'ACTIVE',currentAssignmentId:allocation.id,vehicleId:source.vehicleId,
  confirmedMileageKm:h.readingKm,revision:{increment:1},...(source.initial?{serviceAnchor:{firstStartDay:firstDay,anchorDay:Number(firstDay.slice(-2)),ruleVersion:'V31'}}:{})}});
 const now=new Date();
 await archiveOnlineCompletion(tx,h,actorId,now);
 const done=await tx.handover.update({where:{id:h.id},data:{status:'COMPLETED',assignmentId:allocation.id,completedAt:now}});
 await reconcileBlindBoxHandover(tx,h.orderId,h.id,actorId,now);
 await audit(tx,actorId,'BLIND_BOX_ACTUAL_HANDOVER_COMPLETED','handovers',h.id,{allocationId:source.row.id,assignmentId:allocation.id});
 return done;
}
