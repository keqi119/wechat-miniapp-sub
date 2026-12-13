import type {LuxuryBlindBoxDesignationSettlement,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {refundCashState,hasRefundReceipt} from '../billing/refund-proof';
import {verifiedCheckout} from './designation-checkout';
import {designationBillType} from './designation-checkout-policy';
import type {DesignationSource} from './designation-document-source';
import {verifyRequestOffer} from './designation-requests';
import {designationLines} from './designation-sheets';
import {verifiedOffer} from './designation-offer-state';
import {assessUsage,performanceInput,type PerformanceFacts,type PerformanceInput} from './designation-performance';
import {cancellationInput,measureCancellation,type AssessmentInput} from './designation-cancellation-policy';

type Tx=Prisma.TransactionClient;
export type Scope={orderId:string;designationId:string;paymentId:string};
export type Entry=LuxuryBlindBoxDesignationSettlement;
export type Fact={version:'B07-R4';binding:string;previous:string|null;revision:number;kind:string;actor:string;at:string;
 reduction?:{billId:string;paymentId:string;orderId:string;customerId:string;checkoutHash:string;amount:number};
 note:string;commandHash:string;assessment?:AssessmentInput|PerformanceInput;performance?:PerformanceFacts;proposalHash?:string;files?:{id:string;sha256:string}[]};
export function intact(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_CANCELLATION_SOURCE','请核对本次换车的预约、合同、实收和结算记录');
}
export function current(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_CANCELLATION_STATE','办理状态或交还依据已变化，请刷新本次预约');
}
export async function settlementSource(tx:Tx,scope:Scope){
 const {orderId,designationId,paymentId}=scope;
 const p=await tx.payment.findFirst({where:{id:paymentId,status:'SUCCEEDED',bill:{orderId,type:designationBillType,
  designationCheckout:{offer:{designationId}}}},include:{refunds:true,bill:{include:{
   order:{select:{id:true,customerId:true,originAppId:true,businessKind:true}},
   designationCheckout:{include:{offer:{include:{designation:true}},signing:true,transfers:{select:{id:true,leg:true}},
    settlements:{where:{paymentId},orderBy:{revision:'asc'}}}},
  }}}});
 ensure(p?.bill.designationCheckout,404,'NOT_FOUND','未找到这笔换车收款');
 const {bill}=p,checkout=p.bill.designationCheckout,order=bill.order,offer=checkout.offer,d=offer.designation;
 const request=verifyRequestOffer(d,offer),s=verifiedCheckout(checkout),signing=checkout.signing,f=signing.source as unknown as DesignationSource;
 intact(order.businessKind==='LUXURY_BLIND_BOX'&&s.appId===order.originAppId&&order.customerId===p.customerId&&
  s.orderId===orderId&&s.designationId===designationId&&s.appId===p.appId&&s.customerId===p.customerId&&
  f?.kind==='R4_DESIGNATION_SIGNING'&&canonicalHash(f)===s.signingHash&&s.signingHash===signing.sourceHash&&
  f.contractId===d.contractId&&s.contractId===d.contractId&&f.offerHash===offer.sourceHash&&f.customerId===p.customerId&&
  f.appId===p.appId&&f.offerId===offer.id&&f.orderId===orderId&&f.designationId===d.id&&f.quoteHash===s.quoteHash&&
  canonicalHash(designationLines(f))===canonicalHash(s.lines)&&s.amountFen===p.amount&&bill.amount===p.amount&&
  p.providerTransactionId&&p.succeededAt&&p.merchantId&&p.payerOpenId&&p.amount>0);
 // A second successful payment must never cancel the real reservation on the first receipt.
 const unapplied=checkout.paymentId!==p.id||checkout.status==='REVIEW';
 if(!unapplied)intact(checkout.status==='CONFIRMED'&&checkout.confirmedAt&&checkout.paidAt&&+checkout.paidAt===+p.succeededAt);
 else intact(p.reconciliationRequired||checkout.settlements.some(e=>e.kind==='APPROVE'));
 const binding=canonicalHash({orderId,designationId,customerId:p.customerId,paymentId,billId:p.billId,amount:p.amount,appId:p.appId,
  checkoutHash:checkout.sourceHash,transaction:p.providerTransactionId,merchant:p.merchantId,payer:p.payerOpenId,at:p.succeededAt.toISOString(),unapplied});
 const history=checkout.settlements.map((e,i)=>{
  const a=e.source as unknown as Fact;
  intact(e.actorId===a?.actor&&e.revision===i+1&&e.revision===a.revision&&e.kind===a.kind&&a.binding===binding&&
   a.commandHash===e.commandHash&&a.at===e.createdAt.toISOString()&&a.version==='B07-R4'&&
   a.previous===(checkout.settlements[i-1]?.sourceHash??null)&&e.sourceHash===canonicalHash(a));
  const afterDelivery=!!a.assessment&&'handoverHash' in a.assessment;
  intact(afterDelivery===!!a.performance&&(!afterDelivery||!unapplied&&checkout.transfers.some(t=>t.leg==='DESIGNATED_RETURN')));
  const measure=a.performance?assessUsage(performanceInput.parse(a.assessment),a.performance,verifiedOffer(offer).quote,s.quoteHash,s.lines,p.amount):
   a.assessment?measureCancellation(cancellationInput.parse(a.assessment),s.lines,p.amount):null;
  intact((e.kind==='ASSESS')===!!measure);
  return {event:e,fact:a,measure};
 });
 const proposals=history.filter(e=>e.measure),latest=proposals.at(-1),decisions=history.filter(e=>['APPROVE','REVISE'].includes(e.event.kind));
 const approvals=decisions.filter(e=>e.event.kind==='APPROVE').map(v=>{
  const proposal=proposals.find(t=>t.event.sourceHash===v.fact.proposalHash);
  intact(proposal?.measure&&proposal.event.revision<v.event.revision&&proposal.event.actorId!==v.event.actorId);
  const reduction=v.fact.reduction;
  intact(reduction&&reduction.orderId===p.bill.orderId&&reduction.customerId===p.customerId&&reduction.paymentId===p.id&&
   reduction.billId===p.billId&&reduction.checkoutHash===checkout.sourceHash&&reduction.amount===(unapplied?0:proposal.measure.refundFen));
  return {approval:v.event,proposal:proposal.event,measure:proposal.measure};
 });
 const decision=decisions.at(-1),approved=approvals.at(-1);
 const stage=latest?(decision?.fact.proposalHash===latest.event.sourceHash?(decision.event.kind==='APPROVE'?'APPROVED':'REVISION'):'REVIEW'):
  history.some(v=>v.event.kind==='REQUEST')?'REQUESTED':unapplied?'UNAPPLIED':'BOOKED';
 const bookable=!unapplied&&!checkout.transfers.length&&d.status==='CONFIRMED'&&offer.status==='CONFIRMED'&&!latest;
 const cash=refundCashState(p.refunds);
 intact(p.refunds.every(r=>r.customerId===p.customerId&&(r.status!=='SUCCEEDED'||r.succeededAt&&hasRefundReceipt(r))));
 return {p,d,checkout,bill,offer,s,f,request,binding,history,latest,approvals,approved,stage,bookable,cash,unapplied,revision:history.length};
}
export type Settlement=Awaited<ReturnType<typeof settlementSource>>;

export const safeFile={customerId:null,purpose:'evidence',assetPrivateFile:null,fieldTaskId:null,vehicleDocumentFile:null,
 vehicleInspectionFile:null,archiveFiles:{none:{}},electronicSources:{none:{}},electronicFinals:{none:{}},
 electronicQuarantines:{none:{}},electronicChannelEvidence:{none:{}},ownerPlatformAuthorities:{none:{}},
 mimeType:{in:['image/png','image/jpeg','application/pdf']},size:{gt:0}} satisfies Prisma.StoredFileWhereInput;
export async function checkEvidence(tx:Tx,operator:string,input:AssessmentInput|PerformanceInput){
 const ids='handoverHash' in input?[input.transportEvidenceId,input.adjustmentEvidenceId].filter((id):id is string=>!!id):
  [input.basisId,...input.costs.map(c=>c.evidenceId)];
 if(!ids.length)return [];
 const files=await tx.storedFile.findMany({where:{...safeFile,adminId:operator,id:{in:ids}},select:{id:true,sha256:true}});
 ensure(files.length===ids.length&&new Set(files.map(v=>v.sha256)).size===ids.length&&files.every(f=>/^[a-f0-9]{64}$/.test(f.sha256)),
  409,'BLIND_BOX_CANCELLATION_EVIDENCE','请上传本人已脱敏、可提供给客户的独立结算凭证');
 return ids.map(id=>files.find(f=>f.id===id)!);
}
export async function settlementFile(tx:Tx,scope:Scope,fileId:string){
 const v=await settlementSource(tx,scope);
 const a=v.history.find(r=>r.event.kind==='ASSESS'&&r.fact.files?.some(f=>f.id===fileId)),ref=a?.fact.files?.find(f=>f.id===fileId);
 ensure(a&&ref,404,'NOT_FOUND');
 const file=await tx.storedFile.findFirst({where:{...safeFile,adminId:a.event.actorId,id:ref.id,sha256:ref.sha256}});
 ensure(file,404,'NOT_FOUND','凭证已变化，请重新核对');
 return file;
}
