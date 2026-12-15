import type {Handover,Prisma} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {lockOrder} from '../offline-documents/readiness';
import {receiptFactHash} from '../offline-documents/return-receipt-review';
import {archiveOnlineCompletion,freezeOnlineRecord,requireOnlineConfirmation} from '../operations/online-handover';
import {openSegments} from '../vehicle-changes/assignments';
import {closeAssignment} from '../vehicle-changes/handovers';
import {designationLabels} from './designation-document-kinds';
import {transferFact,vehicleFor} from './designation-transfer-facts';
import {transferCommand,transferLabel,validTransfer,type Leg} from './designation-transfer-policy';
import {lockedTransferVehicle,transferSource} from './designation-transfer-source';
import {flexRule} from './flex-policy';
import {fundedDelivery,reconnectMonth} from './flex-month';
import {originalFiles} from './physical-handover';

type Tx=Prisma.TransactionClient;
export async function transferView(tx:Tx,orderId:string,id:string,staff:boolean,now=new Date()){
 await lockOrder(tx,orderId);
 const s=await transferSource(tx,orderId,id,now),{v,active}=s;
 const steps=active.map(({leg,handover:h})=>{
  const car=vehicleFor(v,leg as Leg);
  return {leg,status:h.status,actualAt:h.actualAt,readingKm:h.readingKm,handoverId:h.id,revision:h.revision,
   plate:car.plate,model:car.model,...(staff&&h.status==='OBJECTION_SUBMITTED'?{objection:h.responseReason}:{})};
 });
 const pending=s.nextLeg==='ORIGINAL_RETURN'&&v.stage!=='BOOKED';
 const nextLeg=pending?null:s.nextLeg;
 const next=nextLeg?vehicleFor(v,nextLeg):null;
 const pause=await (await import('./designation-pause')).exchangePause(tx,s);
 const recoverable=!pause.pausedAt&&s.original.returnPlan.kind!=='END_SEGMENT'&&active[1]?.handover.status==='COMPLETED';
 const recovery=recoverable?await tx.luxuryBlindBoxAllocation.findFirst({where:{orderId,contractId:v.d.contractId,customerId:v.d.customerId,
  appId:v.d.appId,sourceKey:'recovery:'+s.custody.id},select:{id:true,status:true,startsAt:true,endsAt:true}}):null;
 const canPrepareReturn=staff&&!pause.pauseAt&&recoverable&&!recovery&&v.d.status==='CONFIRMED'&&now<s.custody.segmentEndAt;
 return {orderId,designationId:id,nextLeg,steps,...pause,startsAt:v.d.startsAt,endsAt:v.d.endsAt,returnKind:s.original.returnPlan.kind,
  ...(recovery?{recovery}:{}),pendingCancellation:pending,...(staff?{canPrepareReturn,version:s.version,nextVehicle:next&&{plate:next.plate,vin:next.vin,model:next.model,year:next.year,lessorName:next.lessorName},
   location:nextLeg==='DESIGNATED_RETURN'?v.request.returnLocation:v.request.outboundLocation}:{})};
}

