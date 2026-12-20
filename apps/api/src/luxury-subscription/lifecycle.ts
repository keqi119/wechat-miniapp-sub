import {assertNoEffectiveCustomerBreach} from './breach-source';
import {mainCarSigningKind} from '../luxury-maincar/segmented-policy';
import {requireReturnConfirmationOrRecovery} from './recovery';
import {assertSubscriptionContinuationAllowed} from './termination-guard';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot,assertMainCarVehicle} from '../luxury-maincar/policy';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder,requireContractReady} from '../offline-documents/readiness';
import {requireCurrentStaff} from '../auth/staff-session';
import {buildElectronicLessorSnapshot} from '../electronic-documents/initial-terms';
import {initialDeliveryAvailable,supplyWindow} from '../luxury-maincar/model-supply';
import {actualLuxuryPeriod,snapshotLuxuryRevenueRule} from '../partners/luxury-authority';
import {currentPhysicalReceipt,requireReceiptMatchesHandover} from '../offline-documents/vehicle-receipt';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {openSegments} from '../vehicle-changes/assignments';
import {dateOnly} from '../billing/rules';
import {shanghaiDay} from '../usage/rules';
import {initializeSegmentUsage,completeSegmentUsageReturn} from '../usage/segmented';
import {readSubscriptionFinancials} from './finance';
import {cancelSegmentBills,refundUnstartedSegmentMonths} from './finance-cancellation';
import {monthlyResumeInput,monthlyPauseApprovalInput} from './types';
import {isMonthlyMainCar,monthlyTermMonths,prepaidMonthMs} from './monthly-policy';
import {isMonthlySubscription,monthlyReservation,monthlySource,monthlyPauseDecision,monthlySegmentEndAt} from './monthly-source';
import {issueMonthlyRent,monthlyRentAccounts,monthlyRentBills,settleMonthlyRentAtReturn} from './monthly-rent';
import {earliestSegmentDay} from './rules';
import {segmentRequestInput,segmentConfirmInput,segmentCancelInput,segmentAdminCancelInput,segmentReturnRequestInput,segmentReturnReasonInput} from './types';
import {annualExpiry,segmentCalendar,dayValue,startAt,validateSegmentReservation,isSegmentedOrder,chargedServiceMonths} from './rules';
import {subscriptionSource,assertSegmentSource,currentSegment,readSegmentFunding,readSubscriptionView} from './read';

