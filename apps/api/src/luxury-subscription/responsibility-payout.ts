import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {assertNotAssetFiles} from '../files/asset-files';
import {readEvidenceBytes} from '../operations/online-handover';
import {requireAvailableBankReceipt} from '../billing/bank-receipt-claim';
import {responsibilityCommand} from './responsibility-policy';
import {readOrdinaryResponsibilitySource} from './responsibility-source';
import {verifyOrdinaryResponsibility,readOrdinaryResponsibility,recheckOrdinaryResponsibilities} from './responsibility';

const accountInput=responsibilityCommand.extend({accountName:z.string().trim().min(1).max(100),accountNumber:z.string().regex(/^\d{12,30}$/),accepted:z.literal(true)}).strict();
const recordInput=responsibilityCommand.extend({evidenceFileId:z.string().min(1),bankCode:z.string().regex(/^[A-Z0-9]{3,16}$/),payerName:z.string().trim().min(1).max(100),externalReceipt:z.string().trim().regex(/^[a-zA-Z0-9-]{6,100}$/),recipientHash:z.string().regex(/^[a-f0-9]{64}$/),accountNumber:z.string().regex(/^\d{12,30}$/),amount:z.number().int().positive().max(2147483647),paidAt:z.string().datetime({offset:true}),result:z.literal('SETTLED')}).strict();
const reviewInput=responsibilityCommand.extend({receiptHash:z.string().regex(/^[a-f0-9]{64}$/),verifiedBankReceipt:z.literal(true)}).strict();
async function receiptFile(tx:any,id:string,actorId:string){
 await assertNotAssetFiles(tx,[id]);const file=await tx.storedFile.findUnique({where:{id}});
 ensure(file?.adminId===actorId&&!file.customerId&&!file.fieldTaskId&&file.purpose==='refund-bank'&&file.size>0&&/^[a-f0-9]{64}$/.test(file.sha256)&&['application/pdf','image/png','image/jpeg'].includes(file.mimeType),403,'FILE_OWNERSHIP');await readEvidenceBytes(file);return file;
}
export async function verifyOrdinaryPayout(tx:any,row:any){
 const proof=row.payoutReceiptJson,recipient=row.recipientJson;
 ensure(row.status==='EXECUTED'&&row.customerConfirmedAt&&recipient&&row.recipientHash===canonicalHash(recipient)&&recipient.customerId===row.customerId&&proof?.recipientHash===row.recipientHash&&proof.amount===row.source.amounts.compensationAmount&&proof.receiptKey===row.payoutReceiptKey&&Date.parse(proof.paidAt)>=+row.customerConfirmedAt&&Date.parse(proof.paidAt)<=Date.now(),409,'RESPONSIBILITY_PAYOUT_SOURCE');
 // Identity was current when the customer bound this account and when the actual payment was recorded.
 // Later read/verification of that completed bank fact must not depend on refreshing today's login identity.
 ensure(/^[a-f0-9]{64}$/.test(recipient.identityHash)&&/^[a-f0-9]{64}$/.test(recipient.accountHash),409,'PAYOUT_OWN_ACCOUNT_REQUIRED');
 const file=await receiptFile(tx,proof.fileId,proof.uploadedBy);ensure(file.sha256===proof.fileHash&&row.payoutRecordedBy===proof.uploadedBy,409,'RESPONSIBILITY_PAYOUT_SOURCE');
 await requireAvailableBankReceipt(tx,'PAYOUT',row.id,row.payoutReceiptKey,[file.sha256]);
 if(row.payoutStatus==='CONFIRMED')await assertIndependentStaffReview(tx,row.payoutReviewedBy,[row.createdBy,row.payoutRecordedBy,file.adminId],'INDEPENDENT_FINANCE_REQUIRED');
 return {file,proof};
}
export async function commandOrdinaryResponsibilityPayout(tx:any,orderId:string,segmentId:string,actor:any,action:'ACCOUNT'|'RECORD'|'REVIEW',raw:unknown){
 const i:any=(action==='ACCOUNT'?accountInput:action==='RECORD'?recordInput:reviewInput).parse(raw);
 ensure(action==='ACCOUNT'?actor.role==='CUSTOMER':['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');await lockOrder(tx,orderId);
 const safe={...i,...(i.accountNumber?{accountNumber:canonicalHash(i.accountNumber)}:{}),...(i.externalReceipt?{externalReceipt:canonicalHash(i.externalReceipt)}:{})};
 return archiveCommand(tx,actor,'segment-responsibility:'+segmentId,'PAYOUT_'+action,safe,async()=>{
  const src=await readOrdinaryResponsibilitySource(tx,orderId,segmentId,actor),row=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId}});await verifyOrdinaryResponsibility(tx,src,row);
  ensure(row.revision===i.revision&&row.sourceHash===i.sourceHash&&row.status==='EXECUTED'&&row.customerConfirmedAt&&row.source.amounts.compensationAmount>0,409,'REVISION_CONFLICT');
  let data:any;
  if(action==='ACCOUNT'){
   ensure(row.customerId===actor.id&&row.payoutStatus==='RESERVED'&&!row.payoutReceiptKey,409,'RESPONSIBILITY_PAYOUT_SOURCE');const identity=await requireElectronicCustomerIdentity(tx,actor.id);
   ensure(identity.customer.name===i.accountName,409,'PAYOUT_OWN_ACCOUNT_REQUIRED');
   const recipientJson={customerId:actor.id,identityHash:identity.snapshot.identityHash,accountHash:canonicalHash(i.accountNumber),maskedNumber:'****'+i.accountNumber.slice(-4)};
   data={recipientJson,recipientHash:canonicalHash(recipientJson)};
  }else if(action==='RECORD'){
   ensure(row.payoutStatus==='RESERVED'&&!row.payoutReceiptKey&&row.recipientHash===i.recipientHash&&row.recipientHash===canonicalHash(row.recipientJson)&&canonicalHash(i.accountNumber)===row.recipientJson.accountHash&&row.source.amounts.compensationAmount===i.amount&&Date.parse(i.paidAt)>=+row.customerConfirmedAt&&Date.parse(i.paidAt)<=Date.now(),409,'RESPONSIBILITY_PAYOUT_SOURCE');
   const identity=await requireElectronicCustomerIdentity(tx,row.customerId);ensure(identity.snapshot.identityHash===row.recipientJson.identityHash,409,'PAYOUT_OWN_ACCOUNT_REQUIRED');
   const file=await receiptFile(tx,i.evidenceFileId,actor.id),receiptKey=canonicalHash({payerName:i.payerName,reference:i.externalReceipt});
   await requireAvailableBankReceipt(tx,'PAYOUT',row.id,receiptKey,[file.sha256]);
   const receiptJson={amount:i.amount,recipientHash:row.recipientHash,receiptKey,paidAt:new Date(i.paidAt).toISOString(),bankCode:i.bankCode,payerName:i.payerName,fileId:file.id,fileHash:file.sha256,uploadedBy:actor.id};
   data={payoutStatus:'RECORDED',payoutRecordedBy:actor.id,payoutReceiptKey:receiptKey,payoutReceiptJson:receiptJson};
  }else{
   ensure(row.payoutStatus==='RECORDED'&&canonicalHash(row.payoutReceiptJson)===i.receiptHash,409,'RESPONSIBILITY_PAYOUT_SOURCE');const {file,proof}=await verifyOrdinaryPayout(tx,row);
   await assertIndependentStaffReview(tx,actor.id,[row.createdBy,row.payoutRecordedBy,file.adminId],'INDEPENDENT_FINANCE_REQUIRED');data={payoutStatus:'CONFIRMED',payoutReviewedBy:actor.id,payoutPaidAt:new Date(proof.paidAt)};
  }
  await tx.luxurySegmentResponsibilitySettlement.update({where:{id:row.id},data:{...data,revision:{increment:1}}});
  await audit(tx,actor.id,'ORDINARY_RESPONSIBILITY_PAYOUT_'+action,'orders',orderId,{settlementId:row.id,sourceHash:row.sourceHash,receiptKey:data.payoutReceiptKey??row.payoutReceiptKey},action==='ACCOUNT'?'CUSTOMER':'ADMIN');
  if(action==='REVIEW')await recheckOrdinaryResponsibilities(tx,orderId,actor.id,segmentId);
  return readOrdinaryResponsibility(tx,orderId,segmentId,actor);
 });
}
