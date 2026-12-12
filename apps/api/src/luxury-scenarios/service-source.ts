import {ensure} from '../common/errors';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {assertSegmentSource,subscriptionSource} from '../luxury-subscription/read';
import {dayValue} from '../luxury-subscription/rules';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {readServiceStage} from '../order-service-stages/readiness';
import {monthlyBillingPolicy} from '../luxury-subscription/monthly-policy';
import {monthlySegmentEndAt} from '../luxury-subscription/monthly-source';

/** Only a signed prepaid segment carries an exact, delivery-based end. */
export function sceneServiceEndAt(snapshot:any):number{
 if(snapshot.termsSnapshot?.billingPolicy!==monthlyBillingPolicy)return Date.parse(snapshot.period.endDate+'T00:00:00+08:00');
 const end=Date.parse(snapshot.period.endAt);
 ensure(Number.isFinite(end),409,'SCENE_TERMS_SOURCE','须核对月付主驾本段实际截止时间');
 return end;
}

/** Read adapter only: an annual service segment never becomes a continuous renewal stage. */
export function segmentedSceneSource(order:any,subscription:any,segment:any,h:any){
 assertSegmentSource(segment,subscription);
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&['ACTIVE','RETURNED'].includes(segment.status)&&segment.snapshot.vehicleId===segment.vehicleId,409,'SCENE_TERMS_SOURCE');
 ensure(h?.id===segment.deliveryHandoverId&&h.orderId===order.id&&h.customerId===order.customerId&&h.luxurySegmentId===segment.id&&h.type==='DELIVERY'&&!h.changeId&&h.vehicleId===segment.vehicleId&&h.assignmentId&&h.status==='COMPLETED'&&h.completedAt&&h.executionMode==='ELECTRONIC'&&h.confirmationMode==='ONLINE_RECORD'&&h.actualAt&&+h.actualAt===+segment.actualDeliveryAt,409,'SCENE_SEGMENT_DELIVERY_SOURCE');
 const exact=segment.snapshot.billingPolicy===monthlyBillingPolicy?{endAt:monthlySegmentEndAt(segment,subscription.validUntil).toISOString()}:{};
 return {serviceScope:'SEGMENT' as const,stage:{...segment,kind:'LUXURY_SEGMENT',assignmentId:h.assignmentId},snapshot:{period:{startDate:dayValue(segment.startDate),endDate:dayValue(segment.endDate),months:segment.months,...exact},termsSnapshot:segment.snapshot},delivery:h,subscription};
}
export async function readSceneServiceSource(tx:any,order:any,id:string):Promise<any>{
 if(!isSegmentedMainCar(order))return readServiceStage(tx,order,id);
 const {subscription}=await subscriptionSource(tx,order.id),segment=await tx.luxuryServiceSegment.findUnique({where:{id}});
 const h=segment?.deliveryHandoverId?await tx.handover.findUnique({where:{id:segment.deliveryHandoverId}}):null;
 const source=segmentedSceneSource(order,subscription,segment,h);await requireOnlineConfirmation(tx,h);return source;
}
export function sceneEndDisposition(value:any){return value?.serviceScope==='SEGMENT'||isSegmentedMainCar(value)||isSegmentedMainCar(value?.mainCarSnapshotJson)?'END_SEGMENT' as const:'END_SUBSCRIPTION' as const;}
export function sceneUsageScope(source:any){return source.s.serviceScope==='SEGMENT'?{luxurySegmentId:source.booking.termsSourceId,scenarioChangeId:source.change.id}:{serviceStageId:source.booking.termsSourceId,scenarioChangeId:source.change.id};}

/** New deliveries reset only the physical baseline; the legal version chain stays intact. */
export async function segmentChainBaseline(tx:any,order:any,segmentId:string,priorAssignmentId:string|null){
 const source=await readSceneServiceSource(tx,order,segmentId),h=source.delivery;
 ensure(source.serviceScope==='SEGMENT',409,'SCENE_TERMS_SOURCE');
 const assignment=await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId}});
 ensure(assignment?.orderId===order.id&&assignment.customerId===order.customerId&&!assignment.changeId&&assignment.vehicleId===source.stage.vehicleId&&assignment.deliveryHandoverId===h.id&&+assignment.startAt===+h.actualAt&&assignment.startReadingKm===h.readingKm,409,'SCENE_SEGMENT_DELIVERY_SOURCE');
 if(priorAssignmentId&&priorAssignmentId!==assignment.id){
  const previous=await tx.vehicleAssignment.findUnique({where:{id:priorAssignmentId}});
  ensure(previous?.orderId===order.id&&previous.customerId===order.customerId&&previous.status==='CLOSED'&&previous.returnHandoverId&&previous.endAt&&previous.endAt<=assignment.startAt,409,'SCENE_SEGMENT_OVERLAP');
  const previousSegment=await tx.luxuryServiceSegment.findFirst({where:{orderId:order.id,customerId:order.customerId,returnHandoverId:previous.returnHandoverId,status:'RETURNED',sequence:{lt:source.stage.sequence}}});
  ensure(previousSegment&&+previousSegment.actualReturnAt===+previous.endAt,409,'SCENE_SEGMENT_OVERLAP');
 }
 return {vehicleId:assignment.vehicleId,assignmentId:assignment.id,source};
}
