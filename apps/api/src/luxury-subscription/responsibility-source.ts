import {assertNoEffectiveCustomerBreach} from './breach-source';
import {ensure} from '../common/errors';
import {HttpException} from '@nestjs/common';
import {canonicalHash} from '../customers/types';
import {subscriptionSource,assertSegmentSource} from './read';
import {ordinaryReturnFacts} from './responsibility-policy';
import {currentPhysicalReceipt} from '../offline-documents/vehicle-receipt';
import {requireOnlineConfirmation,readEvidenceBytes} from '../operations/online-handover';
import {billBalanceInclude} from '../billing/bill-balance';
import {readTermination} from '../orders/termination';
import {verifyEvidence04} from '../orders/cancellation04-source';
import {readSceneServiceSource} from '../luxury-scenarios/service-source';
import {requireScenarioLegSource} from '../luxury-scenarios/source';
import {isMonthlyMainCar,monthlyBillingPolicy,prepaidMonthMs} from './monthly-policy';
import {monthlySegmentEndAt} from './monthly-source';
import {monthlyRentAccounts,monthlyRentBills} from './monthly-rent';

/** A resumed segment may consume a prepaid bill from the prior delivery. Never waive the prior delivery's share. */
export function monthlyResponsibilityBills(s:any,segment:any,bills:any[]){
 assertSegmentSource(segment,s);
 const elapsed=segment.snapshot.elapsedMs,offset=elapsed%prepaidMonthMs,first=Math.floor(elapsed/prepaidMonthMs);
 const actual=Math.min(+segment.actualReturnAt,+monthlySegmentEndAt(segment,s.validUntil)) - +segment.actualDeliveryAt;
 ensure(segment.status==='RETURNED'&&actual>=0,409,'RESPONSIBILITY_RETURN_SOURCE');
 const {live}=monthlyRentAccounts(s,bills);
 const startedMonths=Math.ceil((offset+actual)/prepaidMonthMs);
 const scoped=live.slice(first,first+Math.max(1,startedMonths));
 ensure(scoped.length===Math.max(1,startedMonths)&&scoped.every(b=>b.luxurySegmentId),409,'RESPONSIBILITY_BILL_SOURCE');
 // Include the next prepaid bill only when it was issued for this delivery, not on a later restart.
 const extra=live[first+scoped.length];
 if(extra?.luxurySegmentId===segment.id&&extra.status==='PAID')scoped.push(extra);
 return {startedMonths,bills:scoped.map((b,i)=>({...b,month:first+i+1,
  maxReductionAmount:i===0?Number(BigInt(b.amount)*BigInt(prepaidMonthMs-offset)/BigInt(prepaidMonthMs)):b.amount}))};
}

