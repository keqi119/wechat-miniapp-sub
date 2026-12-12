import {requireOnlineConfirmation} from '../operations/online-handover';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {readServiceStage} from '../order-service-stages/readiness';
import {servicePeriods,remainingRentCents} from '../service-calendar/rules';
import {currentPhysicalReceipt} from '../offline-documents/vehicle-receipt';
import {currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import {requireElectronicSwapAgreement} from '../vehicle-changes/electronic-archive';
import {cancellation04Source} from './cancellation04-source';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {isMonthlyMainCar,monthlyBillingPolicy} from '../luxury-subscription/monthly-policy';
import {monthlyTerminationRent} from '../luxury-subscription/monthly-termination';
import {shanghaiDay} from '../usage/rules';
import {subscriptionSource,assertSegmentSource} from '../luxury-subscription/read';

export function segmentedRemainingRent(fee:number,minimumMonths:number,months:{startDate:string;endDate:string;stopAt:string;priorCompletedPause?:boolean}[]){
 ensure(Number.isSafeInteger(fee)&&fee>0&&minimumMonths===3,409,'TERMINATION_PRICE_SOURCE');
 let performed=0;
 for(const p of months){const start=Date.parse(p.startDate+'T00:00:00+08:00'),end=Date.parse(p.endDate+'T00:00:00+08:00'),stop=Date.parse(p.stopAt);ensure(Number.isFinite(stop)&&end>start,409,'TERMINATION_PERIOD_SOURCE');performed+=p.priorCompletedPause?fee:fee-remainingRentCents([{index:1,startDay:p.startDate,endDayExclusive:p.endDate}],[fee],new Date(Math.max(start,Math.min(end,stop))));}
 return Math.max(0,fee*minimumMonths-performed);
}
export type SegmentReceiptCorrectionPin={eventId:string;factHash:string;handoverId:string};
/** A proposed physical correction changes its own segment only. It does not
 * rewrite the segment or make the recalculated money customer-confirmed. */
export function segmentedReceiptCorrectionSource(order:any,segments:any[],receivedAt:Date,event:any,prior:any,handover:any,assignment:any,latest:any){
 const predecessor=event?.sourceSnapshot?.effectivePredecessorId??event?.previousEventId;
 ensure(event&&prior&&handover&&assignment&&latest?.id===event.id&&event.id!==prior.id&&event.previousEventId&&predecessor===prior.id&&prior.isCurrent&&!event.isCurrent,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 ensure(!order.currentAssignmentId&&event.orderId===order.id&&prior.orderId===order.id&&handover.orderId===order.id&&handover.customerId===order.customerId&&event.handoverId===handover.id&&prior.handoverId===handover.id&&event.assignmentId===assignment.id&&prior.assignmentId===assignment.id&&handover.assignmentId===assignment.id&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&assignment.returnHandoverId===handover.id&&assignment.status==='CLOSED'&&event.vehicleId===prior.vehicleId&&event.vehicleId===handover.vehicleId&&event.vehicleId===assignment.vehicleId,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 const matches=segments.filter(s=>s.returnHandoverId===handover.id);
 ensure(matches.length===1,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');const segment=matches[0];
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&segment.status==='RETURNED'&&segment.actualDeliveryAt&&segment.actualReturnAt&&+segment.actualReturnAt===+prior.receivedAt&&Number.isFinite(+receivedAt)&&+event.receivedAt===+receivedAt&&receivedAt>=assignment.startAt&&Number.isSafeInteger(event.readingKm)&&event.readingKm>=assignment.startReadingKm&&!segments.some(s=>s.id!==segment.id&&s.actualDeliveryAt&&+s.actualDeliveryAt>+segment.actualReturnAt),409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 return {segmentId:segment.id,segmentHash:segment.snapshotHash,handoverId:handover.id,assignmentId:assignment.id,receiptId:event.id,receiptHash:event.factHash,receiptRevision:event.revision,previousReceiptId:prior.id,previousReceiptHash:prior.factHash,previousReturnAt:segment.actualReturnAt.toISOString(),receivedAt:receivedAt.toISOString()};
}
export function segmentTerminationReturnAt(segment:any,correction:ReturnType<typeof segmentedReceiptCorrectionSource>|null):Date|null{
 if(!correction||correction.segmentId!==segment.id)return segment.actualReturnAt??null;
 ensure(correction.segmentHash===segment.snapshotHash&&correction.handoverId===segment.returnHandoverId,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 return new Date(correction.receivedAt);
}
async function readSegmentReceiptCorrection(tx:any,order:any,segments:any[],receivedAt:Date,pin?:SegmentReceiptCorrectionPin){
 if(!pin)return null;
 const event=await tx.vehicleReceiptEvent.findUnique({where:{id:pin.eventId}});
 ensure(event&&event.factHash===pin.factHash&&event.handoverId===pin.handoverId&&event.orderId===order.id,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 const prior=await tx.vehicleReceiptEvent.findUnique({where:{id:event.sourceSnapshot?.effectivePredecessorId??event.previousEventId??''}}),handover=await tx.handover.findUnique({where:{id:event.handoverId}}),assignment=event.assignmentId?await tx.vehicleAssignment.findUnique({where:{id:event.assignmentId}}):null,latest=await tx.vehicleReceiptEvent.findFirst({where:{orderId:order.id,...(event.assignmentId?{assignmentId:event.assignmentId}:{})},orderBy:{revision:'desc'}});
 const correction=segmentedReceiptCorrectionSource(order,segments,receivedAt,event,prior,handover,assignment,latest);
 const {verifyReceiptFact}=await import('../offline-documents/return-receipt-review');await verifyReceiptFact(tx,event);await verifyReceiptFact(tx,prior);
 const later=await tx.vehicleAssignment.findFirst({where:{vehicleId:event.vehicleId,id:{not:assignment.id},startAt:{gt:assignment.startAt}},orderBy:{startAt:'asc'}});
 ensure(!later||event.receivedAt<=later.startAt&&event.readingKm<=later.startReadingKm,409,'SEGMENT_RECEIPT_CORRECTION_SOURCE');
 return correction;
}
export function segmentedTerminationVehicleId(order:any,version:any):string{
 const id=version?.scopeSnapshot?.vehicleId;
 ensure(typeof id==='string'&&id.length>0&&id===order.finalPlanSnapshot?.lessorSnapshot?.vehicleId,409,'TERMINATION_ORIGINAL_VEHICLE_SOURCE');
 return id;
}
async function segmentedTerminationSource(tx:any,order:any){
 const {subscription:s}=await subscriptionSource(tx,order.id),chain=await requireElectronicSwapChain(tx,order),original=await tx.contract.findUniqueOrThrow({where:{id:chain.original.contractId},include:{electronicTask:true}}),task=original.electronicTask;
 ensure(task&&task.customerId===order.customerId&&task.orderId===order.id,409,'TERMINATION_SOURCE_CHANGED');
 const version=await tx.archiveVersion.findUniqueOrThrow({where:{id:chain.original.archiveVersionId}}),vehicleId=segmentedTerminationVehicleId(order,version);
 // The legal source is the annual frozen contract. Physical service and payments
 // are separately bound at financial confirmation, so a genuine later return
 // does not invalidate an already signed termination agreement.
 const monthly=isMonthlyMainCar(order);
 const first=monthly?await tx.luxuryServiceSegment.findFirst({where:{subscriptionId:s.id,orderId:order.id,customerId:s.customerId,actualDeliveryAt:{not:null}},orderBy:{sequence:'asc'}}):null;
 const started=first?.actualDeliveryAt??s.contractEffectiveAt;
 const pin={policyVersion:'LUXURY_MAINCAR_SEGMENTED_V1',scope:'ACTUAL_SERVICE',...(monthly?{billingPolicy:monthlyBillingPolicy}:{}),orderId:order.id,customerId:order.customerId,ownerId:task.ownerId,platformSubjectId:task.platformSubjectId,vehicleId,originalContractId:original.id,originalTaskId:task.id,originalArchiveVersionId:chain.original.archiveVersionId,chain,subscriptionId:s.id,subscriptionSnapshotHash:s.snapshotHash,contractEffectiveAt:s.contractEffectiveAt.toISOString(),serviceStartedAt:started.toISOString(),validUntil:s.validUntil.toISOString(),monthlyFeeAmount:s.monthlyFeeAmount,minimumPaidMonths:s.minimumPaidMonths,depositAmount:s.depositRequiredAmount,termsHash:s.snapshotHash,cooperationVersionId:order.finalPlanSnapshot.lessorSnapshot.agreementVersionId,periods:[{sequence:1,startDate:monthly?shanghaiDay(started):s.contractEffectiveAt.toISOString().slice(0,10),endDate:monthly?shanghaiDay(s.validUntil):s.validUntil.toISOString().slice(0,10),amount:s.monthlyFeeAmount*s.minimumPaidMonths}]};
 return {order,contract:original,task,version,pin,sourceHash:canonicalHash(pin)};
}
export async function terminationAmountsForSource(tx:any,source:any,receivedAt:Date,reasonKind:string,earlierStopAt?:string,receiptCorrection?:SegmentReceiptCorrectionPin){
 if(source.pin.policyVersion!=='LUXURY_MAINCAR_SEGMENTED_V1')return terminationAmounts(source.pin,receivedAt,reasonKind,earlierStopAt);
 const {subscription:s}=await subscriptionSource(tx,source.order.id),segments=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id},orderBy:{sequence:'asc'},...(isMonthlyMainCar(source.order)?{include:{responsibilitySettlement:true}}:{})}),months:any[]=[],stopAt=new Date(Math.min(+receivedAt,+s.validUntil,earlierStopAt?Date.parse(earlierStopAt):Infinity));
 const correction=await readSegmentReceiptCorrection(tx,source.order,segments,receivedAt,receiptCorrection);
 if(isMonthlyMainCar(source.order)){
  ensure(source.pin.billingPolicy===monthlyBillingPolicy&&source.pin.subscriptionSnapshotHash===s.snapshotHash,409,'TERMINATION_SOURCE_CHANGED');
  const actual=correction?segments.map((v:any)=>({...v,actualReturnAt:segmentTerminationReturnAt(v,correction)})):segments;
  const rent=await monthlyTerminationRent(tx,s,actual,stopAt);
  return {stopAt:stopAt.toISOString(),originalEndAt:s.validUntil.toISOString(),...rent,
   compensationAmount:reasonKind==='PERSONAL'?Math.min(s.monthlyFeeAmount,rent.remainingRentAmount):0,
   actualReceiptAt:receivedAt.toISOString(),formula:monthlyBillingPolicy,...(correction?{receiptCorrection:correction}:{}),
   postExpiryOccupancyClaimRequired:receivedAt>s.validUntil};
 }
 const termination=await tx.orderTermination.findFirst({where:{orderId:source.order.id},orderBy:{version:'desc'}});
 for(const segment of segments){assertSegmentSource(segment,s);if(!segment.actualDeliveryAt)continue;const periods=await tx.usagePeriod.findMany({where:{luxurySegmentId:segment.id},orderBy:{segmentSequence:'asc'}});ensure(periods.length===segment.months,409,'TERMINATION_PERIOD_SOURCE');const returnAt=segmentTerminationReturnAt(segment,correction),stop=new Date(Math.min(+stopAt,returnAt?+returnAt:Infinity));const h=segment.returnHandoverId?await tx.handover.findUnique({where:{id:segment.returnHandoverId}}):null,priorPause=!!returnAt&&!!termination&&returnAt<termination.createdAt&&h?.segmentReturnReason==='CUSTOMER_VOLUNTARY';for(const p of periods)months.push({startDate:p.startDate.toISOString().slice(0,10),endDate:p.endDate.toISOString().slice(0,10),stopAt:stop.toISOString(),periodId:p.id,sequence:p.sequence,amount:s.monthlyFeeAmount,stageId:segment.id,stageKind:'SEGMENT',stageHash:segment.snapshotHash,segmentId:segment.id,segmentHash:segment.snapshotHash,priorCompletedPause:priorPause&&p.segmentSequence<=segment.chargedMonths});}
 const remainingRentAmount=segmentedRemainingRent(s.monthlyFeeAmount,s.minimumPaidMonths,months);
 return {stopAt:stopAt.toISOString(),originalEndAt:s.validUntil.toISOString(),remainingRentAmount,compensationAmount:reasonKind==='PERSONAL'?Math.min(s.monthlyFeeAmount,remainingRentAmount):0,actualReceiptAt:receivedAt.toISOString(),formula:'SEGMENTED_EXACT_ACTUAL_SERVICE_MONTH',months,...(correction?{receiptCorrection:correction}:{}),postExpiryOccupancyClaimRequired:receivedAt>s.validUntil};
}

export async function terminationSource(tx:any,orderId:string):Promise<any>{
 const order=await tx.order.findUnique({where:{id:orderId}});ensure(order?.contractMode==='ELECTRONIC',404,'NOT_FOUND');
 if(isSegmentedMainCar(order))return segmentedTerminationSource(tx,order);
 if(!order.serviceAnchor){const s=await cancellation04Source(tx,orderId);return{...s,pin:{...s.pin,scope:'NEVER_DELIVERED',periods:[],monthlyFeeAmount:0},sourceHash:canonicalHash({...s.pin,scope:'NEVER_DELIVERED',periods:[],monthlyFeeAmount:0})};}
 const chain=await requireElectronicSwapChain(tx,order),original=await tx.contract.findUniqueOrThrow({where:{id:chain.original.contractId},include:{electronicTask:true}}),task=original.electronicTask;
 const terms=order.effectiveTermsVersionId?(await tx.orderTermsVersion.findUniqueOrThrow({where:{id:order.effectiveTermsVersionId}})).snapshot:order.finalPlanSnapshot;
 const rows=await tx.orderServiceStage.findMany({where:{orderId,status:{in:['ACTIVE','ENDED']}},orderBy:{sequence:'asc'}}),periods=[];
 for(const row of rows){const s=await readServiceStage(tx,order,row.id);for(const p of s.snapshot.billingSchedule)periods.push({sequence:p.sequence,startDate:p.startDate,endDate:p.endDate,amount:p.amount,stageId:row.id,stageKind:row.kind,stageHash:row.snapshotHash});}
 ensure(periods.length>0,409,'TERMINATION_PERIOD_SOURCE');
 const initial=rows.find((r:any)=>r.kind==='INITIAL'),assignment=initial?await tx.vehicleAssignment.findUnique({where:{id:initial.assignmentId}}):null,delivery=assignment?.deliveryHandoverId?await tx.handover.findUnique({where:{id:assignment.deliveryHandoverId}}):null;ensure(delivery?.type==='DELIVERY'&&delivery.status==='COMPLETED'&&delivery.orderId===order.id&&delivery.customerId===order.customerId&&delivery.assignmentId===assignment.id&&delivery.actualAt?.getTime()===assignment.startAt.getTime(),409,'TERMINATION_INITIAL_SOURCE');await requireOnlineConfirmation(tx,delivery);
 const calendar=servicePeriods(order.serviceAnchor,1,periods.length);ensure(periods.every((p,i)=>p.sequence===calendar[i].index&&p.startDate===calendar[i].startDay&&p.endDate===calendar[i].endDayExclusive),409,'TERMINATION_PERIOD_SOURCE');
 // Applied03 prices are frozen and effective only after actual replacement delivery.
 const versions=await tx.orderTermsVersion.findMany({where:{orderId},orderBy:{version:'asc'},include:{quote:{include:{change:true}}}});
 for(const v of versions.filter((v:any)=>v.quote.change.kind==='VEHICLE_CHANGE'&&v.quote.change.status==='APPLIED')){const at=new Date(v.effectiveAt.getTime()+8*3600000).toISOString().slice(0,10),stage=rows.find((r:any)=>r.startDate.toISOString().slice(0,10)<=at&&at<r.endDate.toISOString().slice(0,10));ensure(stage&&(!v.snapshot.serviceStageId||v.snapshot.serviceStageId===stage.id),409,'TERMINATION_PRICE_STAGE_SOURCE');for(const p of periods){if(p.stageId===stage.id&&Date.parse(p.endDate+'T00:00:00+08:00')>v.effectiveAt.getTime())p.amount=v.snapshot.monthlyFeeAmount;}}
 const partial=order.currentAssignmentId||order.businessKind==='LUXURY_MAINCAR'?null:await terminationCustody(tx,order),partialSwap=partial?.kind==='PARTIAL_SWAP'?{...partial,receivedAt:partial.receivedAt.toISOString(),agreement:await requireElectronicSwapAgreement(tx,await tx.orderChange.findUniqueOrThrow({where:{id:partial.changeId}}))}:null;
 const pin={partialSwap,serviceStartedAt:delivery.actualAt.toISOString(),scope:'ACTUAL_SERVICE',orderId,customerId:order.customerId,ownerId:task.ownerId,platformSubjectId:task.platformSubjectId,vehicleId:order.vehicleId,originalContractId:original.id,originalTaskId:task.id,originalArchiveVersionId:chain.original.archiveVersionId,chain,serviceAnchor:order.serviceAnchor,periods,monthlyFeeAmount:terms.monthlyFeeAmount,depositAmount:order.finalPlanSnapshot.depositAmount,termsHash:canonicalHash(terms),cooperationVersionId:terms.lessorSnapshot.agreementVersionId};
 ensure(Number.isSafeInteger(pin.monthlyFeeAmount)&&pin.monthlyFeeAmount>0,409,'TERMINATION_PRICE_SOURCE');
 return{order,contract:original,task,version:await tx.archiveVersion.findUniqueOrThrow({where:{id:pin.originalArchiveVersionId}}),pin,sourceHash:canonicalHash(pin)};
}
export async function terminationCustody(tx:any,order:any):Promise<any>{
 const ordinary=await currentPhysicalReceipt(tx,order.id);if(ordinary){ensure(ordinary.vehicleId===order.vehicleId,409,'TERMINATION_RECEIPT_SOURCE');return{kind:'RETURN',id:ordinary.id,revision:ordinary.revision,hash:ordinary.factHash??ordinary.requestHash,receivedAt:ordinary.receivedAt,readingKm:ordinary.readingKm,handoverId:ordinary.handoverId,assignmentId:ordinary.assignmentId};}
 if(order.currentAssignmentId)return null;
 if(order.businessKind==='LUXURY_MAINCAR')return(await import('../luxury-scenarios/terminal-return')).terminalSceneCustody(tx,order);
 const change=await tx.orderChange.findFirst({where:{orderId:order.id,kind:'VEHICLE_CHANGE',status:{in:['SWAP_RETURNED','CANCELLED']}},orderBy:{createdAt:'desc'}});if(!change)return null;
 if(change.status==='CANCELLED')ensure(await tx.terminationFact.findFirst({where:{kind:'DEPENDENCIES_RELEASED',payload:{path:['changeId'],equals:change.id}}}),409,'TERMINATION_PARTIAL_CHANGED');
 const event=await currentSwapReceipt(tx,change.id,true);ensure(event,409,'TERMINATION_RECEIPT_SOURCE');const a=await tx.vehicleAssignment.findUniqueOrThrow({where:{id:event.assignmentId}}),delivery=change.deliveryHandoverId?await tx.handover.findUnique({where:{id:change.deliveryHandoverId}}):null;
 await requireElectronicSwapAgreement(tx,change);
 ensure(a.orderId===order.id&&a.customerId===order.customerId&&a.vehicleId===order.vehicleId&&a.status==='CLOSED'&&a.endAt?.getTime()===event.receivedAt.getTime()&&a.returnHandoverId===event.handoverId&&(!delivery||delivery.status!=='COMPLETED'),409,'TERMINATION_RECEIPT_SOURCE');
 return{kind:'PARTIAL_SWAP',id:event.id,revision:event.revision,hash:event.factHash,receivedAt:event.receivedAt,readingKm:event.readingKm,handoverId:event.handoverId,assignmentId:a.id,changeId:change.id,quoteId:change.activeQuoteId,targetVehicleId:change.targetVehicleId};
}
export function terminationAmounts(pin:any,receivedAt:Date,reasonKind:string,earlierStopAt?:string){
 const periodEnd=new Date(pin.periods.at(-1).endDate+'T00:00:00+08:00'),stopAt=new Date(Math.min(receivedAt.getTime(),periodEnd.getTime(),earlierStopAt?Date.parse(earlierStopAt):Infinity));
 const periods=pin.periods.map((p:any)=>({index:p.sequence,startDay:p.startDate,endDayExclusive:p.endDate})),rates=pin.periods.map((p:any)=>p.amount);
 const remainingRentAmount=remainingRentCents(periods,rates,stopAt);
 return{stopAt:stopAt.toISOString(),originalEndAt:periodEnd.toISOString(),remainingRentAmount,compensationAmount:reasonKind==='PERSONAL'?Math.min(pin.monthlyFeeAmount,remainingRentAmount):0,actualReceiptAt:receivedAt.toISOString(),formula:'V31_EXACT_DURATION_SERVICE_MONTH',postExpiryOccupancyClaimRequired:receivedAt>periodEnd};
}
