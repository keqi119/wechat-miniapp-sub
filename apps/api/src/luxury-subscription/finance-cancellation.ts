import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {refundCashState} from '../billing/refund-proof';
import {settlementDeadline} from '../luxury-scenarios/deadlines';
import {assertNotAssetFiles} from '../files/asset-files';
import {readEvidenceBytes} from '../operations/online-handover';
export async function prepareSegmentReductionRefunds(tx:any,billId:string){
 const bill=await tx.bill.findUniqueOrThrow({where:{id:billId},include:{...billBalanceInclude,order:true}});
 const reduction=await tx.luxurySegmentBillReduction.findFirst({where:{billId}});
 if(!reduction)return;
 ensure(reduction.orderId===bill.orderId&&reduction.customerId===bill.customerId&&reduction.sourceHash===canonicalHash(reduction.source)&&reduction.amount>0&&reduction.amount<=bill.amount,409,'SEGMENT_REDUCTION_SOURCE');
 const ownerId=bill.order.finalPlanSnapshot?.lessorSnapshot?.ownerId;ensure(ownerId,409,'SEGMENT_REDUCTION_SOURCE');
 const oldObligations=await tx.refundObligation.findMany({where:{orderId:bill.orderId,customerId:bill.customerId,paymentId:{in:bill.payments.map((p:any)=>p.id)}},include:{refunds:true}});
 let due=Math.max(0,bill.payments.filter((p:any)=>p.status==='SUCCEEDED').reduce((n:number,p:any)=>n+p.amount-refundCashState(p.refunds).actualRefunded,0)-(bill.amount-reduction.amount))-oldObligations.reduce((n:number,o:any)=>n+Math.max(0,o.amount-refundCashState(o.refunds).actualRefunded),0);
 for(const p of bill.payments.filter((p:any)=>p.status==='SUCCEEDED')){
  if(due<=0)break;
  ensure(p.providerTransactionId&&p.succeededAt&&p.customerId===bill.customerId,409,'REFUND_PAYMENT_SOURCE');
  const cash=refundCashState(p.refunds);ensure(!cash.hasConflict,409,'REFUND_PAYMENT_SOURCE');
  const sourceKey=canonicalHash({reductionId:reduction.id,paymentId:p.id}),old=await tx.refundObligation.findUnique({where:{sourceKey}});if(old)continue;
  const reserved=(await tx.refundObligation.findMany({where:{paymentId:p.id},include:{refunds:true}})).reduce((n:number,o:any)=>n+o.amount-refundCashState(o.refunds).actualRefunded,0);
  const amount=Math.min(due,Math.max(0,p.amount-cash.actualRefunded-reserved));if(!amount)continue;
  const confirmedAt=new Date(Math.max(+reduction.confirmedAt,+p.succeededAt));
  const source={originalPaymentAmount:p.amount,paymentId:p.id,billId:bill.id,reductionId:reduction.id,reductionHash:reduction.sourceHash,refs:{segmentId:reduction.segmentId,baselineRefundIds:p.refunds.filter((r:any)=>r.status==='SUCCEEDED').map((r:any)=>r.id)}};
  const o=await tx.refundObligation.create({data:{orderId:bill.orderId,customerId:bill.customerId,ownerId,paymentId:p.id,amount,sourceKind:'SEGMENT_REDUCTION',sourceId:reduction.id,sourceKey,debtKey:sourceKey,factAt:confirmedAt,amountConfirmedAt:confirmedAt,triggerAt:confirmedAt,workingDays:7,policyVersion:'LUXURY_MAINCAR_SEGMENTED_V1',source,sourceHash:canonicalHash(source)}});
  const deadline=settlementDeadline(confirmedAt,7)!;if(deadline.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:o.id,dueAt:new Date(deadline.dueAt),calculation:deadline}});
  due-=amount;
 }
}
export async function applySegmentBillReduction(tx:any,order:any,segment:any,bill:any,amount:number,actorId:string,reason:string,confirmedAt:Date,refs:any={}){
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&bill.orderId===order.id&&bill.customerId===order.customerId&&['SUBSCRIPTION','LUXURY_SCENE'].includes(bill.type)&&Number.isSafeInteger(amount)&&amount>0&&amount<=bill.amount,409,'SEGMENT_REDUCTION_SOURCE');
 const balance=balanceFromBill(bill);ensure(!balance.creditAmount&&!balance.depositAppliedAmount&&!balance.serviceReductionAmount&&!bill.payments.some((p:any)=>p.allocations?.length||['CREATING','PENDING'].includes(p.status)||p.reconciliationRequired),409,'SEGMENT_REDUCTION_REVIEW');
 const source={orderId:order.id,customerId:order.customerId,segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,billId:bill.id,amount,reason,refs};
 await tx.luxurySegmentBillReduction.create({data:{orderId:order.id,customerId:order.customerId,segmentId:segment.id,billId:bill.id,amount,reason,source,sourceHash:canonicalHash(source),createdBy:actorId,confirmedAt}});
 await prepareSegmentReductionRefunds(tx,bill.id);
 const updated=await tx.bill.findUniqueOrThrow({where:{id:bill.id},include:billBalanceInclude}),next=balanceFromBill(updated);
 await tx.bill.update({where:{id:bill.id},data:{status:next.payableAmount?'PENDING':'PAID'}});
}
async function reduceUnperformed(tx:any,order:any,segment:any,actorId:string,bills:any[],reason:string,confirmedAt:Date){
 for(const b of bills){
  ensure(b.orderId===order.id&&b.customerId===order.customerId&&b.luxurySegmentId===segment.id&&b.type==='SUBSCRIPTION',409,'SEGMENT_REDUCTION_SOURCE');
  const existing=await tx.luxurySegmentBillReduction.findFirst({where:{billId:b.id,segmentId:segment.id}});
  if(!existing){
   const bal=balanceFromBill(b);ensure(bal.creditAmount===0&&!(bal.depositAppliedAmount??0)&&bal.serviceReductionAmount===0&&!b.payments.some((p:any)=>p.allocations?.length),409,'SEGMENT_REDUCTION_REVIEW','已有抵扣或减免须先核对来源');
   const source={orderId:order.id,customerId:order.customerId,segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,billId:b.id,amount:b.amount,reason,actualReturnAt:segment.actualReturnAt?.toISOString()??null};
   await tx.luxurySegmentBillReduction.create({data:{orderId:order.id,customerId:order.customerId,segmentId:segment.id,billId:b.id,amount:b.amount,reason,source,sourceHash:canonicalHash(source),createdBy:actorId,confirmedAt}});
  }else ensure(existing.amount===b.amount&&existing.sourceHash===canonicalHash(existing.source),409,'SEGMENT_REDUCTION_SOURCE');
  await tx.bill.update({where:{id:b.id},data:{status:b.paidAmount?'PAID':'VOID'}});
  await prepareSegmentReductionRefunds(tx,b.id);
 }
}
export async function cancelSegmentBills(tx:any,order:any,segment:any,actorId:string,input:{costAmount?:number;evidenceFileIds?:string[];reason?:string}){
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&!segment.actualDeliveryAt&&['REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(segment.status),409,'SEGMENT_CANCEL_SOURCE');
 const cost=input.costAmount??0,ids=input.evidenceFileIds??[];ensure(Number.isSafeInteger(cost)&&cost>=0&&cost<=2147483647,409,'SEGMENT_CANCEL_COST');
 if(cost){
  ensure(ids.length>0&&new Set(ids).size===ids.length,409,'SEGMENT_CANCEL_COST_EVIDENCE');await assertNotAssetFiles(tx,ids);
  const files=await tx.storedFile.findMany({where:{id:{in:ids},adminId:actorId,purpose:'evidence'}});ensure(files.length===ids.length,409,'SEGMENT_CANCEL_COST_EVIDENCE');
  for(const f of files)await readEvidenceBytes(f);
  const key='segment-cancel-cost:'+segment.id,old=await tx.bill.findFirst({where:{orderId:order.id,idempotencyKey:key}});
  if(old)ensure(old.amount===cost&&canonicalHash(old.evidenceFileIds)===canonicalHash(ids),409,'SEGMENT_CANCEL_COST_CHANGED');
  else{const max=await tx.bill.aggregate({where:{orderId:order.id,type:'EXTRA_FEE'},_max:{sequence:true}});await tx.bill.create({data:{orderId:order.id,customerId:order.customerId,luxurySegmentId:segment.id,type:'EXTRA_FEE',sequence:(max._max.sequence??0)+1,amount:cost,dueDate:new Date(new Date().toISOString().slice(0,10)),description:'确认预约后取消：有据已发生且无法避免成本；'+(input.reason??''),evidenceFileIds:ids,createdBy:actorId,idempotencyKey:key,status:'DRAFT'}});}
 }
 const bills=await tx.bill.findMany({where:{orderId:order.id,luxurySegmentId:segment.id,type:'SUBSCRIPTION'},include:billBalanceInclude});
 await reduceUnperformed(tx,order,segment,actorId,bills,'UNDELIVERED_RESERVATION_CANCELLED',new Date());
 return {cancelledBillIds:bills.map((b:any)=>b.id),refundReviewRequired:bills.some((b:any)=>b.payments.length>0)};
}
export async function refundUnstartedSegmentMonths(tx:any,order:any,segment:any,actorId:string,chargedMonths:number){
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&segment.actualReturnAt&&Number.isInteger(chargedMonths)&&chargedMonths>=1&&chargedMonths<=segment.months,409,'SEGMENT_REDUCTION_SOURCE');
 const bills=await tx.bill.findMany({where:{orderId:order.id,luxurySegmentId:segment.id,type:'SUBSCRIPTION'},orderBy:{sequence:'asc'},include:billBalanceInclude});
 ensure(bills.length===segment.months,409,'SEGMENT_REDUCTION_SOURCE');
 await reduceUnperformed(tx,order,segment,actorId,bills.slice(chargedMonths),'UNSTARTED_MONTH_AFTER_VOLUNTARY_RETURN',segment.actualReturnAt);
 return {reducedBillIds:bills.slice(chargedMonths).map((b:any)=>b.id)};
}