function segmentSnapshot(subscription:any,start:string,months:number,extra:any={}){
 return {schema:'LUXURY_SERVICE_SEGMENT_V1',subscriptionSnapshotHash:subscription.snapshotHash,monthlyFeeAmount:subscription.monthlyFeeAmount,startDate:start,endDate:segmentCalendar(start,months).at(-1)!.endDayExclusive,months,...extra};
}
/** Only called by verified contract activation, never by a read endpoint or client timestamp. */
export async function initializeSubscription(tx:any,order:any,contractEffectiveAt:Date){
 ensure(isSegmentedOrder(order)&&order.contractMode==='ELECTRONIC',409,'SEGMENTED_CONTRACT_REQUIRED','须使用匹配的主驾分段三方合同');
 await lockOrder(tx,order.id);
 const main=assertMainCarSnapshot(order.finalPlanSnapshot.mainCarSnapshot) as any,existing=await tx.luxurySubscription.findUnique({where:{orderId:order.id}});
 ensure(contractEffectiveAt instanceof Date&&Number.isFinite(+contractEffectiveAt)&&+contractEffectiveAt<=Date.now()+300000,409,'CONTRACT_EFFECTIVE_DATE','须引用真实合同生效时间');
 if(existing){ensure(+existing.contractEffectiveAt===+contractEffectiveAt&&existing.snapshot.mainCarSnapshot.snapshotHash===main.snapshotHash,409,'SUBSCRIPTION_SOURCE_CHANGED','原合同生效锚点不可覆盖');return existing;}
 const monthly=isMonthlyMainCar(order);
 if(monthly)ensure(monthlyTermMonths(main.months)===order.finalPlanSnapshot.months&&order.finalPlanSnapshot.monthlyFeeAmount===main.monthlyFeeAmount,409,'MONTHLY_TERM');
 const validUntil=annualExpiry(contractEffectiveAt),snapshot={schema:'LUXURY_SUBSCRIPTION_V1',mainCarSnapshot:main,commercialHash:order.finalPlanSnapshot.commercialHash,contractEffectiveAt:contractEffectiveAt.toISOString(),validUntil:monthly?null:validUntil.toISOString()};
 const subscription=await tx.luxurySubscription.create({data:{orderId:order.id,customerId:order.customerId,status:'PAUSED',contractEffectiveAt,validUntil,monthlyFeeAmount:main.monthlyFeeAmount,minimumPaidMonths:3,availableMonths:main.months,depositRequiredAmount:main.depositAmount,snapshot,snapshotHash:canonicalHash(snapshot)}});
 const t=order.finalPlanSnapshot,start=dayValue(t.startDate);
 const expected=monthly?monthlyReservation(subscription,start,0,null):segmentSnapshot(subscription,start,t.months);
 const end=expected.endDate;
 ensure(+startAt(start)>=+startAt(shanghaiDay(contractEffectiveAt))&&(monthly||+startAt(end)<=+validUntil)&&t.months<=main.months,409,'SUBSCRIPTION_VALIDITY','首次启用须完整落在合同有效期内');
 const frozen={...expected,vehicleId:order.vehicleId,lessorSnapshot:t.lessorSnapshot,revenueRuleSnapshot:t.revenueRuleSnapshot,commercialTerms:t.commercialTerms,initial:true};
 const segment=await tx.luxuryServiceSegment.create({data:{subscriptionId:subscription.id,orderId:order.id,customerId:order.customerId,sequence:1,status:'CONFIRMED',requestedStartDate:dateOnly(start),startDate:dateOnly(start),endDate:dateOnly(end),months:t.months,vehicleId:order.vehicleId,snapshot:frozen,snapshotHash:canonicalHash(frozen),confirmedAt:contractEffectiveAt}});
 const bills=await tx.bill.findMany({where:{orderId:order.id,customerId:order.customerId,type:'SUBSCRIPTION'},orderBy:{sequence:'asc'}});
 ensure(bills.length===(monthly?1:t.months)&&bills.every((b:any,i:number)=>b.sequence===i+1&&b.amount===t.monthlyFeeAmount&&!b.luxurySegmentId),409,'SEGMENT_BILL_SOURCE','首次启用应收期数与已签方案不一致');
 await tx.bill.updateMany({where:{id:{in:bills.map((b:any)=>b.id)}},data:{luxurySegmentId:segment.id}});
 await audit(tx,'contract-effective','LUXURY_SUBSCRIPTION_STARTED','orders',order.id,{subscriptionId:subscription.id,segmentId:segment.id,snapshotHash:subscription.snapshotHash,contractEffectiveAt,validUntil},'SYSTEM');return subscription;
}

