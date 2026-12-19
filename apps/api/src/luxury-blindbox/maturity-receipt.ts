import type {Prisma,RefundObligation} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {luxuryAppId} from '../business-scope/policy';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {hasRefundReceipt,refundCashState} from '../billing/refund-proof';
import {flexRule} from './flex-policy';
import {maturityEvents} from './maturity-events';
import {depositRefundSource,rentRefundSource,drawExitBill,drawMinimumBill,drawSettlementKind,postingSource,type PostingSource} from './maturity-posting';
import type {DrawMaturityActor,DrawMaturityBasis} from './maturity-source';

type Tx=Prisma.TransactionClient;
function check(v:unknown):asserts v{
 ensure(v,409,'DRAW_MATURITY_RECEIPT','请核对原结算确认、冲抵及退款凭据');
}

// Never re-price a posted statement. Its own offsets and refund holds change
// today's deposit balance, but cannot change the proposal the customer accepted.
export async function drawPosting(tx:Tx,orderId:string,as?:DrawMaturityActor){
 const row=await tx.luxurySubscriptionSettlement.findFirst({where:{orderId,kind:drawSettlementKind}});
 if(!row)return null;
 const {customerId,drawReservationId:reservationId,drawAppId:appId}=row;
 if(as?.customer)ensure(customerId===as.customer.customerId&&appId===as.customer.appId,404,'NOT_FOUND');
 const source=row.source as unknown as PostingSource;
 check(appId===luxuryAppId&&row.status==='EXECUTED'&&reservationId&&row.executedAt&&row.customerConfirmedAt&&
  row.sourceHash===canonicalHash(source)&&source?.schema==='DRAW_MATURITY_POSTING_V1');
 const [reservation,proposal,order]=await Promise.all([
  tx.luxuryBlindBoxReservation.findFirst({where:{id:reservationId,orderId,customerId,appId,ruleVersionId:flexRule,status:'PROMOTED'}}),
  tx.luxuryDrawMaturityEvent.findUnique({where:{eventHash:source.proposalHash}}),
  tx.order.findFirst({where:{id:orderId,customerId,originAppId:appId,businessKind:'LUXURY_BLIND_BOX'},select:{finalPlanSnapshot:true}})
 ]);
 const ownerId=(order?.finalPlanSnapshot as {lessorSnapshot?:{ownerId?:string}}|null)?.lessorSnapshot?.ownerId;
 const basis=(proposal?.source as unknown as {basis?:DrawMaturityBasis['basis']})?.basis;
 check(reservation&&ownerId&&basis&&basis.reservationId===reservationId&&basis.orderId===orderId&&basis.appId===appId&&
  basis.customerId===customerId&&basis.ruleVersionId===flexRule&&basis.packageHash===reservation.packageHash&&
  source.basisHash===canonicalHash(basis));
 const ctx:DrawMaturityBasis={basis,basisHash:source.basisHash,ownerId,reasons:[]};
 const h=await maturityEvents(tx,ctx),entry=h.last?.source as {settlementId?:string;settlementHash?:string};
 check(h.last?.action==='EXECUTE'&&entry.settlementId===row.id&&entry.settlementHash===row.sourceHash&&
  row.drawAcceptanceHash===h.accepted?.eventHash&&row.createdBy===h.offer?.actorId&&row.reviewedBy===h.reviewer&&
  h.review&&row.reviewedAt&&+row.reviewedAt===+h.review.happenedAt&&+row.customerConfirmedAt===source.confirmedAt&&
  +row.executedAt===+h.last.happenedAt&&canonicalHash(postingSource(ctx,h,h.last.actorId,h.last.happenedAt))===row.sourceHash);
 return {row,source,ctx,h};
}
type Posting=NonNullable<Awaited<ReturnType<typeof drawPosting>>>;

