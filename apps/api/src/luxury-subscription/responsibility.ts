import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {evidence04} from '../orders/cancellation04-source';
import {balanceFromBill} from '../billing/bill-balance';
import {refundObligationReadiness} from '../billing/refund-obligations';
import {applySegmentBillReduction} from './finance-cancellation';
import {responsibilityProposal,responsibilityCommand,ordinaryResponsibilityAmounts} from './responsibility-policy';
import {readOrdinaryResponsibilitySource,responsibilityLegalSource,verifyResponsibilityEvidence} from './responsibility-source';
import {settlementDeadline} from '../luxury-scenarios/deadlines';

export function responsibilityView(row:any,actor:any){
 if(!row)return null;
 ensure(row.sourceHash===canonicalHash(row.source),409,'RESPONSIBILITY_SOURCE_CHANGED');
 const finance=['ADMIN','FINANCE'].includes(actor.role);
 return {id:row.id,orderId:row.orderId,segmentId:row.segmentId,revision:row.revision,status:row.status,sourceHash:row.sourceHash,amounts:row.source.amounts,basis:row.source.basis,reductions:row.source.reductions,customerConfirmedAt:row.customerConfirmedAt,reviewedAt:row.reviewedAt,executedAt:row.executedAt,deadline:settlementDeadline(row.customerConfirmedAt,7),payoutStatus:row.payoutStatus,payoutPaidAt:row.payoutPaidAt,recipient:row.recipientJson?{maskedNumber:row.recipientJson.maskedNumber,recipientHash:row.recipientHash}:null,receiptHash:row.payoutReceiptJson?canonicalHash(row.payoutReceiptJson):null,canConfirm:actor.role==='CUSTOMER'&&!row.customerConfirmedAt&&['PROPOSED','REVIEWED'].includes(row.status),canReview:finance&&row.status==='PROPOSED'&&row.createdBy!==actor.id,canExecute:finance&&row.status==='REVIEWED'&&!!row.customerConfirmedAt,canBindAccount:actor.role==='CUSTOMER'&&row.status==='EXECUTED'&&row.payoutStatus==='RESERVED'&&!row.payoutReceiptKey,canRecordPayout:finance&&row.status==='EXECUTED'&&row.payoutStatus==='RESERVED'&&!!row.recipientHash,canReviewPayout:finance&&row.payoutStatus==='RECORDED'&&row.payoutRecordedBy!==actor.id};
}
export async function readOrdinaryResponsibility(tx:any,orderId:string,segmentId:string,actor:any){
 const src=await readOrdinaryResponsibilitySource(tx,orderId,segmentId,actor),row=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId}});
 const evidence=row?await tx.storedFile.findMany({where:{id:{in:row.source.evidence.map((e:any)=>e.id)}},select:{id:true,name:true,mimeType:true}}):[];
 let payoutReceipt:any=null;
 if(row?.payoutReceiptJson){const proof=row.payoutReceiptJson;payoutReceipt={amount:proof.amount,paidAt:proof.paidAt};if(['ADMIN','FINANCE'].includes(actor.role)){const {file}=await(await import('./responsibility-payout')).verifyOrdinaryPayout(tx,row);payoutReceipt={...payoutReceipt,fileId:file.id,fileHash:file.sha256,name:file.name,mimeType:file.mimeType,bankCode:proof.bankCode,payerName:proof.payerName};}}
 return {id:segmentId,orderId,segmentId,revision:src.segment.revision,sourceHash:src.sourceHash,reason:src.source.physical.reason,actualDeliveryAt:src.source.physical.actualDeliveryAt,actualReturnAt:src.source.physical.actualReturnAt,startedMonths:src.source.physical.startedMonths,bills:src.source.bills,responsibilitySettlementRequired:src.segment.responsibilitySettlementRequired,settlement:row?{...responsibilityView(row,actor),evidence,payoutReceipt}:null,canPropose:!row&&src.segment.responsibilitySettlementRequired&&['ADMIN','FINANCE'].includes(actor.role)};
}
export async function verifyOrdinaryResponsibility(tx:any,src:any,row:any){
 ensure(row?.orderId===src.order.id&&row.customerId===src.order.customerId&&row.segmentId===src.segment.id&&row.sourceHash===canonicalHash(row.source)&&row.source.physicalHash===src.sourceHash,409,'RESPONSIBILITY_SOURCE_CHANGED');
 await verifyResponsibilityEvidence(tx,row.source.evidence);
 const legal=await responsibilityLegalSource(tx,src,row.source.legal?.id);
 ensure(canonicalHash(legal)===canonicalHash(row.source.legal),409,'RESPONSIBILITY_TERMINATION_SOURCE');
 const amounts=ordinaryResponsibilityAmounts(src.source.physical,src.source.bills,{...row.source.amounts,reductions:row.source.reductions});
 ensure(canonicalHash(amounts)===canonicalHash(row.source.amounts),409,'RESPONSIBILITY_SOURCE_CHANGED');
 return amounts;
}
export async function proposeOrdinaryResponsibility(tx:any,orderId:string,segmentId:string,actor:any,raw:unknown){
 const i=responsibilityProposal.parse(raw);ensure(['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'segment-responsibility:'+segmentId,'PROPOSE',i,async()=>{
  const src=await readOrdinaryResponsibilitySource(tx,orderId,segmentId,actor);
  ensure(src.segment.responsibilitySettlementRequired&&src.segment.revision===i.revision&&src.sourceHash===i.sourceHash,409,'REVISION_CONFLICT');
  ensure(!await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId}}),409,'RESPONSIBILITY_ALREADY_PROPOSED');
  for(const bill of src.bills){const b=balanceFromBill(bill);ensure(!b.serviceReductionAmount&&!b.creditAmount&&!b.depositAppliedAmount&&!bill.payments.some((p:any)=>p.reconciliationRequired||['CREATING','PENDING'].includes(p.status)),409,'RESPONSIBILITY_FUNDS_REVIEW');}
  const amounts=ordinaryResponsibilityAmounts(src.source.physical,src.source.bills,i),evidence=await evidence04(tx,i.evidenceFileIds,actor.id,src.order.customerId);await verifyResponsibilityEvidence(tx,evidence);
  const legal=await responsibilityLegalSource(tx,src,i.terminationId),source={physical:src.source,physicalHash:src.sourceHash,legal,basis:i.basis,evidence,amounts,reductions:[...i.reductions].sort((a,b)=>a.billId.localeCompare(b.billId))};
  const row=await tx.luxurySegmentResponsibilitySettlement.create({data:{segmentId,orderId,customerId:src.order.customerId,source,sourceHash:canonicalHash(source),createdBy:actor.id}});
  await audit(tx,actor.id,'SEGMENT_RESPONSIBILITY_PROPOSED','orders',orderId,{settlementId:row.id,sourceHash:row.sourceHash,source});
  return readOrdinaryResponsibility(tx,orderId,segmentId,actor);
 });
}
export async function commandOrdinaryResponsibility(tx:any,orderId:string,segmentId:string,actor:any,action:'REVIEW'|'CONFIRM'|'EXECUTE'|'RECHECK',raw:unknown){
 const i=responsibilityCommand.parse(raw);ensure(action==='CONFIRM'?actor.role==='CUSTOMER':['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'segment-responsibility:'+segmentId,action,i,async()=>{
  const src=await readOrdinaryResponsibilitySource(tx,orderId,segmentId,actor),row=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId}});await verifyOrdinaryResponsibility(tx,src,row);
  ensure(row.revision===i.revision&&row.sourceHash===i.sourceHash,409,'REVISION_CONFLICT');
  const excluded=[row.createdBy,...row.source.evidence.map((e:any)=>e.adminId).filter(Boolean)];
  if(action==='REVIEW'){
   ensure(row.status==='PROPOSED',409,'REVISION_CONFLICT');await assertIndependentStaffReview(tx,actor.id,excluded,'INDEPENDENT_FINANCE_REQUIRED');
   await tx.luxurySegmentResponsibilitySettlement.update({where:{id:row.id},data:{status:'REVIEWED',reviewedBy:actor.id,reviewedAt:new Date(),revision:{increment:1}}});
  }else if(action==='CONFIRM'){
   ensure(row.customerId===actor.id&&!row.customerConfirmedAt&&['PROPOSED','REVIEWED'].includes(row.status),409,'REVISION_CONFLICT');await requireElectronicCustomerIdentity(tx,actor.id);
   await tx.luxurySegmentResponsibilitySettlement.update({where:{id:row.id},data:{customerConfirmedAt:new Date(),revision:{increment:1}}});
  }else if(action==='EXECUTE'){
   ensure(row.status==='REVIEWED'&&row.reviewedAt&&row.customerConfirmedAt,409,'RESPONSIBILITY_CONFIRMATION_REQUIRED');await assertIndependentStaffReview(tx,row.reviewedBy,excluded,'INDEPENDENT_FINANCE_REQUIRED');
   for(const reduction of row.source.reductions){const bill=src.bills.find((b:any)=>b.id===reduction.billId);if(reduction.amount)await applySegmentBillReduction(tx,src.order,src.segment,bill,reduction.amount,actor.id,'ORDINARY_RESPONSIBILITY',row.customerConfirmedAt,{responsibilitySettlementId:row.id,settlementHash:row.sourceHash,physicalHash:src.sourceHash});}
   await tx.luxurySegmentResponsibilitySettlement.update({where:{id:row.id},data:{status:'EXECUTED',executedAt:new Date(),payoutStatus:row.source.amounts.compensationAmount?'RESERVED':null,revision:{increment:1}}});
   await tx.luxuryServiceSegment.update({where:{id:segmentId},data:{chargedMonths:row.source.amounts.chargedMonths,revision:{increment:1}}});
   await tx.luxurySubscription.update({where:{id:src.subscription.id},data:{revision:{increment:1}}});
  }else ensure(row.status==='EXECUTED',409,'RESPONSIBILITY_CONFIRMATION_REQUIRED');
  await audit(tx,actor.id,'SEGMENT_RESPONSIBILITY_'+action,'orders',orderId,{settlementId:row.id,sourceHash:row.sourceHash,amounts:row.source.amounts},actor.role==='CUSTOMER'?'CUSTOMER':'ADMIN');
  if(action==='EXECUTE'||action==='RECHECK')await recheckOrdinaryResponsibilities(tx,orderId,actor.id,segmentId);
  return readOrdinaryResponsibility(tx,orderId,segmentId,actor);
 });
}