export async function registerTransfer(tx:Tx,orderId:string,id:string,actor:string,raw:unknown,now=new Date()){
 const input=transferCommand.parse(raw),{leg,fileIds,readingKm,idempotencyKey}=input;
 const actualAt=new Date(input.actualAt);
 await lockOrder(tx,orderId);
 const commandHash=canonicalHash({orderId,designationId:id,input,actor});
 const old=await tx.luxuryBlindBoxDesignationTransfer.findUnique({where:{orderId_idempotencyKey:{orderId,idempotencyKey}},include:{handover:true}});
 if(old){
  ensure(old.commandHash===commandHash&&old.createdBy===actor,409,'IDEMPOTENCY_CONFLICT','本次提交内容已变化，请重新核对');
  return {id:old.handoverId,status:old.handover.status};
 }
 const s=await transferSource(tx,orderId,id,now),{v,active}=s;
 const previous=active.at(-1)?.handover;
 const correction=previous?.status==='OBJECTION_SUBMITTED'?previous:null;
 validTransfer(input.version===s.version&&s.nextLeg===leg&&input.previousRevision===correction?.revision);
 const {vehicle,assignment}=await lockedTransferVehicle(tx,s,leg,actualAt,readingKm,now);
 const proof=await originalFiles(tx,actor,orderId,fileIds);
 ensure(!await tx.handover.count({where:{orderId,fileIds:{hasSome:fileIds},...(correction?{id:{not:correction.id}}:{})}}),
  409,'BLIND_BOX_TRANSFER_EVIDENCE','请上传本次交接的现场凭据，不能复用其他交接照片');
 const {d,checkout,f}=v,customerId=d.customerId,car=vehicleFor(v,leg),delivery=leg==='DESIGNATED_DELIVERY';
 const checklist=[{label:'交接类型',value:transferLabel[leg]},{label:'车型年款',value:car.model+' · '+car.year+' 款'},
  {label:'实车 VIN',value:car.vin},{label:'号牌',value:car.plate},{label:'实际出租方',value:car.lessorName},
  {label:'交接地点',value:input.location},{label:'已核实权限的交接人',value:input.agent},
  {label:'能源',value:input.energy},{label:'内外观、功能与损伤',value:input.inspection},
  {label:'钥匙、证件与附件',value:input.accessories},{label:'交接意见及待查事项',value:input.opinion},
  ...v.s.proof.map(p=>({label:designationLabels[p.kind].code+' 档案版本',value:p.versionId}))];
 if(delivery)checklist.push({label:'驾驶资格',value:'交付前已核对'},{label:'保险资料接收时间',value:f.receivedAt});
 const data={orderId,customerId,vehicleId:vehicle.id,actualAt,readingKm,executionMode:'ELECTRONIC',fileIds,checklist};
 let h:Handover;
 if(delivery){
  if(correction)await tx.handover.update({where:{id:correction.id,status:'OBJECTION_SUBMITTED'},data:{status:'SUPERSEDED'}});
  const draft=await tx.handover.create({data:{...data,type:'SWAP_DELIVERY',confirmationMode:'ONLINE_RECORD',manifestHash:canonicalHash(data),
   ...(correction?{previousHandoverId:correction.id,revision:correction.revision+1,resolutionNote:input.opinion,resolvedBy:actor}:{})}});
  const {onlineRecordSnapshot:base}=await freezeOnlineRecord(tx,draft,actor);
  const snapshot={...base,parties:{...base.parties,lessor:{id:car.lessorId,name:car.lessorName}}};
  h=await tx.handover.update({where:{id:draft.id},data:{status:'PUBLISHED',onlineRecordSnapshot:snapshot,manifestHash:canonicalHash(snapshot)}});
 }else{
  validTransfer(assignment);
  const receipt={...data,type:'RETURN',assignmentId:assignment.id,confirmationMode:'PHYSICAL_RECEIPT'};
  h=await tx.handover.create({data:{...receipt,status:'COMPLETED',completedAt:now,manifestHash:canonicalHash(receipt)}});
 }
 const fact=transferFact(v,leg,h,proof,actor,commandHash,now,s.previous),sourceHash=canonicalHash(fact);
 await tx.luxuryBlindBoxDesignationTransfer.create({data:{orderId,customerId,leg,handoverId:h.id,checkoutId:checkout.id,
  revision:h.revision,source:fact as Prisma.InputJsonValue,sourceHash,createdBy:actor,createdAt:now,idempotencyKey,commandHash}});
 if(assignment){
  const receipt={orderId,vehicleId:vehicle.id,assignmentId:assignment.id,handoverId:h.id,receivedAt:actualAt,readingKm,
   storageLocation:input.location,evidenceFileIds:fileIds,evidenceSnapshot:proof,sourceSnapshot:{checkoutId:checkout.id,sourceHash,manifestHash:h.manifestHash},
   revision:1,createdBy:actor,idempotencyKey:'r4-designation-return:'+h.id,requestHash:commandHash};
  const event=await tx.vehicleReceiptEvent.create({data:{...receipt,factHash:receiptFactHash(receipt)}});
  await closeAssignment(tx,assignment,h);
  await tx.vehicle.update({where:{id:vehicle.id},data:{status:vehicle.catalogPublished?'PUBLISHED':'UNPUBLISHED',revision:{increment:1}}});
  await tx.order.update({where:{id:orderId},data:{confirmedMileageKm:readingKm,revision:{increment:1}}});
  if(leg==='ORIGINAL_RETURN'){
   await tx.luxuryBlindBoxCustody.update({where:{id:d.custodyId,AND:[{returnHandoverId:null}]},data:{
    returnHandoverId:h.id,returnKind:'EXCHANGE_RETURN',returnedAt:actualAt,receiptEventId:event.id}});
  }else{
   const reason=f.ruleVersionId===flexRule?
    await (await import('./designation-pause')).receiveDesignatedCar(tx,s,{id:event.id,proof:h.id,receivedAt:+actualAt},actor,now):
    s.original.returnPlan.kind==='END_SEGMENT'?'本段结束，指定车已实际收回':null;
   if(reason)await (await import('./designation-pause')).completeExchange(tx,s,actor,now,reason);
  }
 }
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_TRANSFER','handovers',h.id,{designationId:id,leg,sourceHash});
 await notify(tx,customerId,delivery?'请核对指定车交付凭据':'已登记实物收车',delivery?'请核对交付记录和现场凭据，可确认或提出异议。':
  '请查看本次收车时间、里程和凭据。费用另行结算。','handovers',h.id);
 return {id:h.id,status:h.status};
}