export async function readOrdinaryResponsibilitySource(tx:any,orderId:string,segmentId:string,actor:any){
 const {order,subscription}=await subscriptionSource(tx,orderId);
 ensure(actor.role!=='CUSTOMER'||actor.id===order.customerId,404,'NOT_FOUND');
 await assertNoEffectiveCustomerBreach(tx,order);
 const segment=await tx.luxuryServiceSegment.findFirst({where:{id:segmentId,orderId,customerId:order.customerId}});assertSegmentSource(segment,subscription);
 const initial=await readSceneServiceSource(tx,order,segmentId),h=await tx.handover.findUnique({where:{id:segment.returnHandoverId??''}});
 ensure(!h||!await tx.luxuryRecoveryCompletion?.findUnique({where:{handoverId:h.id}}),409,'RESPONSIBILITY_BREACH_SOURCE','客户严重违约收回应从对应全约结算处理');
 const assignment=h?.assignmentId?await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId}}):null,receipt=await currentPhysicalReceipt(tx,orderId,segmentId);
 let delivery=initial.delivery,restoration:any=null;
 if(assignment?.changeId){const restored=await requireScenarioLegSource(tx,assignment.changeId);ensure(restored.change.leg==='RETURN'&&restored.change.status==='APPLIED'&&restored.booking.termsSourceId===segmentId&&restored.booking.closedAt&&restored.change.deliveryHandoverId===assignment.deliveryHandoverId&&+restored.booking.closedAt<=+segment.actualReturnAt,409,'RESPONSIBILITY_SCENE_SOURCE');delivery=await tx.handover.findUnique({where:{id:assignment.deliveryHandoverId}});restoration={changeId:restored.change.id,bookingId:restored.booking.id,quoteId:restored.q.id,quoteHash:restored.q.commercialHash,deliveryHandoverId:delivery.id};}
 const physical=ordinaryReturnFacts(order,segment,delivery,h,assignment,receipt,restoration);
 await requireOnlineConfirmation(tx,delivery);await requireOnlineConfirmation(tx,h);
 const latest=await tx.vehicleReceiptEvent.findFirst({where:{handoverId:h.id},orderBy:{revision:'desc'}});
 ensure(latest?.id===receipt.id&&receipt.sourceSnapshot?.manifestHash===h.manifestHash,409,'RESPONSIBILITY_RETURN_SOURCE','收车更正尚未核清');
 ensure(!await tx.luxuryScenarioBooking.count({where:{orderId,customerId:order.customerId,termsSourceId:segmentId,OR:[{finalHandoverId:h.id},{closedAt:null}]}}),409,'RESPONSIBILITY_SCENE_SOURCE','场景车辆的责任应从对应场景结算');
 if(isMonthlyMainCar(order)){
  const selected=monthlyResponsibilityBills(subscription,segment,await monthlyRentBills(tx,subscription));
  const source={physical:{...physical,billingPolicy:monthlyBillingPolicy,elapsedMs:segment.snapshot.elapsedMs,
   months:selected.bills.length,startedMonths:selected.startedMonths},
   bills:selected.bills.map(({id,amount,sequence,month,luxurySegmentId,maxReductionAmount})=>({id,amount,sequence,month,luxurySegmentId,maxReductionAmount}))};
  return {order,subscription,segment,h,delivery,assignment,receipt,bills:selected.bills,source,sourceHash:canonicalHash(source)};
 }
 const bills=await tx.bill.findMany({where:{orderId,customerId:order.customerId,luxurySegmentId:segmentId,type:'SUBSCRIPTION'},orderBy:{sequence:'asc'},include:billBalanceInclude});
 ensure(bills.length===segment.months&&bills.every((b:any)=>b.amount===subscription.monthlyFeeAmount),409,'RESPONSIBILITY_BILL_SOURCE');
 const source={physical,bills:bills.map((b:any)=>({id:b.id,amount:b.amount,sequence:b.sequence}))};
 return {order,subscription,segment,h,delivery,assignment,receipt,bills,source,sourceHash:canonicalHash(source)};
}

export async function responsibilityLegalSource(tx:any,src:any,terminationId?:string){
 if(src.source.physical.reason!=='LEGAL_TERMINATION'){ensure(!terminationId,400,'RESPONSIBILITY_TERMINATION_SOURCE');return null;}
 ensure(terminationId,409,'RESPONSIBILITY_TERMINATION_REQUIRED','依法解除须引用已核验生效的解除事实');
 const {record,facts}=await readTermination(tx,terminationId),effective=facts.find((f:any)=>f.kind==='EFFECTIVE');
 ensure(record.orderId===src.order.id&&record.customerId===src.order.customerId&&effective&&+effective.occurredAt<=Date.now(),409,'RESPONSIBILITY_TERMINATION_SOURCE');
 ensure(!record.proposal?.breach,409,'RESPONSIBILITY_BREACH_SOURCE','客户严重违约解除不能作为客户无责退补依据');
 return {id:record.id,sourceHash:record.sourceHash,proposalHash:record.proposalHash,effectiveFactId:effective.id,effectiveFactHash:effective.factHash,effectiveAt:effective.occurredAt.toISOString()};
}
export async function verifyResponsibilityEvidence(tx:any,refs:any[]){
 await verifyEvidence04(tx,refs);
 for(const ref of refs){const file=await tx.storedFile.findUniqueOrThrow({where:{id:ref.id}});await readEvidenceBytes(file);}
}
export async function ordinaryResponsibilityAvailable(tx:any,orderId:string,segmentId:string){
 try{await readOrdinaryResponsibilitySource(tx,orderId,segmentId,{role:'SYSTEM'});return true;}
 catch(error){if(error instanceof HttpException&&[404,409].includes(error.getStatus()))return false;throw error;}
}