/** Caller holds the Order lock. An agreement alone never clears unperformed money obligations. */
export async function recheckOrdinaryResponsibilities(tx:any,orderId:string,actorId:string,segmentId?:string){
 const rows=await tx.luxurySegmentResponsibilitySettlement.findMany({where:{orderId,status:'EXECUTED',...(segmentId?{segmentId}:{})}}),clearedSegmentIds:string[]=[];
 for(const row of rows){
  const src=await readOrdinaryResponsibilitySource(tx,orderId,row.segmentId,{id:actorId,role:'FINANCE'});if(!src.segment.responsibilitySettlementRequired)continue;await verifyOrdinaryResponsibility(tx,src,row);
  if(!row.reviewedAt||!row.customerConfirmedAt||src.segment.chargedMonths!==row.source.amounts.chargedMonths)continue;
  if(row.source.amounts.compensationAmount&&(row.payoutStatus!=='CONFIRMED'||!row.payoutPaidAt||!row.payoutReviewedBy||!row.payoutReceiptKey))continue;
  if(row.source.amounts.compensationAmount)await(await import('./responsibility-payout')).verifyOrdinaryPayout(tx,row);
  const reductions=await tx.luxurySegmentBillReduction.findMany({where:{segmentId:row.segmentId}});
  if(row.source.reductions.some((r:any)=>r.amount&&!reductions.some((v:any)=>v.billId===r.billId&&v.amount===r.amount&&v.sourceHash===canonicalHash(v.source)&&v.source.refs?.responsibilitySettlementId===row.id&&v.source.refs?.settlementHash===row.sourceHash)))continue;
  if(src.bills.some((b:any)=>{const money=balanceFromBill(b);return money.payableAmount||money.cashRefundDueAmount||b.payments.some((p:any)=>p.reconciliationRequired||['CREATING','PENDING'].includes(p.status));}))continue;
  const refunds=await refundObligationReadiness(tx,orderId);if(refunds.items.some((v:any)=>v.remainingAmount||v.requiresRefundSourceReview))continue;
  await tx.luxuryServiceSegment.update({where:{id:row.segmentId},data:{responsibilitySettlementRequired:false,revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:src.subscription.id},data:{revision:{increment:1}}});
  await audit(tx,actorId,'ORDINARY_SEGMENT_RESPONSIBILITY_SETTLED','orders',orderId,{segmentId:row.segmentId,settlementId:row.id,sourceHash:row.sourceHash,chargedMonths:row.source.amounts.chargedMonths,payoutReceiptKey:row.payoutReceiptKey,refunds:refunds.items.map((r:any)=>({id:r.id,sourceHash:r.sourceHash,completedAmount:r.completedAmount}))});clearedSegmentIds.push(row.segmentId);
 }
 return {clearedSegmentIds};
}
