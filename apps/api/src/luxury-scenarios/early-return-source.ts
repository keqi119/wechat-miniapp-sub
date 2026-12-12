import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {requireScenarioLegSource} from './source';
import {readSceneServiceSource} from './service-source';

export function scenarioFinalReturnFacts(src:any,segment:any,assignment:any,h:any,receipt:any){
 const {booking:b,q,s,order}=src;
 ensure(s.serviceScope==='SEGMENT'&&segment.id===b.termsSourceId&&segment.status==='RETURNED'&&segment.returnHandoverId===h.id&&h.luxurySegmentId===segment.id&&h.orderId===order.id&&h.customerId===order.customerId&&h.status==='COMPLETED'&&h.type==='RETURN'&&h.assignmentId===assignment.id&&h.vehicleId===assignment.vehicleId&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&assignment.status==='CLOSED'&&assignment.returnHandoverId===h.id&&receipt?.handoverId===h.id&&receipt.assignmentId===assignment.id&&receipt.vehicleId===assignment.vehicleId&&+receipt.receivedAt===+h.actualAt&&+receipt.receivedAt===+assignment.endAt&&+receipt.receivedAt===+segment.actualReturnAt&&receipt.readingKm===h.readingKm&&receipt.readingKm===assignment.endReadingKm,409,'SCENE_FINAL_RETURN_REQUIRED');
 return {schema:'LUXURY_SCENE_EARLY_RETURN_V1',bookingId:b.id,orderId:order.id,customerId:order.customerId,segmentId:segment.id,segmentHash:segment.snapshotHash,outboundQuoteId:q.id,outboundQuoteHash:q.commercialHash,assignmentId:assignment.id,deliveryHandoverId:assignment.deliveryHandoverId,returnHandoverId:h.id,receiptId:receipt.id,receiptHash:receipt.factHash,actualStartAt:+assignment.startAt,actualReturnAt:+receipt.receivedAt,confirmedDays:(Date.parse(s.endAt)-Date.parse(s.startAt))/86400000,dailyUpgradeFen:s.price.dailyUpgradeFen,confirmedTransportFen:s.price.transportFen,confirmedTotalFen:s.price.totalFen};
}
/** Financial commands consume the immutable actual return, never a client supplied date. */
export async function readScenarioEarlyReturnSource(tx:any,bookingId:string){
 const entry=await tx.auditLog.findFirst({where:{action:'SCENE_SEGMENT_FINAL_RETURN',resourceType:'luxury-scenarios',resourceId:bookingId},orderBy:{createdAt:'asc'}}),pin=entry?.data?.source;
 ensure(pin&&entry.data.sourceHash===canonicalHash(pin)&&pin.bookingId===bookingId,409,'SCENE_EARLY_RETURN_SOURCE');
 const change=await tx.orderChange.findFirst({where:{scenarioId:bookingId,leg:'OUTBOUND',kind:'LUXURY_SCENE'}});
 ensure(change,409,'SCENE_EARLY_RETURN_SOURCE');const src=await requireScenarioLegSource(tx,change.id),{order,booking,q,s}=src;
 ensure(booking.reason==='CUSTOMER_SCENE'&&booking.finalHandoverId===pin.returnHandoverId&&booking.closedAt&&pin.actualReturnAt<Date.parse(s.endAt),409,'SCENE_EARLY_RETURN_SOURCE');
 const {stage:segment}=await readSceneServiceSource(tx,order,booking.termsSourceId),assignment=await tx.vehicleAssignment.findUnique({where:{id:pin.assignmentId}}),h=await tx.handover.findUnique({where:{id:pin.returnHandoverId}}),receipt=await tx.vehicleReceiptEvent.findUnique({where:{id:pin.receiptId}});
 ensure(assignment?.changeId===change.id&&assignment.deliveryHandoverId===change.deliveryHandoverId&&receipt?.factHash===pin.receiptHash,409,'SCENE_EARLY_RETURN_SOURCE');
 await requireOnlineConfirmation(tx,h);await verifyReceiptFact(tx,receipt);
 const source=scenarioFinalReturnFacts(src,segment,assignment,h,receipt),sourceHash=canonicalHash(source);
 ensure(sourceHash===entry.data.sourceHash,409,'SCENE_EARLY_RETURN_SOURCE');return {...src,segment,assignment,h,receipt,source,sourceHash};
}