export async function completeDesignationDelivery(tx:Tx,h:Handover,actor:string,now=new Date()){
 const {orderId,customerId}=h;
 const link=await tx.luxuryBlindBoxDesignationTransfer.findUnique({where:{handoverId:h.id},include:{checkout:{include:{offer:true}}}});
 ensure(link?.leg==='DESIGNATED_DELIVERY'&&h.actualAt&&h.status==='CUSTOMER_CONFIRMED'&&h.vehicleId,
  409,'BLIND_BOX_HANDOVER_REQUIRED','须先由客户确认当前指定车交付记录');
 const s=await transferSource(tx,orderId,link.checkout.offer.designationId,now);
 validTransfer(s.active.at(-1)?.handoverId===h.id);
 if(process.env.LUXURY_POINTS_ACCRUAL_ENABLED==='true')
  await tx.$queryRaw`SELECT "customerId" FROM "LuxuryPointsAccount" WHERE "customerId"=${customerId} FOR UPDATE`;
 const {hold,vehicle}=await lockedTransferVehicle(tx,s,'DESIGNATED_DELIVERY',h.actualAt,h.readingKm,now);
 validTransfer(hold&&vehicle.id===h.vehicleId);
 await requireOnlineConfirmation(tx,h);
 await requireElectronicCustomerIdentity(tx,customerId);
 validTransfer(await tx.usageAccount.count({where:{orderId,customerId}}));
 const continued=s.v.f.ruleVersionId===flexRule?await fundedDelivery(tx,orderId,h.actualAt):null;
 const a=await tx.vehicleAssignment.create({data:{orderId,customerId,vehicleId:h.vehicleId,deliveryHandoverId:h.id,
  startAt:h.actualAt,startReadingKm:h.readingKm}});
 if(continued)await reconnectMonth(tx,a,continued);
 await openSegments(tx,a);
 await tx.vehicleHold.update({where:{id:hold.holdId,status:'HELD',capacityRole:'OUTBOUND'},data:{status:'CONSUMED',releasedAt:now}});
 await tx.vehicle.update({where:{id:h.vehicleId,holdId:hold.holdId},data:{status:'IN_USE',holdId:null,reservedOrderId:orderId,
  mileageKm:h.readingKm,revision:{increment:1}}});
 await tx.order.update({where:{id:orderId,AND:[{currentAssignmentId:null}]},data:{vehicleId:h.vehicleId,currentAssignmentId:a.id,
  confirmedMileageKm:h.readingKm,revision:{increment:1}}});
 await archiveOnlineCompletion(tx,h,actor,now);
 const result=await tx.handover.update({where:{id:h.id,status:'CUSTOMER_CONFIRMED'},data:{status:'COMPLETED',completedAt:now,assignmentId:a.id}});
 if(process.env.LUXURY_POINTS_ACCRUAL_ENABLED==='true'){
  const {recordDesignationDeliveryPoints}=await import('../luxury-points/designation-posting');
  await recordDesignationDeliveryPoints(tx,s.v,h.id,now);
 }
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_DELIVERED','handovers',h.id,{assignmentId:a.id,sourceHash:link.sourceHash});
 return result;
}