export async function requestSegment(tx:any,actor:any,orderId:string,raw:unknown){
 await lockOrder(tx,orderId);
 const {order,main,subscription:s}=await subscriptionSource(tx,orderId);
 ensure(actor.id===order.customerId&&actor.role==='CUSTOMER',404,'NOT_FOUND','订阅不存在');
 const monthly=isMonthlyMainCar(order),input=monthly?monthlyResumeInput.parse(raw):segmentRequestInput.parse(raw);
 return archiveCommand(tx,actor,'luxury-subscription:'+s.id,'REQUEST_SEGMENT',input,async()=>{
  await assertSubscriptionContinuationAllowed(tx,order);
  ensure(input.revision===s.revision,409,'REVISION_CONFLICT','订阅信息已变化，请刷新');
  const segments=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id},orderBy:{sequence:'asc'},...(isMonthlyMainCar(order)?{include:{responsibilitySettlement:true}}:{})});
  ensure(!segments.some((row:any)=>row.responsibilitySettlementRequired),409,'SEGMENT_RESPONSIBILITY_PENDING','前段责任与费用尚待核定，请先完成结算确认');
  let snapshot;
  if(monthly){
   const now=new Date(),{balance}=monthlySource(s,segments,now);
   ensure(!s.closedAt&&['PAUSED','FULFILLED'].includes(s.status)&&!order.currentAssignmentId&&
    (balance.canResume||balance.status==='NOT_STARTED')&&!segments.some((v:any)=>['REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(v.status)),
    409,'SEGMENT_NOT_PAUSED','请先完成暂停审批和实际收车，并核对是否有待办理的预约或余额到期');
   // A cancelled reservation is not a delivery. Keep the old notice period for existing contracts.
   if(balance.status==='NOT_STARTED'&&main.initialActivationRule==='AVAILABLE_WINDOW_V1'){
    ensure(input.requestedStartDate>=shanghaiDay(now),400,'SEGMENT_NOTICE','首次启用请选择今天或之后的日期');
    const ownerId=order.finalPlanSnapshot.lessorSnapshot?.ownerId;
    ensure(ownerId&&await initialDeliveryAvailable(tx,main,supplyWindow(input.requestedStartDate,now),undefined,ownerId,now),
     409,'MAINCAR_OFFER_UNAVAILABLE','所选日期暂无符合条件的可用档期或交付安排，请选择其他日期。');
   }else ensure(input.requestedStartDate>=earliestSegmentDay(now,!!main.segmentedPolicy?.scarceVehicle),400,'SEGMENT_NOTICE','普通车型提前3个工作日，稀缺车型提前7个自然日预约');
   snapshot=monthlyReservation(s,input.requestedStartDate,balance.usedMs,balance.validUntil);
  }else{
   const {months}=segmentRequestInput.parse(input);
   validateSegmentReservation(s,segments,input.requestedStartDate,months,new Date(),!!main.segmentedPolicy?.scarceVehicle);
   snapshot=segmentSnapshot(s,input.requestedStartDate,months);
  }
  const months=snapshot.months;
  await tx.luxuryServiceSegment.create({data:{subscriptionId:s.id,orderId,customerId:s.customerId,sequence:segments.length?segments.at(-1).sequence+1:1,status:'REQUESTED',requestedStartDate:dateOnly(input.requestedStartDate),startDate:dateOnly(snapshot.startDate),endDate:dateOnly(snapshot.endDate),months,snapshot,snapshotHash:canonicalHash(snapshot),createdBy:actor.id}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{revision:{increment:1}}});
  await audit(tx,actor.id,'REQUEST_SEGMENT','orders',orderId,{requestedStartDate:input.requestedStartDate,months},'CUSTOMER');return readSubscriptionView(tx,orderId);
 });
}
export async function confirmSegment(tx:any,actor:any,orderId:string,segmentId:string,raw:unknown){
 const input=segmentConfirmInput.parse(raw);await requireCurrentStaff(tx,actor,'luxury',true);await lockOrder(tx,orderId);
 const {order,main,subscription:s}=await subscriptionSource(tx,orderId);
 return archiveCommand(tx,actor,'luxury-segment:'+segmentId,'CONFIRM',input,async()=>{
  await assertSubscriptionContinuationAllowed(tx,order);
  const segment=await tx.luxuryServiceSegment.findFirst({where:{id:segmentId,orderId,customerId:s.customerId}});assertSegmentSource(segment,s);
  ensure(segment.status==='REQUESTED'&&segment.revision===input.revision,409,'REVISION_CONFLICT','预约已处理或版本变化');
  ensure(!s.closedAt&&s.validUntil>new Date()&&['PAUSED','FULFILLED'].includes(s.status)&&!order.currentAssignmentId,409,'SEGMENT_NOT_PAUSED','请先完成当前用车段还车');
  ensure(dayValue(segment.startDate)>=shanghaiDay(new Date()),409,'SEGMENT_START_PASSED','预约开始日期已过，请重新预约');
  ensure(!await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}),409,'ORDER_CHANGE_PENDING','本单变更尚未完成');
  await requireContractReady(tx,orderId,'DELIVERY');
  await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${input.vehicleId} FOR UPDATE`;
  const vehicle=await tx.vehicle.findUnique({where:{id:input.vehicleId},include:{conditionAssessment:true,modelDefinition:true}});
  assertMainCarVehicle(main,vehicle,false);
  ensure(vehicle.revision===input.vehicleRevision&&vehicle.status==='PUBLISHED'&&vehicle.catalogPublished&&!vehicle.reservedOrderId&&!vehicle.holdId,409,'VEHICLE_UNAVAILABLE','车辆已被占用、未上架或资料版本变化');
  await requireVehicleUnrestricted(tx,vehicle.id,'ALLOCATION');
  const range={startDate:dayValue(segment.startDate),endDate:new Date(+segment.endDate-86400000).toISOString().slice(0,10)},lessor=await buildElectronicLessorSnapshot(tx,vehicle.id,range,mainCarSigningKind(main) as any,isMonthlyMainCar(order)?actualLuxuryPeriod(startAt(range.startDate),segment.snapshot):undefined);
  ensure(lessor.ownerId===order.finalPlanSnapshot.lessorSnapshot.ownerId,409,'SEGMENT_LESSOR_CHANGED','重新启用须由原实际出租方履约；跨主体须先办理合同变更');
  const revenueRuleSnapshot=await snapshotLuxuryRevenueRule(tx,lessor.ownerId,vehicle.id,lessor.leaseRange,lessor);
  const monthly=isMonthlyMainCar(order);
  const frozen={...segment.snapshot,vehicleId:vehicle.id,lessorSnapshot:lessor,revenueRuleSnapshot,vehicleIdentity:`${vehicle.title}；VIN：${vehicle.vin}；车牌：${vehicle.plateNumber||'待确认'}`};
  const finance=await readSubscriptionFinancials(tx,s),deposits=await tx.bill.findMany({where:{orderId,type:'DEPOSIT'},include:{payments:{include:{refunds:true}}}});
  ensure(!deposits.some((b:any)=>b.payments.some((p:any)=>p.refunds.some((r:any)=>['PENDING_APPROVAL','PROCESSING'].includes(r.status)))),409,'DEPOSIT_REFUND_PENDING','押金退款正在办理，请完成后重新核定');
  if(monthly){
   const rows=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id},orderBy:{sequence:'asc'},include:{responsibilitySettlement:true}});
   const now=new Date(),{balance}=monthlySource(s,rows,now);
   ensure(balance.canResume||balance.status==='NOT_STARTED',409,'SEGMENT_NOT_PAUSED');
   if(balance.status==='NOT_STARTED'&&main.initialActivationRule==='AVAILABLE_WINDOW_V1'){
    ensure(await initialDeliveryAvailable(tx,main,supplyWindow(range.startDate,now),vehicle.id,lessor.ownerId,now),
     409,'VEHICLE_UNAVAILABLE','待交付车辆档期或交付条件已变化，请重新核对。');
   }
   const {live,nextSequence}=monthlyRentAccounts(s,await monthlyRentBills(tx,s));
   if(live.length*prepaidMonthMs<=balance.usedMs){
    ensure(live.length*prepaidMonthMs===balance.usedMs,409,'MONTHLY_RENT_SOURCE','已有用车月待核账');
    await issueMonthlyRent(tx,s,{month:live.length+1,segmentId:segment.id,sequence:nextSequence,dueAt:startAt(range.startDate)});
   }
  }else{
  const prior=await tx.bill.aggregate({where:{orderId,type:'SUBSCRIPTION'},_max:{sequence:true}}),rows=segmentCalendar(range.startDate,segment.months);
  for(const row of rows)await tx.bill.create({data:{orderId,customerId:s.customerId,luxurySegmentId:segment.id,type:'SUBSCRIPTION',sequence:(prior._max.sequence??0)+row.index,amount:s.monthlyFeeAmount,dueDate:dateOnly(range.startDate),description:`第${segment.sequence}次启用·第${row.index}服务月（${row.startDay}至${row.endDayExclusive}）`}});
  }
  if(finance.depositAvailableAmount<s.depositRequiredAmount){const open=deposits.filter((b:any)=>!['PAID','CANCELLED'].includes(b.status));ensure(!open.length,409,'DEPOSIT_BILL_PENDING','请先处理已有押金账单');await tx.bill.create({data:{orderId,customerId:s.customerId,type:'DEPOSIT',sequence:Math.max(0,...deposits.map((b:any)=>b.sequence))+1,amount:s.depositRequiredAmount-finance.depositAvailableAmount,dueDate:dateOnly(range.startDate),description:'重新启用补足两个锁定月费保证金'}});}
  await tx.luxuryServiceSegment.update({where:{id:segmentId},data:{status:'CONFIRMED',revision:{increment:1},vehicleId:vehicle.id,snapshot:frozen,snapshotHash:canonicalHash(frozen),confirmedBy:actor.id,confirmedAt:new Date()}});
  await tx.vehicle.update({where:{id:vehicle.id},data:{status:'RESERVED',reservedOrderId:orderId,revision:{increment:1}}});
  await tx.order.update({where:{id:orderId},data:{status:'AWAITING_PAYMENT',vehicleId:vehicle.id,confirmedMileageKm:vehicle.mileageKm,revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{revision:{increment:1}}});
  if(monthly)await (await import('../orders/readiness')).advanceToHandover(tx,orderId);
  await notify(tx,s.customerId,'启用预约已确认',monthly?'本次用车接续已付时长，请核对车辆及待付账单。':'请在本次用车详情核对车辆和账单，完成本段费用及保证金后办理交车。','orders',orderId);
  await audit(tx,actor.id,'CONFIRM_SEGMENT','orders',orderId,{segmentId,snapshotHash:canonicalHash(frozen),vehicleId:vehicle.id});return readSubscriptionView(tx,orderId,true);
 });
}
export async function cancelSegment(tx:any,actor:any,orderId:string,segmentId:string,raw:unknown,admin=false){
 const input=admin?segmentAdminCancelInput.parse(raw):segmentCancelInput.parse(raw);if(admin)await requireCurrentStaff(tx,actor,'luxury',true);await lockOrder(tx,orderId);
 const {order,subscription:s}=await subscriptionSource(tx,orderId);ensure(admin||actor.id===s.customerId&&actor.role==='CUSTOMER',404,'NOT_FOUND','订阅不存在');
 return archiveCommand(tx,actor,'luxury-segment:'+segmentId,admin?'ADMIN_CANCEL':'CANCEL',input,async()=>{
  const segment=await tx.luxuryServiceSegment.findFirst({where:{id:segmentId,orderId,customerId:s.customerId}});assertSegmentSource(segment,s);
  ensure(['REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(segment.status)&&segment.revision===input.revision,409,'REVISION_CONFLICT','预约已变化或已交车');
  ensure(!await tx.handover.count({where:{luxurySegmentId:segmentId,status:{notIn:['SUPERSEDED']}}}),409,'SEGMENT_HANDOVER_PENDING','已有交接证据，请先核对处理后取消');
  const requestOnly=!admin&&segment.status!=='REQUESTED';
  if(!requestOnly){
   if(admin&&segment.status!=='REQUESTED'&&isMonthlyMainCar(order)){
    await (await import('../maincar-orders/delivery')).cancelPendingResumption(tx,order,segment,actor.id);
   }
   await cancelSegmentBills(tx,order,segment,actor.id,admin?input:{costAmount:0,evidenceFileIds:[]});
   if(segment.vehicleId){await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${segment.vehicleId} FOR UPDATE`;const vehicle=await tx.vehicle.findUnique({where:{id:segment.vehicleId}});ensure(vehicle?.reservedOrderId===orderId&&vehicle.status==='RESERVED',409,'VEHICLE_OWNERSHIP','预约车辆状态已变化');await tx.vehicle.update({where:{id:vehicle.id},data:{reservedOrderId:null,status:'UNPUBLISHED',revision:{increment:1}}});}
   if(segment.status!=='REQUESTED'){const last=await tx.vehicleAssignment.findFirst({where:{orderId,customerId:s.customerId},orderBy:{startAt:'desc'}});await tx.order.update({where:{id:orderId},data:{status:'ACTIVE',vehicleId:last?.vehicleId??order.finalPlanSnapshot.lessorSnapshot.vehicleId,confirmedMileageKm:last?.endReadingKm??order.confirmedMileageKm,revision:{increment:1}}});}
  }
  await tx.luxuryServiceSegment.update({where:{id:segmentId},data:{status:requestOnly?'CANCEL_REQUESTED':'CANCELLED',cancellationReason:input.reason,revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{revision:{increment:1}}});
  await audit(tx,actor.id,requestOnly?'REQUEST_SEGMENT_CANCEL':'CANCEL_SEGMENT','orders',orderId,{segmentId,reason:input.reason},admin?'ADMIN':'CUSTOMER');return readSubscriptionView(tx,orderId,admin);
 });
}

