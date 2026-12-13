import type {Order,Prisma} from '@prisma/client';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {receivableCash} from '../billing/receivable-cash';
import {refundCashState} from '../billing/refund-proof';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {performanceFor} from '../luxury-blindbox/designation-performance-source';
import {checkedObligations} from '../luxury-blindbox/designation-refunds';
import {settlementSource} from '../luxury-blindbox/designation-settlement-source';
import {guardRetentionBill} from '../luxury-blindbox/retention-billing';
import {retentionBillType} from '../luxury-blindbox/retention';
import {additionalSource,projectAdditional,retainedIntervals,type SpecialReceipt} from './rent-additional-policy';
import type {RentDrive} from './rent-performance-policy';
import {paidBaseRent} from './rent-service-funds';
import {postingMonth} from './rent-base-claim';
import {additionalClaimKey} from './rent-additional-claim';
import {scopedRentDrive} from './rent-service-preview';
import {verifyReceiptSources} from './rent-service-source';

type Tx=Prisma.TransactionClient;
type Kind=SpecialReceipt['kind'];
function wait(kind:Kind,state:'REVIEW'|'FUNDS'|'AGREEMENT'|'NONE'){
 return {kind,state};
}
async function designated(tx:Tx,d:RentDrive,now:Date,approvalId?:string){
 const kind='DESIGNATION';
 const t=await tx.luxuryBlindBoxDesignationTransfer.findUnique({where:{handoverId:d.deliveryId},
  include:{checkout:{select:{paymentId:true,offer:{select:{designationId:true}}}}}});
 additionalSource(t&&t.orderId===d.orderId&&t.customerId===d.customerId&&t.leg==='DESIGNATED_DELIVERY'&&t.checkout.paymentId);
 const v=await settlementSource(tx,{orderId:d.orderId,paymentId:t.checkout.paymentId,designationId:t.checkout.offer.designationId});
 const {approved:latest,p}=v,performance=await performanceFor(tx,v,now),facts=performance?.facts;
 additionalSource(!v.unapplied&&facts&&facts.checkoutId===t.checkoutId&&facts.deliveryId===d.deliveryId&&facts.returnId===d.returnId&&
  facts.assignmentId===d.id&&Date.parse(facts.deliveredAt)===d.startAt&&Date.parse(facts.returnedAt)===d.endAt&&
  v.f.stock.id===d.vehicleId&&v.f.manifest.vin===d.vin&&p.customerId===d.customerId&&p.succeededAt&&+p.succeededAt<=d.startAt);
 if(!latest||v.stage!=='APPROVED')return wait(kind,'REVIEW');
 // A confirmed C04 keeps its own approval and obligations. Always reconcile
 // the actual payment and refund ledger against the full current history.
 const index=approvalId===undefined?v.approvals.length-1:v.approvals.findIndex(a=>a.approval.id===approvalId);
 const approved=v.approvals[index];
 additionalSource(approved);
 const included=new Set(v.approvals.slice(0,index+1).map(a=>a.approval.id));
 additionalSource('usage' in approved.measure&&approved.approval.createdAt<=now&&approved.proposal.createdAt<=approved.approval.createdAt);
 const debts=await checkedObligations(tx,v);
 const bill=await tx.bill.findUniqueOrThrow({where:{id:p.billId},include:billBalanceInclude});
 const cash=receivableCash(bill);
 // The designated prepayment keeps its original gross paidAmount. B07
 // obligations and successful linked refunds account for the difference.
 const limit=latest.measure.refundFen;
 const linked=new Set(debts.flatMap(o=>o.refunds.map(r=>r.id)));
 if(!cash.valid||v.cash.hasConflict||v.cash.reserved>limit||v.cash.normalRefunded!==v.cash.actualRefunded||
  debts.some(o=>refundCashState(o.refunds).reserved>o.amount)||p.refunds.some(r=>!linked.has(r.id)||r.succeededAt&&r.succeededAt>now)||
  p.reconciliationRequired||cash.received!==p.amount||cash.received!==bill.paidAmount||
  cash.net+v.cash.actualRefunded!==p.amount||bill.customerId!==d.customerId||
  bill.status!=='PAID'||bill.adjustments.length||bill.credits.length||bill.depositApplications.length||bill.segmentReductions.length||
  bill.payments.some(x=>x.allocations.length||x.id!==p.id&&!['FAILED','CLOSED'].includes(x.status))||
  await tx.partnerRevenueEvent.count({where:{paymentId:p.id}}))return wait(kind,'FUNDS');
 const balance=balanceFromBill(bill);
 additionalSource(balance.serviceReductionAmount===limit&&balance.cashRefundDueAmount===limit-v.cash.actualRefunded);
 const line=projectAdditional(d,{kind,billId:bill.id,receiptHash:v.binding,decisionHash:approved.approval.sourceHash,
  lines:approved.measure.lines,cashFen:p.amount,depositFen:0});
 const payments=[{kind:'CASH' as const,id:p.id,paymentId:p.id,occurredAt:p.succeededAt.toISOString(),amountFen:p.amount,sourceHash:v.binding}];
 // Keep the approved reduction and original payment separate. Executing
 // the approved refund does not itself change the signed rental base.
 const decision={id:approved.approval.id,sourceHash:approved.approval.sourceHash,decidedAt:approved.approval.createdAt.toISOString(),
  proposalId:approved.proposal.id,sourceId:v.d.id,checkoutId:v.checkout.id,offerId:v.offer.id,
  lines:approved.measure.lines.map(l=>({key:l.key,paidFen:l.paidFen,refundFen:l.refundFen,costFen:l.costFen})),
  obligations:debts.filter(o=>included.has(o.sourceId)).map(o=>({id:o.id,sourceHash:o.sourceHash,amountFen:o.amount,confirmedAt:o.amountConfirmedAt.toISOString()}))
   .sort((a,b)=>a.id.localeCompare(b.id))};
 return {kind,state:'READY' as const,line,payments,decision} as const;
}

