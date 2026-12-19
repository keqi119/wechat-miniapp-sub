import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {readBillBalance} from '../billing/bill-balance';
import {settlementDeadline} from '../luxury-scenarios/deadlines';
import {isExit} from './maturity-policy';
import {adjustedAmounts,type MaturityHistory} from './maturity-events';
import type {DrawMaturityBasis} from './maturity-source';
import {splitDrawMaturityFunds} from './maturity-funds';

type Tx=Prisma.TransactionClient;

export const drawMinimumBill='BLIND_BOX_MINIMUM';
export const drawExitBill='BLIND_BOX_TERMINATION';
export const drawTerminalBill=(type:string)=>type===drawMinimumBill||type===drawExitBill;
export const drawSettlementKind='DRAW_MATURITY';

type RentPart={paymentId:string;billId:string;originalPaymentAmount:number;refundFen:number};
function rentPartsFor(b:DrawMaturityBasis['basis'],refundFen:number):RentPart[]{
 if(!refundFen)return [];
 const m=b.lastMonth,bill=b.rent.find(r=>r.sequence===b.facts.paidMonths);
 ensure(m&&bill&&bill.billId===m.billId&&bill.amount===b.facts.monthlyFen&&
  m.payments.every(p=>Number.isSafeInteger(p.amount)&&p.amount>0)&&
  m.payments.reduce((s,p)=>s+p.amount,0)===bill.amount&&new Set(bill.paymentIds).size===bill.paymentIds.length&&
  canonicalHash(bill.paymentIds)===canonicalHash(m.payments.map(p=>p.id)),409,'DRAW_EXIT_RENT_SOURCE');
 const parts:RentPart[]=[];
 for(const p of m.payments){
  if(!refundFen)break;
  const amount=Math.min(refundFen,p.amount);
  parts.push({paymentId:p.id,billId:m.billId,originalPaymentAmount:p.amount,refundFen:amount});
  refundFen-=amount;
 }
 ensure(!refundFen,409,'DRAW_EXIT_RENT_SOURCE');
 return parts;
}

export function postingSource(ctx:DrawMaturityBasis,h:MaturityHistory,operator:string,at:Date){
 const {basis:b,ownerId}=ctx,{offer,review,accepted,terms}=h;
 ensure((!ctx.reasons.length||b.exitEligible&&isExit(terms?.cause))&&offer&&review&&accepted&&terms&&!h.stale&&accepted.happenedAt<=at&&
  b.receivedAt&&b.receivedAt<=+accepted.happenedAt&&review.actorId!==offer.actorId,409,'DRAW_MATURITY_CHAIN');
 const amounts=adjustedAmounts(ctx,terms),parts=splitDrawMaturityFunds(amounts,b.funds);
 return {schema:'DRAW_MATURITY_POSTING_V1',orderId:b.orderId,customerId:b.customerId,ownerId,reservationId:b.reservationId,
  appId:b.appId,contractId:b.contractId,ruleVersionId:b.ruleVersionId,packageHash:b.packageHash,basisHash:ctx.basisHash,
  proposalHash:offer.eventHash,reviewHash:review.eventHash,acceptanceHash:accepted.eventHash,confirmedAt:+accepted.happenedAt,
  operator,postedAt:+at,amounts,parts,...(amounts.termination?.rentRefundFen?
   {rentParts:rentPartsFor(b,amounts.termination.rentRefundFen)}:{})};
}
export type PostingSource=ReturnType<typeof postingSource>;

export function depositRefundSource(snapshot:PostingSource,id:string,paymentId:string,baselineRefundIds:string[]){
 const part=snapshot.parts.find(p=>p.paymentId===paymentId);
 ensure(part&&part.refundFen>0,409,'DRAW_MATURITY_FUNDS');
 return {settlementId:id,settlementHash:canonicalHash(snapshot),paymentId,billId:part.billId,
  acceptanceHash:snapshot.acceptanceHash,amount:part.refundFen,refs:{baselineRefundIds}};
}

export function rentRefundSource(source:PostingSource,id:string,paymentId:string){
 const p=source.rentParts?.find(x=>x.paymentId===paymentId);
 ensure(p&&source.amounts.termination?.lastMonth&&p.refundFen>0,409,'DRAW_EXIT_RENT_SOURCE');
 return {settlementId:id,settlementHash:canonicalHash(source),paymentId,billId:p.billId,originalPaymentAmount:p.originalPaymentAmount,
  sequence:source.amounts.paidMonths,acceptanceHash:source.acceptanceHash,amount:p.refundFen,refs:{baselineRefundIds:[]}};
}

