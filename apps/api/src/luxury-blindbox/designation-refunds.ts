import type {Prisma,RefundObligation} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {dueWorkingDay} from '../billing/working-days';
import {canCollectDesignation} from './designation-checkout-policy';
import {designationRefundKind} from './designation-cancellation-policy';
import {intact,settlementSource,type Settlement} from './designation-settlement-source';

type Tx=Prisma.TransactionClient;
const policy='R4-B07-PREDELIVERY-1';
function refundTerms(v:Settlement,index:number){
 const {p,d,s,approvals}=v;
 const {approval,proposal,measure}=approvals[index],prior=approvals[index-1]?.measure;
 const amount=measure.refundFen-(prior?.refundFen??0);
 intact(amount>=0);
 const lines=measure.lines.map((l,i)=>({...l,deltaFen:l.refundFen-(prior?.lines[i]?.refundFen??0),
  refundPayer:s.lines[i].refundPayer,refundAgent:s.lines[i].refundAgent}));
 const source={sourceKind:designationRefundKind,sourceId:approval.id,orderId:d.orderId,customerId:p.customerId,ownerId:v.f.ownerId,
  designationId:d.id,offerId:v.offer.id,billId:p.billId,paymentId:p.id,originalPaymentAmount:p.amount,amount,
  confirmedAt:approval.createdAt.toISOString(),workingDays:7,policyVersion:policy,lines,
  refs:{baselineRefundIds:[],checkoutHash:v.checkout.sourceHash,proposalHash:proposal.sourceHash,approvalHash:approval.sourceHash}};
 return {source,sourceHash:canonicalHash(source),sourceKey:designationRefundKind+':'+approval.id,
  debtKey:designationRefundKind+':'+p.id,sourceKind:designationRefundKind,sourceId:approval.id,paymentId:p.id,
  customerId:p.customerId,orderId:d.orderId,ownerId:v.f.ownerId,amount,policyVersion:policy,workingDays:7,
  factAt:proposal.createdAt,amountConfirmedAt:approval.createdAt,triggerAt:approval.createdAt};
}
export async function issueDesignationRefund(tx:Tx,v:Settlement){
 const data=refundTerms(v,v.approvals.length-1);
 if(!data.amount)return;
 const row=await tx.refundObligation.create({data});
 const calculation=dueWorkingDay(data.triggerAt,7);
 if(calculation.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:row.id,dueAt:new Date(calculation.dueAt),calculation}});
}
export async function checkedObligations(tx:Tx,v:Settlement){
 const found=await tx.refundObligation.findMany({where:{paymentId:v.p.id},include:{refunds:true}});
 const expected=v.approvals.map((_,i)=>refundTerms(v,i)).filter(r=>r.amount>0);
 intact(found.length===expected.length&&expected.every(e=>{
  const o=found.find(t=>t.sourceId===e.sourceId);
  return o&&o.sourceHash===e.sourceHash&&canonicalHash(o.source)===o.sourceHash&&o.sourceKey===e.sourceKey&&o.debtKey===e.debtKey&&
   o.orderId===e.orderId&&o.customerId===e.customerId&&o.ownerId===e.ownerId&&o.workingDays===7&&o.policyVersion===policy&&
   o.sourceKind===designationRefundKind&&o.amount===e.amount&&+o.amountConfirmedAt===+e.amountConfirmedAt&&
   +o.factAt===+e.factAt&&+o.triggerAt===+e.triggerAt;
 }));
 return found;
}

// Called under the order lock at application, approval and execution. A provider error never authorizes a second debit.
export async function authorizeDesignationRefund(tx:Tx,o:RefundObligation,paymentId:string,method:string){
 const src=o.source as {designationId?:string};
 intact(o.sourceKind===designationRefundKind&&src?.designationId&&o.paymentId===paymentId);
 const v=await settlementSource(tx,{paymentId,orderId:o.orderId,designationId:src.designationId});
 const rows=await checkedObligations(tx,v);
 intact(rows.some(r=>r.id===o.id)&&!v.cash.hasConflict&&
  (v.unapplied?v.p.reconciliationRequired:v.offer.status==='CANCELLED'&&v.d.status==='CANCELLED'));
 ensure(method==='WECHAT_ORIGINAL'&&canCollectDesignation(v.f.terms,v.f.baseTerms.channel,new Date()),409,
  'BLIND_BOX_CANCELLATION_AUTHORITY','请核对本次原路退款约定及有效代退授权，不可更换退款账户');
}