export function checkDrawRefund(post:Posting,o:RefundObligation){
 const {row,source}=post;
 const rent=o.sourceKind==='DRAW_EXIT_RENT';
 const original=rent?post.ctx.basis.lastMonth?.payments.find(f=>f.id===o.paymentId):post.ctx.basis.funds.find(f=>f.paymentId===o.paymentId);
 const ids=(o.source as {refs?:{baselineRefundIds?:string[]}})?.refs?.baselineRefundIds;
 check(original&&Array.isArray(ids)&&ids.every(id=>typeof id==='string')&&new Set(ids).size===ids.length);
 const expected=rent?rentRefundSource(source,row.id,o.paymentId):{...depositRefundSource(source,row.id,o.paymentId,ids),originalPaymentAmount:original.amount};
 check(o.orderId===row.orderId&&o.customerId===row.customerId&&o.ownerId===source.ownerId&&o.sourceId===row.id&&
  (rent||o.sourceKind==='SUBSCRIPTION_DEPOSIT')&&o.sourceHash===canonicalHash(expected)&&o.sourceHash===canonicalHash(o.source)&&
  o.amount===expected.amount&&o.policyVersion===flexRule&&o.workingDays===7&&o.sourceKey===o.sourceHash&&o.debtKey===o.sourceHash&&
  +o.triggerAt===source.confirmedAt&&+o.amountConfirmedAt===source.confirmedAt&&+o.factAt===source.confirmedAt);
}

export async function drawPostingBalances(tx:Tx,post:Posting){
 const {row,source}=post,{amounts:a,parts}=source;
 let unpaidFen=0,appliedFen=0,returnedFen=0,refundTotal=0;
 const {chargeBillId}=row;
 check(!!chargeBillId===!!a.chargeFen);
 if(chargeBillId){
  const bill=await tx.bill.findUniqueOrThrow({where:{id:chargeBillId},include:billBalanceInclude});
  check(bill.orderId===row.orderId&&bill.customerId===row.customerId&&bill.type===(a.termination?drawExitBill:drawMinimumBill)&&bill.sequence===1&&
   bill.amount===a.chargeFen&&bill.depositApplications.length===parts.filter(p=>p.applyFen).length);
  for(const target of bill.depositApplications){
   const p=parts.find(p=>p.paymentId===target.sourcePaymentId);
   check(p&&p.billId===target.sourceDepositBillId&&p.applyFen===target.amount&&row.id===target.settlementId);
  }
  const bal=balanceFromBill(bill);
  appliedFen=bal.depositAppliedAmount??0;unpaidFen=bal.payableAmount;
  check(appliedFen===a.depositUseFen&&unpaidFen<=a.balanceDueFen);
 }
 let rentTotal=0,rentReturnedFen=0;
 const obligations=await tx.refundObligation.findMany({where:{sourceKind:{in:['SUBSCRIPTION_DEPOSIT','DRAW_EXIT_RENT']},sourceId:row.id},include:{refunds:true}});
 check(obligations.length===parts.filter(p=>p.refundFen).length+(source.rentParts?.length??0)&&new Set(obligations.map(o=>o.paymentId)).size===obligations.length);
 for(const o of obligations){
  checkDrawRefund(post,o);
  const state=refundCashState(o.refunds);
  check(!state.hasConflict&&state.reserved<=o.amount&&o.refunds.every(r=>r.status!=='SUCCEEDED'||hasRefundReceipt(r)));
  check(o.refunds.every(r=>r.paymentId===o.paymentId&&r.customerId===row.customerId));
  if(o.sourceKind==='DRAW_EXIT_RENT'){rentTotal+=o.amount;rentReturnedFen+=state.actualRefunded;}
  else {refundTotal+=o.amount;returnedFen+=state.actualRefunded;}
 }
 check(refundTotal===a.refundFen&&rentTotal===(a.termination?.rentRefundFen??0));
 const deadlines=obligations.length?await tx.refundObligationDeadline.findMany({where:{obligationId:{in:obligations.map(o=>o.id)}}}):[];
 const dueAt=deadlines.length===obligations.length&&deadlines.length?+deadlines[0].dueAt:null;
 check(!dueAt||deadlines.every(d=>+d.dueAt===dueAt));
 return {postedAt:source.postedAt,confirmedAt:source.confirmedAt,appliedFen,unpaidFen,chargeBillId:unpaidFen?chargeBillId:null,returnedFen,
  refundPendingFen:refundTotal-returnedFen,refundDueAt:dueAt,
  ...(a.termination?.lastMonth?{rentReturnedFen,rentPendingFen:rentTotal-rentReturnedFen}:{})};
}
export type PostingBalance=Awaited<ReturnType<typeof drawPostingBalances>>;
