import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {PaymentGateway,parsePaymentSuccessTime} from '../common/gateways';
import {requireMainCarTransactions} from '../luxury-maincar/readiness';
import {advanceToHandover} from '../orders/readiness';
import {recordSimpleRevenuePayment} from '../partners/simple-revenue';
import {assertPaymentIdentity} from './payment-identity';
import {remainingBillPayment} from './receivable-state';

export type InitialAttempt={id:string;totalFen:number};
export type CheckBill=(tx:any,bill:any,order:any)=>Promise<void>;
export const tradeId=(payment:any):string=>payment.receiptPaymentId??payment.id;
export const tradeAmount=(payment:any):number=>payment.receiptTotal??payment.amount;

export async function initialItems(tx:any,bill:any,order:any,check:CheckBill,attempt?:InitialAttempt,receipt=false){
 const first=(bill.type==='DEPOSIT'&&bill.sequence===0)||(bill.type==='SUBSCRIPTION'&&bill.sequence===1);
 if(!attempt&&(!first||order.businessKind!=='LUXURY_MAINCAR'))return;
 const row=await tx.mainCarCheckout.findUnique({where:{id:order.id}});
 if(!attempt){
  ensure(!row,409,'MAINCAR_INITIAL_PAYMENT_REQUIRED','请到本单确认首月订阅费和履约保证金后合计支付');
  return;
 }
 if(!receipt)requireMainCarTransactions();
 ensure(first&&row?.phase==='APPROVED'&&row.orderId===order.id&&attempt.id===order.id&&row.customerId===order.customerId
   &&order.businessKind==='LUXURY_MAINCAR'&&order.status==='AWAITING_PAYMENT'&&order.contractMode==='ELECTRONIC'
   &&bill.type==='SUBSCRIPTION'&&bill.customerId===row.customerId&&bill.amount===row.monthlyFen
   &&row.reviewSnapshot.commercialHash===order.finalPlanSnapshot.commercialHash
   &&row.depositFen===order.finalPlanSnapshot.depositAmount&&row.monthlyFen===order.finalPlanSnapshot.monthlyFeeAmount,
   409,'MAINCAR_INITIAL_SOURCE','请核对已签约方案与首期账单');
 const total=row.monthlyFen+row.depositFen;
 ensure(attempt.totalFen===total&&Number.isSafeInteger(total)&&total>0&&total<=2147483647,409,'MAINCAR_PAYMENT_TOTAL','合计金额已变化，请重新核对');
 const deposits=await tx.bill.findMany({where:{orderId:order.id,type:'DEPOSIT'}});
 const deposit=deposits[0];
 ensure(deposits.length===(row.depositFen>0?1:0)&&(!deposit||(deposit.customerId===row.customerId&&deposit.sequence===0&&deposit.amount===row.depositFen)),
  409,'MAINCAR_INITIAL_SOURCE','履约保证金与签约金额不一致');
 for(const item of deposit?[bill,deposit]:[bill]){
  await check(tx,item,order);
  ensure(!item.paidAmount&&item.amount===await remainingBillPayment(tx,item,order),409,'MAINCAR_INITIAL_CHANGED','首期费用需核对');
 }
 return {total,deposit};
}

// A single WeChat trade backs two bill-level cash facts. The order lock is
// already held. Validate both before allocating either or advancing delivery.
export async function settleInitial(tx:any,p:any,event:any,gateway:PaymentGateway,check:CheckBill,now:Date){
 const other=await tx.payment.findUnique({where:{receiptPaymentId:p.id},include:{bill:true}});
 ensure(!p.receiptPaymentId&&other&&p.receiptTotal===other.receiptTotal&&p.amount+other.amount===p.receiptTotal
  &&p.bill.type==='SUBSCRIPTION'&&other.bill.type==='DEPOSIT'&&other.customerId===p.customerId
  &&p.bill.orderId===other.bill.orderId&&p.status===other.status&&p.providerTransactionId===other.providerTransactionId,
  409,'PAYMENT_MISMATCH','合计支付凭据不一致');
 assertPaymentIdentity(other,event,gateway);
 const success=event.status==='SUCCEEDED';
 ensure(!success||event.transactionId,409,'PAYMENT_MISMATCH','渠道交易号缺失');
 const succeededAt=success?parsePaymentSuccessTime(event.succeededAt,now):undefined;
 const orderId=p.bill.orderId;
 const where={id:{in:[p.id,other.id]}};
 if(p.status==='SUCCEEDED'){
  ensure(!success||event.transactionId===p.providerTransactionId,409,'PAYMENT_MISMATCH','支付交易号不匹配');
  if(!p.succeededAt&&succeededAt)await tx.payment.updateMany({where:{...where,succeededAt:null},data:{succeededAt}});
  return tx.payment.findUniqueOrThrow({where:{id:p.id}});
 }
 if(!success){
  if(['FAILED','CLOSED'].includes(p.status))return p;
  await tx.payment.updateMany({where,data:{status:event.status}});
  return tx.payment.findUniqueOrThrow({where:{id:p.id}});
 }
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 let reason:string|null=null;
 try{
  const pair=await initialItems(tx,p.bill,order,check,{id:orderId,totalFen:p.receiptTotal},true);
  ensure(pair?.deposit?.id===other.billId&&p.bill.amount===p.amount&&other.bill.amount===other.amount,
    409,'MAINCAR_INITIAL_CHANGED','首期账单已变更');
 }catch(error){
  if(!(error instanceof HttpException))throw error;
  reason=(error.getResponse() as any)?.error?.code||'MAINCAR_INITIAL_CHANGED';
 }
 await tx.payment.updateMany({where,data:{status:'SUCCEEDED',providerTransactionId:event.transactionId,succeededAt:succeededAt??null,
   reconciliationRequired:!!reason,reconciliationReason:reason,revision:{increment:1}}});
 // A late, verified receipt is a cash fact even if its automatic use is blocked.
 await tx.depositEntry.create({data:{customerId:p.customerId,orderId,paymentId:other.id,type:'RECEIPT',amount:other.amount}});
 for(const item of [p,other]){
  if(!reason)await tx.bill.update({where:{id:item.billId},data:{status:'PAID',paidAmount:item.amount}});
  await recordSimpleRevenuePayment(tx,item.id);
  await audit(tx,'payment-provider','PAYMENT_STATUS','payments',item.id,
    {status:'SUCCEEDED',amount:item.amount,receiptId:p.id,total:p.receiptTotal,reconciliationReason:reason},'PROVIDER');
 }
 if(p.bill.luxurySegmentId)await(await import('../luxury-subscription/finance-cancellation')).prepareSegmentReductionRefunds(tx,p.billId);
 if(!reason)await advanceToHandover(tx,orderId);
 await notify(tx,p.customerId,reason?'首期到账待核对':'首期付款已确认',reason?'款项已收到，请勿重复支付。':'首月订阅费与履约保证金均已到账。','orders',orderId);
 return tx.payment.findUniqueOrThrow({where:{id:p.id}});
}
