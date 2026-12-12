import {requireReturnConfirmationOrRecovery} from './recovery';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {subscriptionSource,assertSegmentSource} from './read';
import {roundedFen} from '../luxury-scenarios/pricing-types';
import {isMonthlyMainCar} from './monthly-policy';
import {monthlySegmentEndAt} from './monthly-source';

export function segmentLateReturnAmounts(monthlyFeeAmount:number,endAt:number,actualReturnAt:number){
 ensure([monthlyFeeAmount,endAt,actualReturnAt].every(Number.isSafeInteger)&&monthlyFeeAmount>0&&monthlyFeeAmount<=2147483647,409,'SEGMENT_LATE_RETURN_SOURCE');
 const duration=Math.max(0,actualReturnAt-endAt-3600000),lateFeeAmount=roundedFen(100000n*BigInt(duration),86400000n),occupancyAmount=roundedFen(BigInt(monthlyFeeAmount)*BigInt(duration),30n*86400000n),totalAmount=lateFeeAmount+occupancyAmount;
 ensure(totalAmount<=2147483647,409,'SUBSCRIPTION_AMOUNT_OVERFLOW');return {chargeableMinutes:duration/60000,lateFeeAmount,occupancyAmount,totalAmount};
}
async function lateSource(tx:any,order:any,segment:any,event:any,receiptId?:string){
 const {subscription:s}=await subscriptionSource(tx,order.id);assertSegmentSource(segment,s);
 ensure(segment.status==='RETURNED'&&segment.returnHandoverId===event.id&&event.luxurySegmentId===segment.id&&event.status==='COMPLETED'&&event.type==='RETURN'&&event.orderId===order.id&&event.customerId===order.customerId&&+event.actualAt===+segment.actualReturnAt,409,'SEGMENT_LATE_RETURN_SOURCE');
 const assignment=await tx.vehicleAssignment.findUnique({where:{id:event.assignmentId}}),receipt=await tx.vehicleReceiptEvent.findFirst({where:{orderId:order.id,handoverId:event.id,...(receiptId?{id:receiptId}:{isCurrent:true})}});
 const latest=await tx.vehicleReceiptEvent.findFirst({where:{handoverId:event.id},orderBy:{revision:'desc'}});
 ensure(assignment?.status==='CLOSED'&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&assignment.vehicleId===event.vehicleId&&assignment.returnHandoverId===event.id&&+assignment.endAt===+event.actualAt&&assignment.endReadingKm===event.readingKm&&receipt?.assignmentId===assignment.id&&receipt.vehicleId===event.vehicleId&&+receipt.receivedAt===+event.actualAt&&receipt.readingKm===event.readingKm&&latest?.id===receipt.id&&receipt.sourceSnapshot?.handoverRevision===event.revision&&receipt.sourceSnapshot?.manifestHash===event.manifestHash,409,'SEGMENT_LATE_RETURN_SOURCE');
 const recovery=await requireReturnConfirmationOrRecovery(tx,event);await verifyReceiptFact(tx,receipt);
 const change=assignment.changeId?await tx.orderChange.findUniqueOrThrow({where:{id:assignment.changeId}}):null;
 if(change&&!(change.kind==='LUXURY_SCENE'&&change.leg==='RETURN'))return null;
 if(!recovery&&['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(event.segmentReturnReason))return null;
 const endAt=isMonthlyMainCar(order)?+monthlySegmentEndAt(segment,s.validUntil):+segment.endDate-8*3600000,amounts=segmentLateReturnAmounts(s.monthlyFeeAmount,endAt,+event.actualAt);
 return {schema:'LUXURY_MAINCAR_SEGMENT_LATE_RETURN_V1',orderId:order.id,customerId:order.customerId,segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,monthlyFeeAmount:s.monthlyFeeAmount,subscriptionSnapshotHash:s.snapshotHash,assignmentId:assignment.id,vehicleId:assignment.vehicleId,returnHandoverId:event.id,receiptId:receipt.id,receiptHash:receipt.factHash,actualReturnAt:event.actualAt.toISOString(),endAt:new Date(endAt).toISOString(),graceMinutes:60,amounts};
}
export async function prepareSegmentLateReturnBills(tx:any,order:any,segment:any,event:any,actorId:string){
 const source=await lateSource(tx,order,segment,event);if(!source||!source.amounts.totalAmount)return {billIds:[]};
 const sourceHash=canonicalHash(source),billIds:string[]=[];
 for(const [kind,amount,label] of [['LATE_SURCHARGE',source.amounts.lateFeeAmount,'段末迟还附加费'],['OCCUPIED_RENT',source.amounts.occupancyAmount,'段末实际车辆占用费']] as const){
  if(!amount)continue;
  const idempotencyKey=`segment-late-return:${segment.id}:${kind}`,old=await tx.bill.findFirst({where:{orderId:order.id,idempotencyKey}});
  if(old){ensure(old.amount===amount&&old.customerId===order.customerId,409,'SEGMENT_LATE_RETURN_SOURCE');billIds.push(old.id);continue;}
  const max=await tx.bill.aggregate({where:{orderId:order.id,type:'EXTRA_FEE'},_max:{sequence:true}}),b=await tx.bill.create({data:{orderId:order.id,customerId:order.customerId,luxurySegmentId:segment.id,type:'EXTRA_FEE',sequence:(max._max.sequence??0)+1,amount,status:'DRAFT',createdBy:actorId,idempotencyKey,description:label+'；一次60分钟宽限后按实际分钟折算，待独立复核',dueDate:new Date(event.actualAt.toISOString().slice(0,10)),evidenceFileIds:[]}});
  await audit(tx,actorId,'SEGMENT_LATE_RETURN_CHARGE','bills',b.id,{source,sourceHash,kind,amount,billId:b.id});billIds.push(b.id);
 }
 return {billIds,sourceHash,amounts:source.amounts};
}
export async function guardSegmentLateReturnBill(tx:any,bill:any){
 if(!bill.idempotencyKey?.startsWith('segment-late-return:'))return;
 const entry=await tx.auditLog.findFirst({where:{action:'SEGMENT_LATE_RETURN_CHARGE',resourceType:'bills',resourceId:bill.id}}),p=entry?.data;
 ensure(p&&canonicalHash(p.source)===p.sourceHash&&p.billId===bill.id&&p.amount===bill.amount&&p.source.orderId===bill.orderId&&p.source.customerId===bill.customerId&&p.source.segmentId===bill.luxurySegmentId,409,'SEGMENT_LATE_RETURN_SOURCE');
 const order=await tx.order.findUniqueOrThrow({where:{id:bill.orderId}}),segment=await tx.luxuryServiceSegment.findUniqueOrThrow({where:{id:bill.luxurySegmentId}}),h=await tx.handover.findUniqueOrThrow({where:{id:p.source.returnHandoverId}}),current=await lateSource(tx,order,segment,h,p.source.receiptId);
 ensure(current&&canonicalHash(current)===p.sourceHash,409,'SEGMENT_LATE_RETURN_SOURCE');
}
