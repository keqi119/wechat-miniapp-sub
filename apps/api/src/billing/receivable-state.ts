import {balanceFromBill,billBalanceInclude} from './bill-balance';
import {receivableCash} from './receivable-cash';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {lockOrder} from '../offline-documents/readiness';
import {readDeliveryFunding} from '../orders/readiness';

export {receivableCash} from './receivable-cash';

/** Amendments, terminal settlements and purchased rights own separate obligation ledgers. */
export async function ordinaryReceivableScope(tx:any,bill:any,order:any){
 if(order?.businessKind==='LUXURY_BLIND_BOX')return false;
 if(!order||order.id!==bill.orderId||order.customerId!==bill.customerId||!['SUBSCRIPTION','DEPOSIT','EXTRA_FEE','RETURN_SETTLEMENT'].includes(bill.type)||!['PENDING','PAID'].includes(bill.status)||bill.serviceStageId||order.effectiveTermsVersionId||['CANCELLED','COMPLETED','SETTLING'].includes(order.status))return false;
 if(await tx.orderChange.count({where:{orderId:order.id,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}))return false;
 if(await tx.serviceObligation.count({where:{orderId:order.id,OR:[{chargeBillId:bill.id},{sourceBillIds:{has:bill.id}}]}}))return false;
 if(await tx.returnSettlement.findFirst({where:{orderId:order.id},select:{id:true}}))return false;
 if(await tx.vehicleReceiptEvent.findFirst({where:{orderId:order.id,isCurrent:true},select:{id:true}}))return false;
 return true;
}

async function hasLuxuryBalance(tx:any,bill:any,order:any){
 if(order?.businessKind!=='LUXURY_MAINCAR'||order.customerId!==bill.customerId||order.id!==bill.orderId||!['PENDING','PAID'].includes(bill.status))return false;
 if(order.finalPlanSnapshot?.mainCarSnapshot?.schema==='LUXURY_MAINCAR_SEGMENTED_V1'&&['SUBSCRIPTION','DEPOSIT','DEPOSIT_ADJUSTMENT','EXTRA_FEE','MILEAGE_EXCESS','LUXURY_SUBSCRIPTION_SETTLEMENT'].includes(bill.type))return true;
 if(['LUXURY_SCENE','LUXURY_EXTENSION','LUXURY_SETTLEMENT'].includes(bill.type))return true;
 if(bill.type==='SUBSCRIPTION'&&['ACTIVE','AWAITING_HANDOVER','AWAITING_PAYMENT'].includes(order.status)
  &&!await tx.serviceObligation.count({where:{orderId:order.id,OR:[{chargeBillId:bill.id},{sourceBillIds:{has:bill.id}}]}})
  &&!await tx.orderChange.count({where:{orderId:order.id,kind:{notIn:['LUXURY_SCENE','LUXURY_SCENE_AMENDMENT']},status:{notIn:['APPLIED','CANCELLED','REJECTED']}}})
  &&!await tx.vehicleReceiptEvent.findFirst({where:{orderId:order.id,isCurrent:true},select:{id:true}}))return true;
 return (bill.credits?.length??await tx.billCredit.count({where:{billId:bill.id}}))>0||(bill.adjustments?.length??await tx.billAdjustment.count({where:{billId:bill.id}}))>0;
}
export async function remainingBillPayment(tx:any,bill:any,order:any){
 const drawMinimum=bill.type==='BLIND_BOX_MINIMUM'||bill.type==='BLIND_BOX_TERMINATION';
 if(drawMinimum)ensure(order?.businessKind==='LUXURY_BLIND_BOX'&&order.status==='SETTLING'&&
  bill.orderId===order.id&&bill.customerId===order.customerId,409,'DRAW_MINIMUM_ORDER');
 const managed=drawMinimum||await hasLuxuryBalance(tx,bill,order);
 if(!managed&&!await ordinaryReceivableScope(tx,bill,order))return bill.paidAmount===0?bill.amount:0;
 const full=await tx.bill.findUniqueOrThrow({where:{id:bill.id},include:billBalanceInclude}),cash=receivableCash(full);
 ensure(cash.valid&&cash.net===bill.paidAmount,409,'BILL_FUNDS_REVIEW','账单收退款需核对后再支付');
 ensure(!cash.refundPending,409,'BILL_REFUND_PENDING','退款处理中，请待结果确认后再支付');
 return balanceFromBill(full).payableAmount;
}

/** Must be called in a transaction; order lock serializes callbacks, repayment and repair. */
export async function reconcileOrdinaryReceivable(tx:any,billId:string,actorId='payment-provider',actorType='PROVIDER'){
 const reference=await tx.bill.findUniqueOrThrow({where:{id:billId}});await lockOrder(tx,reference.orderId);
 const bill=await tx.bill.findUniqueOrThrow({where:{id:billId},include:billBalanceInclude}),order=await tx.order.findUniqueOrThrow({where:{id:bill.orderId}});
 const returnedRent=order.businessKind==='LUXURY_BLIND_BOX'&&order.customerId===bill.customerId&&
  ['SETTLING','COMPLETED'].includes(order.status)&&bill.type==='SUBSCRIPTION'&&bill.status==='PAID'&&
  bill.payments.some((p:any)=>p.refunds.some((r:any)=>r.status==='SUCCEEDED'&&r.obligation?.sourceKind==='DRAW_EXIT_RENT'));
 if(!returnedRent&&!await hasLuxuryBalance(tx,bill,order)&&!await ordinaryReceivableScope(tx,bill,order))return{changed:false,reason:'MANAGED_OBLIGATION'};
 const cash=receivableCash(bill);if(!cash.valid)return{changed:false,reason:'MONEY_REVIEW_REQUIRED'};
 const balance=balanceFromBill(bill),status=balance.payableAmount===0?'PAID':'PENDING',before={status:bill.status,paidAmount:bill.paidAmount},after={status,paidAmount:cash.net};
 if(returnedRent)ensure(balance.serviceReductionAmount===cash.returned&&balance.payableAmount===0&&
   !balance.cashRefundDueAmount,409,'BILL_FUNDS_REVIEW','请核对末月已退租金与实际入账金额');
 let changed=false;
 if(before.status!==after.status||before.paidAmount!==after.paidAmount){
  ensure((await tx.bill.updateMany({where:{id:bill.id,status:bill.status,paidAmount:bill.paidAmount,amount:bill.amount},data:after})).count===1,409,'BILL_CHANGED','账单已变化，请刷新');
  await audit(tx,actorId,'RECALCULATE_BILL_RECEIVABLE','bills',bill.id,{orderId:order.id,before,after,receivedAmount:cash.received,refundedAmount:cash.returned,...(balance.depositReturnedAmount?{depositReturnedAmount:balance.depositReturnedAmount}:{}),outstandingAmount:balance.payableAmount},actorType);changed=true;
 }
 if(order.status==='AWAITING_HANDOVER'&&(bill.type==='DEPOSIT'||bill.type==='SUBSCRIPTION'&&bill.sequence===1)&&!(await readDeliveryFunding(tx,order)).ready){
  const delivered=await tx.handover.count({where:{orderId:order.id,type:'DELIVERY',status:'COMPLETED'}}),usage=await tx.usageAccount.findUnique({where:{orderId:order.id}});
  if(!delivered&&!usage&&!order.currentAssignmentId){
   ensure((await tx.order.updateMany({where:{id:order.id,status:'AWAITING_HANDOVER',revision:order.revision},data:{status:'AWAITING_PAYMENT',revision:{increment:1}}})).count===1,409,'ORDER_CHANGED','订单已变化，请刷新');
   await audit(tx,actorId,'RETURN_TO_PAYMENT_AFTER_REFUND','orders',order.id,{billId:bill.id,before:'AWAITING_HANDOVER',after:'AWAITING_PAYMENT'},actorType);
  }
 }
 return{changed,before,after,outstandingAmount:balance.payableAmount};
}