// Called only under the order lock, after a fresh comparison with the
// customer's accepted evidence. No payment or refund provider is invoked.
export async function postDrawMaturity(tx:Tx,ctx:DrawMaturityBasis,h:MaturityHistory,operator:string,at:Date){
 const source=postingSource(ctx,h,operator,at),sourceHash=canonicalHash(source);
 const {orderId,customerId,amounts:a,parts,ownerId,appId,reservationId}=source;
 ensure(h.last?.action==='ACCEPT'&&!await tx.luxurySubscriptionSettlement.findFirst({where:{orderId}}),
  409,'DRAW_MATURITY_STATE','本单结算已处理');
 const who={orderId,customerId},confirmedAt=h.accepted!.happenedAt;
 // A deposit offset is not a payment. Leave paidAmount and cash journals untouched.
 const bill=a.chargeFen?await tx.bill.create({data:{...who,type:a.termination?drawExitBill:drawMinimumBill,sequence:1,amount:a.chargeFen,
  description:a.termination?'普通自愿提前解除补偿（不计积分）':'最低付费承诺补差（未实际用车，不计积分）',createdBy:operator,reviewedBy:h.reviewer,reviewedAt:h.review!.happenedAt,
  dueDate:new Date(new Date(+at+8*3600000).toISOString().slice(0,10)),status:'PENDING'}}):null;
 const row=await tx.luxurySubscriptionSettlement.create({data:{...who,drawReservationId:reservationId,drawAppId:appId,
  drawAcceptanceHash:source.acceptanceHash,kind:drawSettlementKind,status:'EXECUTED',terminalKey:'draw:'+reservationId,
  source,sourceHash,createdBy:h.offer!.actorId,reviewedBy:h.reviewer,reviewedAt:h.review!.happenedAt,createdAt:h.offer!.happenedAt,
  customerConfirmedAt:confirmedAt,executedAt:at,chargeBillId:bill?.id??null}});
 const deadline=settlementDeadline(confirmedAt,7)!;
 for(const p of parts){
  if(p.applyFen){
   ensure(bill,409,'DRAW_MATURITY_FUNDS');
   const fields={...who,settlementId:row.id,targetBillId:bill.id,sourcePaymentId:p.paymentId,sourceDepositBillId:p.billId,amount:p.applyFen};
   const data={...fields,settlementHash:sourceHash};
   await tx.depositApplication.create({data:{...fields,source:data,sourceHash:canonicalHash(data)}});
  }
  if(!p.refundFen)continue;
  const previous=await tx.refund.findMany({where:{paymentId:p.paymentId,status:'SUCCEEDED'},select:{id:true},orderBy:{id:'asc'}});
  const details={...depositRefundSource(source,row.id,p.paymentId,previous.map(r=>r.id)),
   originalPaymentAmount:ctx.basis.funds.find(f=>f.paymentId===p.paymentId)!.amount};
  const key=canonicalHash(details);
  const due=await tx.refundObligation.create({data:{...who,ownerId,paymentId:p.paymentId,amount:p.refundFen,sourceKind:'SUBSCRIPTION_DEPOSIT',
   sourceId:row.id,sourceKey:key,debtKey:key,source:details,sourceHash:key,factAt:confirmedAt,amountConfirmedAt:confirmedAt,
   triggerAt:confirmedAt,workingDays:7,policyVersion:source.ruleVersionId}});
  if(deadline.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:due.id,dueAt:new Date(deadline.dueAt),calculation:deadline}});
 }
 for(const p of source.rentParts??[]){
  const details=rentRefundSource(source,row.id,p.paymentId),key=canonicalHash(details);
  const due=await tx.refundObligation.create({data:{...who,ownerId,paymentId:p.paymentId,amount:p.refundFen,sourceKind:'DRAW_EXIT_RENT',
   sourceId:row.id,sourceKey:key,debtKey:key,source:details,sourceHash:key,factAt:confirmedAt,amountConfirmedAt:confirmedAt,
   triggerAt:confirmedAt,workingDays:7,policyVersion:source.ruleVersionId}});
  if(deadline.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:due.id,dueAt:new Date(deadline.dueAt),calculation:deadline}});
 }
 if(bill){
  const balance=await readBillBalance(tx,bill.id);
  ensure(balance.payableAmount===a.balanceDueFen&&(balance.depositAppliedAmount??0)===a.depositUseFen,409,'DRAW_MATURITY_FUNDS');
  if(!balance.payableAmount)await tx.bill.update({where:{id:bill.id},data:{status:'PAID'}});
 }
 const changed=await tx.order.updateMany({where:{id:orderId,customerId,originAppId:appId,businessKind:'LUXURY_BLIND_BOX',
  currentAssignmentId:null,status:{in:['ACTIVE','SETTLING']}},data:{status:'SETTLING',revision:{increment:1}}});
 ensure(changed.count===1,409,'DRAW_MATURITY_CHANGED');
 return {settlementId:row.id,settlementHash:sourceHash};
}
