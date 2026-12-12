import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {refundObligationReadiness} from '../billing/refund-obligations';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {segmentedExitFacts} from '../luxury-scenarios/finance-exit';
import {EntitlementService} from '../entitlements/service';
import {subscriptionSource} from './read';
import {shanghaiDay} from '../usage/rules';
import {readCompletedSegmentCustody} from './scene-return';

/** A pause or minimum commitment settlement never closes the annual order. */
export async function subscriptionClosureReadiness(tx:any,orderId:string){
 const {order,subscription:s}=await subscriptionSource(tx,orderId);
 if(!s.closedAt||!['EXPIRED','TERMINATED'].includes(s.status))return {terminal:false,orderStatus:order.status,blockers:[] as string[]};
 const facts=await segmentedExitFacts(tx,order),blockers=[...facts.blockers];
 if(await tx.luxuryCustomerChargeClaim.count({where:{orderId,status:{notIn:['EXECUTED','REJECTED']}}}))blockers.push('CUSTOMER_CHARGE_UNRESOLVED');
 const refunds=await refundObligationReadiness(tx,orderId);
 if(refunds.items.some((r:any)=>r.remainingAmount||r.requiresRefundSourceReview))blockers.push('SUBSCRIPTION_REFUND_PENDING');
 const bills=await tx.bill.findMany({where:{orderId,customerId:s.customerId,status:{not:'VOID'}},include:billBalanceInclude});
 if(bills.some((b:any)=>!['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(b.type)&&balanceFromBill(b).cashRefundDueAmount))blockers.push('SUBSCRIPTION_REFUND_PENDING');
 if(await tx.luxuryScenarioBooking.count({where:{orderId,closedAt:null}}))blockers.push('SUBSCRIPTION_SCENE_PENDING');
 if(await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}))blockers.push('SUBSCRIPTION_CHANGE_PENDING');
 if(await tx.serviceRequest.count({where:{orderId,status:{notIn:['COMPLETED','CANCELLED']}}})||await tx.entitlementReservation.count({where:{orderId,status:'RESERVED'}}))blockers.push('SUBSCRIPTION_SERVICE_PENDING');
 const payouts=await tx.compensationPayout.findMany({where:{orderId,customerId:s.customerId}});
 if(payouts.some((p:any)=>p.amount>p.cancelledAmount&&(p.status!=='CONFIRMED'||!p.paidAt||!p.receiptKey||!p.reviewedBy)))blockers.push('SUBSCRIPTION_COMPENSATION_PENDING');
 for(const row of await tx.luxurySegmentResponsibilitySettlement.findMany({where:{orderId,customerId:s.customerId,status:'EXECUTED'}})){
  if(!row.source.amounts.compensationAmount)continue;
  if(row.payoutStatus!=='CONFIRMED'||!row.payoutPaidAt||!row.payoutReviewedBy||!row.payoutReceiptKey)blockers.push('SUBSCRIPTION_COMPENSATION_PENDING');
  else await(await import('./responsibility-payout')).verifyOrdinaryPayout(tx,row);
 }
 return {terminal:true,orderStatus:order.status,blockers:[...new Set(blockers)]};
}

export async function finalizeSubscriptionOrder(tx:any,orderId:string,actorId:string){
 const readiness=await subscriptionClosureReadiness(tx,orderId);
 if(!readiness.terminal)return readiness;
 const status=readiness.blockers.length?'SETTLING':'COMPLETED';
 ensure(readiness.orderStatus!=='COMPLETED'||status==='COMPLETED',409,'SUBSCRIPTION_CLOSURE_CHANGED','已完成订单的结算来源发生变化，请核对');
 if(readiness.orderStatus!==status){
  await tx.order.update({where:{id:orderId},data:{status,revision:{increment:1}}});
  await audit(tx,actorId,'SUBSCRIPTION_ORDER_'+status,'orders',orderId,{blockers:readiness.blockers});
 }
 const account=await tx.usageAccount.findUnique({where:{orderId}});
 if(account&&account.packStatus!=='EXPIRED'){
  const segment=await tx.luxuryServiceSegment.findFirst({where:{orderId,status:'RETURNED'},orderBy:{actualReturnAt:'desc'}});
  const custody=segment?await readCompletedSegmentCustody(tx,await tx.order.findUniqueOrThrow({where:{id:orderId}}),segment):null;
  await tx.usageAccount.update({where:{id:account.id},data:{packStatus:'EXPIRED',revision:{increment:1},...(custody?{returnedOn:new Date(shanghaiDay(custody.receivedAt)),returnReadingKm:custody.readingKm}:{})}});
 }
 await new EntitlementService().expire(tx,orderId);
 return {...readiness,orderStatus:status};
}