async function retained(tx:Tx,order:Order,d:RentDrive,now:Date){
 const kind='RETENTION';
 const c=await tx.luxuryBlindBoxCustody.findUnique({where:{assignmentId:d.id}});
 additionalSource(c&&c.orderId===order.id&&c.vehicleId===d.vehicleId&&c.customerId===d.customerId&&c.vin===d.vin&&
  c.deliveryHandoverId===d.deliveryId&&c.returnHandoverId===d.returnId&&c.receiptEventId===d.receiptId&&
  +c.deliveredAt===d.startAt&&c.returnedAt&&+c.returnedAt===d.endAt);
 const entry=await tx.luxuryBlindBoxRetentionSettlement.findUnique({where:{custodyId:c.id}});
 if(!entry?.billId){
  const count=await tx.luxuryBlindBoxRetention.count({where:{custodyId:c.id,status:{in:['EFFECTIVE','REVIEW','AWAITING_SIGNATURE']}}});
  return wait(kind,count&&!entry?'REVIEW':'NONE');
 }
 const bill=await tx.bill.findUniqueOrThrow({where:{id:entry.billId},include:billBalanceInclude});
 const source=await guardRetentionBill(tx,bill,order,now);
 additionalSource(source.vehicleId===d.vehicleId&&source.vin===d.vin&&source.receiptId===d.receiptId&&
  source.receiptHash===d.receiptHash&&source.custodyId===c.id);
 const funds=await verifyReceiptSources(tx,order.id,bill,paidBaseRent(bill,order.id,d.customerId,source.amount,+now,retentionBillType));
 if(!funds.verified||funds.cashFen+funds.depositFen!==source.amount||bill.status!=='PAID')return wait(kind,'FUNDS');
 const line=projectAdditional(d,{kind,billId:bill.id,receiptHash:canonicalHash(funds.payments),decisionHash:entry.sourceHash,
  cashFen:funds.cashFen,depositFen:funds.depositFen,minutes:source.actualMinutes,intervals:retainedIntervals(d,source.terms)});
 const decision={id:entry.id,sourceHash:entry.sourceHash,decidedAt:entry.createdAt.toISOString(),sourceId:c.id};
 return {kind,state:'READY' as const,line,payments:funds.payments,decision} as const;
}

export async function reviewedAdditionalRent(tx:Tx,ownerId:string,raw:unknown,approvalId?:string){
 const {reader,focus,now,identity}=await scopedRentDrive(tx,ownerId,raw);
 const {drive:d,proof}=focus;
 const {order}=await reader.checkedOrder(d.orderId);
 ensure(order.businessKind==='LUXURY_BLIND_BOX'&&(d.source==='DRAW'||d.source==='DESIGNATED'),404,'NOT_FOUND','无此抽卡交接');
 ensure(!await tx.vehicleAssignment.findFirst({where:{id:{not:d.id},startAt:{lt:new Date(d.endAt)},
  AND:[{OR:[{vehicleId:d.vehicleId},{orderId:d.orderId}]},{OR:[{endAt:null},{endAt:{gt:new Date(d.startAt)}}]}]},select:{id:true}}),
  409,'C03_OCCUPATION_CONFLICT','实际交接存在重叠，请先核对');
 const result=proof.term.mode!=='REVENUE_SHARE'||proof.term.rounding!=='LARGEST_REMAINDER'
  ?wait(d.source==='DESIGNATED'?'DESIGNATION':'RETENTION','AGREEMENT')
  :d.source==='DESIGNATED'?await designated(tx,d,now,approvalId):await retained(tx,order,d,now);
 return {now,focus,identity,result};
}

export async function previewAdditionalRent(tx:Tx,ownerId:string,raw:unknown){
 const {now,identity,focus,result:r}=await reviewedAdditionalRent(tx,ownerId,raw);
 const view={...identity,driveHash:focus.drive.digest};
 if(!('line' in r))return {...view,result:r};
 const {kind,line,state,payments}=r;
 const claim=additionalClaimKey(line.billId);
 const existing=await tx.partnerSettlementLine.findFirst({where:{ownerId,rentClaimKey:claim},select:{id:true}});
 const posting=existing?{state:'CLAIMED'}:postingMonth({...line,grossFen:line.cashFen+line.depositFen},payments,+now);
 return {...view,result:{kind,state,line,posting}};
}