/** Called after the existing identity/signature/evidence guards within the handover transaction. */
export async function activateSegmentDelivery(tx:any,order:any,event:any){
 await lockOrder(tx,order.id);const {subscription:s}=await subscriptionSource(tx,order.id),segment=await currentSegment(tx,order.id,'DELIVERY');assertSegmentSource(segment,s);
 await assertSubscriptionContinuationAllowed(tx,order);
 const monthly=isMonthlyMainCar(order),initial=monthly&&segment.snapshot.validUntil===null;
 const validUntil=initial?annualExpiry(event.actualAt):s.validUntil;
 ensure(segment.status==='CONFIRMED'&&event.luxurySegmentId===segment.id&&event.type==='DELIVERY'&&!event.changeId&&event.orderId===order.id&&event.customerId===s.customerId&&event.vehicleId===segment.vehicleId&&event.actualAt&&+event.actualAt<=Date.now()+300000&&shanghaiDay(event.actualAt)===dayValue(segment.startDate)&&+event.actualAt>=+s.contractEffectiveAt&&+event.actualAt<+validUntil&&!order.currentAssignmentId,409,'SEGMENT_DELIVERY_SOURCE','本次实际交车须匹配已确认预约、车辆和有效日期');
 ensure((await readSegmentFunding(tx,order,segment)).ready,409,'SEGMENT_FUNDING_REQUIRED',monthly?'须预付当期租金并补足保证金':'须付清本段全部月份费用并补足保证金');
 ensure(!await tx.vehicleAssignment.count({where:{orderId:order.id,status:'ACTIVE'}}),409,'SEGMENT_VEHICLE_OVERLAP','本单仍有未归还车辆');
 await initializeSegmentUsage(tx,order,monthly?{...segment,validUntil}:segment,{...event,luxurySegmentId:segment.id});
 await tx.handover.update({where:{id:event.id},data:{luxurySegmentId:segment.id}});
 await tx.luxuryServiceSegment.update({where:{id:segment.id},data:{status:'ACTIVE',actualDeliveryAt:event.actualAt,deliveryHandoverId:event.id,revision:{increment:1}}});
 await tx.luxurySubscription.update({where:{id:s.id},data:{status:'ACTIVE',...(initial?{validUntil}:{}),revision:{increment:1}}});
 // Retain original service anchor for historical evidence; later segments have their own anchors.
 if(!order.serviceAnchor)await tx.order.update({where:{id:order.id},data:{serviceAnchor:{firstStartDay:dayValue(segment.startDate),anchorDay:Number(dayValue(segment.startDate).slice(-2)),ruleVersion:'V31'}}});
 return segment;
}
export async function finishSegmentDelivery(tx:any,order:any,event:any){
 const segment=await tx.luxuryServiceSegment.findFirst({where:{orderId:order.id,deliveryHandoverId:event.id,status:'ACTIVE'}});ensure(segment,409,'SEGMENT_DELIVERY_SOURCE','本次交付未建立用车段');
 const assignment=await tx.vehicleAssignment.create({data:{orderId:order.id,customerId:order.customerId,vehicleId:event.vehicleId,deliveryHandoverId:event.id,startAt:event.actualAt,startReadingKm:event.readingKm}});
 await tx.handover.update({where:{id:event.id},data:{assignmentId:assignment.id}});await tx.order.update({where:{id:order.id},data:{currentAssignmentId:assignment.id,revision:{increment:1}}});await openSegments(tx,assignment);return assignment;
}
export async function completeSegmentReturn(tx:any,order:any,event:any,forcedReason?:'CUSTOMER_BREACH'){
 const {subscription:s}=await subscriptionSource(tx,order.id),segment=await currentSegment(tx,order.id,'RETURN');assertSegmentSource(segment,s);
 if(!forcedReason)await assertNoEffectiveCustomerBreach(tx,order);
 ensure(event.type==='RETURN'&&event.luxurySegmentId===segment.id&&event.orderId===order.id&&event.customerId===s.customerId&&event.actualAt&&segment.actualDeliveryAt&&+event.actualAt>=+segment.actualDeliveryAt&&+event.actualAt<=Date.now()+300000,409,'SEGMENT_RETURN_SOURCE','须引用本段真实还车事实');
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:order.currentAssignmentId,orderId:order.id,customerId:order.customerId,vehicleId:event.vehicleId,status:'ACTIVE'}});ensure(assignment&&event.readingKm>=assignment.startReadingKm,409,'SEGMENT_RETURN_SOURCE','还车车辆或读数与本段实际分配不符');
 const receipt=await currentPhysicalReceipt(tx,order.id,segment.id);
 ensure(receipt?.factHash&&receipt.handoverId===event.id&&receipt.assignmentId===assignment.id&&receipt.vehicleId===event.vehicleId,409,'RETURN_CUSTODY_REQUIRED','请先按本段实际交接版本记录车辆接收');
 const latestReceipt=await tx.vehicleReceiptEvent.findFirst({where:{handoverId:event.id},orderBy:{revision:'desc'}});
 ensure(latestReceipt?.id===receipt.id&&receipt.sourceSnapshot?.handoverRevision===event.revision&&receipt.sourceSnapshot?.manifestHash===event.manifestHash,409,'PHYSICAL_RECEIPT_MISMATCH','收车事实正在修订或与本版交接不一致，请先核验');
 requireReceiptMatchesHandover(receipt,event);
 if(forcedReason)ensure(!!await requireReturnConfirmationOrRecovery(tx,event),409,'RECOVERY_REVIEW_REQUIRED');
 const monthly=isMonthlyMainCar(order),dueAt=monthly?monthlySegmentEndAt(segment,s.validUntil):startAt(dayValue(segment.endDate));
 const reason=forcedReason??segmentReturnReasonInput.parse(event.segmentReturnReason??(+event.actualAt>=+dueAt?'NORMAL_SEGMENT_END':undefined));
 ensure(reason!=='NORMAL_SEGMENT_END'||+event.actualAt>=+dueAt,409,'SEGMENT_RETURN_REASON','提前归还须明确责任原因');
 if(monthly&&reason==='CUSTOMER_VOLUNTARY'&&+event.actualAt<+dueAt){
  ensure(segment.returnRequestedAt&&segment.pauseApprovedBy&&segment.pauseApprovedAt&&+segment.pauseApprovedAt<=+event.actualAt,
   409,'MONTHLY_PAUSE_APPROVAL_REQUIRED','客户需先申请暂停，平台审批同意并实际收车后才可暂停计时');
 }
 if(monthly)await settleMonthlyRentAtReturn(tx,order,s,segment,event.actualAt);
 const returned=await completeSegmentUsageReturn(tx,order,segment,{...event,luxurySegmentId:segment.id,assignmentId:assignment.id,segmentReturnReason:reason});
 await tx.vehicleAssignment.update({where:{id:assignment.id},data:{status:'CLOSED',endAt:event.actualAt,endReadingKm:event.readingKm,returnHandoverId:event.id}});
 const chargedMonths=returned.chargedMonths??chargedServiceMonths(segmentCalendar(dayValue(segment.startDate),segment.months),event.actualAt);
 if(!monthly&&['CUSTOMER_VOLUNTARY','CUSTOMER_BREACH'].includes(reason))await refundUnstartedSegmentMonths(tx,order,{...segment,actualReturnAt:event.actualAt},'actual-return',chargedMonths);
 await tx.handover.update({where:{id:event.id},data:{luxurySegmentId:segment.id,assignmentId:assignment.id}});
 await tx.luxuryServiceSegment.update({where:{id:segment.id},data:{status:'RETURNED',actualReturnAt:event.actualAt,returnHandoverId:event.id,chargedMonths,responsibilitySettlementRequired:['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(reason),revision:{increment:1}}});
 await tx.order.update({where:{id:order.id},data:{status:'ACTIVE',currentAssignmentId:null,revision:{increment:1}}});
 await tx.luxurySubscription.update({where:{id:s.id},data:{status:'PAUSED',revision:{increment:1}}});
 await audit(tx,'actual-return','LUXURY_SEGMENT_RETURNED','orders',order.id,{segmentId:segment.id,handoverId:event.id,chargedMonths,annualQualificationRetained:true},'SYSTEM');return segment;
}

export async function approveMonthlyPause(tx:any,actor:any,orderId:string,segmentId:string,raw:unknown){
 const input=monthlyPauseApprovalInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);await lockOrder(tx,orderId);
 const {order,subscription:s}=await subscriptionSource(tx,orderId);
 ensure(isMonthlyMainCar(order),409,'MONTHLY_POLICY_REQUIRED','本单按原签约用车段规则办理');
 return archiveCommand(tx,actor,'luxury-segment:'+segmentId,'APPROVE_PAUSE',input,async()=>{
  await assertSubscriptionContinuationAllowed(tx,order);
  const segment=await tx.luxuryServiceSegment.findFirst({where:{id:segmentId,orderId,customerId:s.customerId}});assertSegmentSource(segment,s);
  const now=new Date(),decision=monthlyPauseDecision(segment,input.revision,actor.id,now);
  ensure(!s.closedAt&&s.status==='ACTIVE'&&order.currentAssignmentId&&+monthlySegmentEndAt(segment,s.validUntil)>+now&&
   !await currentPhysicalReceipt(tx,orderId,segmentId),409,'MONTHLY_PAUSE_REQUEST','请先核对车辆在用状态及本段实际收车记录');
  await tx.luxuryServiceSegment.update({where:{id:segmentId,revision:input.revision},data:{...decision,revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{revision:{increment:1}}});
  await audit(tx,actor.id,'APPROVE_MONTHLY_PAUSE','orders',orderId,{segmentId,revision:input.revision,returnRequestedAt:segment.returnRequestedAt,requestedReturnDate:segment.requestedReturnDate,...decision});
  await notify(tx,s.customerId,'暂停申请已通过','请按约定办理还车。平台实际收车后暂停计时，未使用时长可在有效期内继续使用。','orders',orderId);
  return readSubscriptionView(tx,orderId,true);
 });
}

export async function requestSegmentReturn(tx:any,actor:any,orderId:string,segmentId:string,raw:unknown){
 const input=segmentReturnRequestInput.parse(raw);await lockOrder(tx,orderId);const {subscription:s}=await subscriptionSource(tx,orderId);
 ensure(actor.id===s.customerId&&actor.role==='CUSTOMER',404,'NOT_FOUND','订阅不存在');
 return archiveCommand(tx,actor,'luxury-segment:'+segmentId,'REQUEST_RETURN',input,async()=>{
  const segment=await tx.luxuryServiceSegment.findFirst({where:{id:segmentId,orderId,customerId:s.customerId}});assertSegmentSource(segment,s);
  ensure(segment.status==='ACTIVE'&&segment.revision===input.revision,409,'REVISION_CONFLICT','本段已变化或当前未在用车');
  if(isMonthlySubscription(s)){
   ensure(!segment.pauseApprovedAt&&!segment.actualReturnAt&&segment.actualDeliveryAt<=new Date(),409,'MONTHLY_PAUSE_REQUEST','暂停已审批或实车状态已变化');
   ensure(!await currentPhysicalReceipt(tx,orderId,segment.id),409,'MONTHLY_PAUSE_REQUEST','已记录实车收回，请核对交接记录');
  }
  ensure(input.requestedReturnDate>=shanghaiDay(new Date())&&input.requestedReturnDate>=dayValue(segment.startDate),400,'SEGMENT_RETURN_DATE','请选择今日或将来的实际归还日期');
  await tx.luxuryServiceSegment.update({where:{id:segment.id},data:{requestedReturnDate:dateOnly(input.requestedReturnDate),returnRequestReason:input.reason,returnRequestedAt:new Date(),revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{revision:{increment:1}}});await audit(tx,actor.id,'REQUEST_SEGMENT_RETURN','orders',orderId,{segmentId,requestedReturnDate:input.requestedReturnDate,reason:input.reason},'CUSTOMER');
  return readSubscriptionView(tx,orderId);
 });
}
