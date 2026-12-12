import {applyCompensation,currentCompensationTargets} from './credits';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {billBalanceInclude,balanceFromBill} from './bill-balance';
import {receivableCash} from './receivable-state';
import {receiptState} from './receipt-state';
import {refundObligationPerformance} from './refund-obligations';
import {settlementDeadline} from '../luxury-scenarios/deadlines';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';

export async function reduceServiceBill(tx:any,row:any,line:any,billId:string,amount:number,ownerId:string,actorId=row.reviewedBy){
 const workingDays=isSegmentedMainCar(await tx.order.findUniqueOrThrow({where:{id:row.orderId}}))?7:3;
 const bill=await tx.bill.findUniqueOrThrow({where:{id:billId},include:billBalanceInclude}),before=balanceFromBill(bill),cash=receivableCash(bill);
 ensure(bill.orderId===row.orderId&&bill.customerId===row.customerId&&(bill.type==='SUBSCRIPTION'||line.direction===-1&&bill.type==='LUXURY_SETTLEMENT')&&bill.status!=='VOID'&&!cash.refundPending&&cash.net===bill.paidAmount&&!bill.payments.some((p:any)=>p.allocations.length||['CREATING','PENDING'].includes(p.status)),409,'BILL_FUNDS_REVIEW');
 ensure(amount>0&&amount<=before.effectiveReceivableAmount,409,'REDUCTION_LIMIT');
 const scope={orderId:row.orderId,customerId:row.customerId};
 let releaseNeeded=Math.max(0,before.creditAmount-Math.max(0,before.effectiveReceivableAmount-amount-cash.net));
 const released:{line:any;id:string;amount:number}[]=[];
 for(const c of bill.credits.slice().sort((a:any,b:any)=>a.id.localeCompare(b.id))){
  if(!releaseNeeded)break;
  const available=c.amount-c.releases.reduce((sum:number,r:any)=>sum+r.amount,0),part=Math.min(releaseNeeded,available);
  if(!part)continue;
  const r=await tx.billCreditRelease.create({data:{...scope,creditId:c.id,lineId:line.id,amount:part}});
  c.releases.push(r);released.push({...r,line:await tx.luxurySettlementLine.findUniqueOrThrow({where:{id:c.lineId}})});releaseNeeded-=part;
 }
 ensure(!releaseNeeded,409,'BILL_CREDIT_RELEASE_SOURCE');
 const adjustment=await tx.billAdjustment.create({data:{...scope,lineId:line.id,billId,amount}});
 const after=balanceFromBill({...bill,adjustments:[...bill.adjustments,adjustment]});
 if(after.payableAmount===0&&['PENDING','PAID'].includes(bill.status))await tx.bill.update({where:{id:billId},data:{status:'PAID'}});
 if(released.length){
  const eligible=await currentCompensationTargets(tx,row.orderId,row.customerId,+row.confirmedAt);
  for(const r of released)await applyCompensation(tx,r.line,eligible.filter((id:string)=>id!==billId),actorId,r);
 }
 let due=after.cashRefundDueAmount-before.cashRefundDueAmount;
 for(const p of bill.payments.filter((p:any)=>p.status==='SUCCEEDED').sort((a:any,b:any)=>a.id.localeCompare(b.id))){
  if(!due)break;
  ensure(p.succeededAt&&p.providerTransactionId&&!p.reconciliationRequired,409,'REFUND_PAYMENT_SOURCE');
  let available=receiptState(p).retained;
  for(const old of await tx.refundObligation.findMany({where:{paymentId:p.id}})){
   const performance=await refundObligationPerformance(tx,old);
   const unpaid=old.amount-performance.completedAmount;
   if(line.kind==='UNPERFORMED_SERVICE_REDUCTION'&&old.sourceKind==='RETURN'&&old.source.refs?.periodSequence===bill.sequence){
    due-=Math.min(due,unpaid);
   }
   available-=unpaid;
  }
  const part=Math.min(due,available);if(part<=0)continue;
  const source={originalPaymentAmount:p.amount,settlementId:row.id,settlementHash:row.sourceHash,lineId:line.id,adjustmentId:adjustment.id,billId,paymentId:p.id,refs:{baselineRefundIds:p.refunds.filter((r:any)=>r.status==='SUCCEEDED').map((r:any)=>r.id)}};
  const sourceKey=canonicalHash(source),deadline=settlementDeadline(row.confirmedAt,workingDays)!;
  const obligation=await tx.refundObligation.create({data:{...scope,ownerId,paymentId:p.id,amount:part,sourceId:line.id,sourceKind:'LUXURY_REDUCTION',sourceKey,debtKey:sourceKey,factAt:row.confirmedAt,amountConfirmedAt:row.confirmedAt,triggerAt:row.confirmedAt,workingDays,policyVersion:workingDays===7?'LUXURY_MAINCAR_SEGMENTED_V1':'LUXURY_SCENE_V1',source,sourceHash:sourceKey}});
  if(deadline.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:obligation.id,dueAt:new Date(deadline.dueAt),calculation:deadline}});
  due-=part;
 }
 ensure(due===0,409,'REFUND_CAPACITY_SOURCE');
}
