import {ensure} from '../common/errors';
import {assertMainCarSnapshot,assertMainCarVehicle} from '../luxury-maincar/policy';
import {requireScenarioLegSource} from './source';
import {requireScenarioAgreement,verifyScenarioVehicleAuthority} from './contracts';
import {currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import {assertOfflineSwapHandoverSource} from '../vehicle-changes/offline-physical-source';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {deliveryCoverageAt} from '../insurance/delivery-coverage';
import {shanghaiDay} from '../usage/rules';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {requireSceneVehicleWindow} from './inventory';

export async function naturalExpiry(tx:any,bookingId:string){
 const c=await tx.luxuryFulfillmentCase.findUnique({where:{bookingId},include:{facts:{orderBy:{revision:'asc'}}}});
 if(!c)return null;
 const {currentFacts}=await import('./exception-facts');
 return currentFacts(c.id,c.facts).find(f=>f.kind==='NATURAL_EXPIRY')??null;
}
export function scenarioDeliveryInWindow(b:{startAt:Date;endAt:Date;serviceEndAt:Date},leg:'OUTBOUND'|'RETURN',at:Date){
 return leg==='OUTBOUND'?at>=b.startAt&&at<b.endAt:at>=b.endAt&&at<b.serviceEndAt;
}
export async function guardScenarioHandover(tx:any,h:any){
 const src=await requireScenarioLegSource(tx,h.changeId),{order,change,booking,q,assignment,candidate,s}=src;
 if(s.serviceScope==='SEGMENT'&&h.id)ensure(h.luxurySegmentId===booking.termsSourceId,409,'SCENE_TERMS_SOURCE');
 ensure(order.status==='ACTIVE'&&h.orderId===order.id&&h.customerId===order.customerId&&!booking.closedAt&&q.confirmedAt&&q.status==='CONFIRMED'&&order.effectiveTermsVersionId===change.priorTermsVersionId&&!(await naturalExpiry(tx,booking.id)),409,'SCENE_HANDOVER_CHANGED');
 if(change.leg==='RETURN')await(await import('./amendment-service')).noPendingAmendment(tx,booking.id);
 await requireElectronicSwapChain(tx,order);
 const proof=await requireScenarioAgreement(tx,src);
 if(h.id)assertOfflineSwapHandoverSource(h,change,q);
 const returning=h.type==='SWAP_RETURN';
 ensure(returning||h.type==='SWAP_DELIVERY',409,'SCENE_HANDOVER_CHANGED');
 if(h.actualAt){
  ensure(h.actualAt instanceof Date&&h.actualAt.getTime()<=Date.now()+300000&&Number.isSafeInteger(h.readingKm)&&h.readingKm>=0,409,'HANDOVER_DATE_REQUIRED');
  ensure(!await tx.usagePeriod.count({where:{orderId:order.id,status:'SETTLED',effectiveEndDate:{gt:new Date(shanghaiDay(h.actualAt))}}}),409,'SETTLED_USAGE_IMMUTABLE');
 }
 const vehicle=await tx.vehicle.findUnique({where:{id:h.vehicleId},include:{modelDefinition:true,conditionAssessment:true}});
 ensure(vehicle,409,'VEHICLE_OWNERSHIP');
 if(returning){
  if(h.actualAt&&change.leg==='RETURN'&&s.amendmentProof)ensure(+h.actualAt>=s.effectiveReturnAt,409,'SCENE_DELIVERY_WINDOW_CHANGED');
  ensure(change.status==='AWAITING_FINANCE'&&(!change.returnHandoverId||change.returnHandoverId===h.id)&&assignment.status==='ACTIVE'&&order.currentAssignmentId===assignment.id&&h.assignmentId===assignment.id&&order.vehicleId===assignment.vehicleId&&vehicle.id===assignment.vehicleId&&vehicle.reservedOrderId===order.id&&vehicle.status==='IN_USE',409,'SCENE_RETURN_SOURCE_CHANGED');
  if(h.actualAt){const max=await tx.usageSegment.aggregate({where:{assignmentId:assignment.id},_max:{endReadingKm:true}});ensure(h.actualAt>=assignment.startAt&&h.readingKm>=Math.max(assignment.startReadingKm,vehicle.mileageKm,max._max.endReadingKm??0),409,'MILEAGE_REGRESSION');}
  return {...src,proof,hold:null,coverageEvidence:null};
 }
 const receipt=await currentSwapReceipt(tx,change.id,true),latest=await currentSwapReceipt(tx,change.id);
 ensure(change.status==='SWAP_RETURNED'&&!order.currentAssignmentId&&(!change.deliveryHandoverId||change.deliveryHandoverId===h.id)&&!h.assignmentId&&receipt&&latest?.id===receipt.id&&receipt.quoteId===q.id&&receipt.assignmentId===assignment.id&&receipt.handoverId===change.returnHandoverId&&assignment.returnHandoverId===receipt.handoverId&&assignment.status==='CLOSED'&&(!h.actualAt||h.actualAt>=receipt.receivedAt&&h.readingKm>=vehicle.mileageKm),409,'SCENE_RECEIPT_REQUIRED');
 const hold=vehicle.holdId&&await tx.vehicleHold.findUnique({where:{id:vehicle.holdId}});
 ensure(vehicle.id===change.targetVehicleId&&!vehicle.reservedOrderId&&hold?.status==='HELD'&&hold.kind==='LUXURY_SCENE'&&hold.vehicleId===vehicle.id&&hold.scenarioId===booking.id&&hold.capacityRole===change.leg&&hold.orderId===order.id&&hold.changeId===change.id&&hold.quoteId===q.id&&!hold.expiresAt&&vehicle.vin===candidate.vin&&vehicle.modelDefinitionId===candidate.modelDefinitionId&&vehicle.modelDefinition.modelYear===candidate.modelYear,409,'SCENE_TARGET_CHANGED');
 const oldCar=change.leg==='RETURN'&&vehicle.id===src.outbound.change.priorTerms.lessorSnapshot.vehicleId;
 ensure(vehicle.status==='PUBLISHED'||oldCar&&vehicle.status==='UNPUBLISHED',409,'SCENE_TARGET_CHANGED');
 const offer=change.leg==='RETURN'?assertMainCarSnapshot(booking.mainCarSnapshotJson):assertMainCarSnapshot((await tx.mainCarOfferVersion.findUniqueOrThrow({where:{id:s.sceneOfferVersionId}})).snapshot);
 ensure(offer.snapshotHash===(change.leg==='RETURN'?s.mainCarSnapshotHash:s.sceneSnapshotHash),409,'SCENE_TARGET_CHANGED');
 assertMainCarVehicle(offer,vehicle,change.leg==='OUTBOUND'&&s.scheduling?.scarcitySource!=='MODEL_PRICING');
 const window=s.amendmentProof?{...booking,endAt:new Date(s.effectiveReturnAt)}:booking;
 const at=h.actualAt??new Date(change.leg==='OUTBOUND'?s.startAt:window.endAt),day=shanghaiDay(at);
 ensure(scenarioDeliveryInWindow(window,change.leg,at),409,'SCENE_DELIVERY_WINDOW_CHANGED','实际交付须位于对应的已确认服务期内');
 if(change.leg==='OUTBOUND')await requireSceneVehicleWindow(tx,vehicle.id,at,window.endAt,[hold.id]);
 ensure(day<=candidate.lessorSnapshot.leaseRange.endDate,409,'SCENE_AUTHORIZATION_EXPIRED');
 await verifyScenarioVehicleAuthority(tx,candidate,day,{startsAt:at,endsAt:change.leg==='OUTBOUND'?window.endAt:window.serviceEndAt});
 await requireVehicleUnrestricted(tx,vehicle.id,'DELIVERY');
 const coverage=await deliveryCoverageAt(tx,vehicle.id,offer.productVersionId,at);
 ensure(coverage.ready,409,coverage.blockers[0]?.code??'INSURANCE_COVERAGE_REQUIRED');
 return {...src,proof,hold,coverageEvidence:{checkedAt:at.toISOString(),productVersionId:offer.productVersionId,vehicleId:vehicle.id,policyVersionIds:coverage.policyVersionIds,requirementIds:coverage.requirementIds}};
}
