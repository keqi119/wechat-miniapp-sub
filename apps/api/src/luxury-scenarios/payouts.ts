import {requireAvailableBankReceipt} from '../billing/bank-receipt-claim';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import {refundStaff} from '../billing/refund-execution';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {assertNotAssetFiles} from '../files/asset-files';
import {readEvidenceBytes} from '../operations/online-handover';
import {archiveCommand} from '../offline-documents/command';
import type {CustomerBusinessScope} from '../business-scope/types';
import {lockCase} from './exception-views';
import {settlementDeadline} from './deadlines';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
const command=z.object({payoutId:z.string().min(1),revision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(128)});
const account=command.extend({accountName:z.string().trim().min(1).max(100),accountNumber:z.string().regex(/^\d{12,30}$/),accepted:z.literal(true)}).strict();
const record=command.extend({action:z.literal('RECORD'),evidenceFileId:z.string().min(1),bankCode:z.string().regex(/^[A-Z0-9]{3,16}$/),payerName:z.string().trim().min(1).max(100),externalReceipt:z.string().trim().regex(/^[a-zA-Z0-9-]{6,100}$/),recipientHash:z.string().regex(/^[a-f0-9]{64}$/),accountNumber:z.string().regex(/^\d{12,30}$/),amount:z.number().int().positive(),paidAt:z.string().datetime({offset:true}),result:z.literal('SETTLED')}).strict();
const trace=command.extend({action:z.literal('TRACE'),outcome:z.enum(['UNKNOWN','FAILED']),bankCode:z.string().regex(/^[A-Z0-9]{3,16}$/),payerName:z.string().trim().min(1).max(100),externalReceipt:z.string().trim().regex(/^[a-zA-Z0-9-]{6,100}$/),amount:z.number().int().positive(),recipientHash:z.string().regex(/^[a-f0-9]{64}$/),evidenceFileId:z.string().min(1)}).strict();
const retry=command.extend({action:z.literal('VERIFY_FAILURE'),receiptHash:z.string().regex(/^[a-f0-9]{64}$/),verifiedNoTransfer:z.literal(true)}).strict();
async function receiptFile(tx:any,id:string,actorId:string){
 await assertNotAssetFiles(tx,[id]);
 const f=await tx.storedFile.findUnique({where:{id}});
 ensure(f?.purpose==='refund-bank'&&!f.customerId&&!f.fieldTaskId&&f.adminId===actorId&&f.size>0&&/^[a-f0-9]{64}$/.test(f.sha256)&&['application/pdf','image/jpeg','image/png'].includes(f.mimeType),403,'FILE_OWNERSHIP');
 await readEvidenceBytes(f);
 return f;
}
const confirm=command.extend({action:z.literal('CONFIRM'),receiptHash:z.string().regex(/^[a-f0-9]{64}$/),verifiedBankReceipt:z.literal(true)}).strict();
async function load(tx:any,id:string,payoutId:string,scope?:CustomerBusinessScope){
 const row=await tx.luxurySettlement.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
 ensure(row?.status==='EXECUTED'&&row.confirmedAt,404,'NOT_FOUND');await lockCase(tx,row.caseId,scope);
 const p=await tx.compensationPayout.findFirst({where:{id:payoutId,customerId:row.customerId,orderId:row.orderId,line:{settlementId:id}},include:{line:{include:{credits:{include:{releases:true}},payouts:true}}}});
 ensure(p&&['NO_VEHICLE_COMPENSATION','TEMPORARY_COMPENSATION'].includes(p.line.kind)&&p.amount>p.cancelledAmount&&p.line.payouts.reduce((n:number,x:any)=>n+x.amount-x.cancelledAmount,0)+p.line.credits.reduce((n:number,c:any)=>n+c.amount-c.releases.reduce((s:number,r:any)=>s+r.amount,0),0)<=p.line.amount,409,'PAYOUT_SOURCE_CHANGED');
 return {row,p};
}
export async function bindPayoutAccount(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const i=account.parse(raw),{p}=await load(tx,id,i.payoutId,scope),actor={id:scope.customerId,role:'CUSTOMER'};
 const accountHash=canonicalHash(i.accountNumber),safe={...i,accountNumber:accountHash};
 return archiveCommand(tx,actor,p.id,'PAYOUT_ACCOUNT',safe,async()=>{
  ensure(p.status==='RESERVED'&&p.revision===i.revision&&!p.receiptKey,409,'PAYOUT_CHANGED');
  const identity=await requireElectronicCustomerIdentity(tx,scope.customerId);
  ensure(identity.customer.name===i.accountName,409,'PAYOUT_OWN_ACCOUNT_REQUIRED');
  const recipientJson={customerId:p.customerId,identityHash:identity.snapshot.identityHash,accountHash,maskedNumber:'****'+i.accountNumber.slice(-4)};
  const recipientHash=canonicalHash(recipientJson);
  const updated=await tx.compensationPayout.update({where:{id:p.id},data:{recipientJson,recipientHash,revision:{increment:1}}});
  return {id:p.id,revision:updated.revision,recipientHash,maskedNumber:recipientJson.maskedNumber};
 });
}
export async function recordCompensationPayout(tx:any,actor:any,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury-settlements',true);await refundStaff(tx,actor);
 const i=z.discriminatedUnion('action',[record,confirm,trace,retry]).parse(raw),{p,row}=await load(tx,id,i.payoutId);
 const safe=i.action==='RECORD'?{...i,accountNumber:canonicalHash(i.accountNumber),externalReceipt:canonicalHash(i.externalReceipt)}:i;
 return archiveCommand(tx,actor,p.id,'PAYOUT_'+i.action,safe,async()=>{
  ensure(i.revision===p.revision&&p.recipientJson&&p.recipientHash===canonicalHash(p.recipientJson)&&p.recipientJson.customerId===p.customerId,409,'PAYOUT_CHANGED');
  const identity=await requireElectronicCustomerIdentity(tx,p.customerId);ensure(identity.snapshot.identityHash===p.recipientJson.identityHash,409,'PAYOUT_OWN_ACCOUNT_REQUIRED');
  let data:any;
  if(i.action==='RECORD'){
   ensure(['RESERVED','UNKNOWN','FAILED'].includes(p.status)&&i.recipientHash===p.recipientHash&&canonicalHash(i.accountNumber)===p.recipientJson.accountHash&&i.amount===p.amount-p.cancelledAmount&&Date.parse(i.paidAt)>=+row.confirmedAt&&Date.parse(i.paidAt)<=Date.now(),409,'PAYOUT_RECEIPT_SOURCE');
   const f=await receiptFile(tx,i.evidenceFileId,actor.id);
   const receiptKey=canonicalHash({payerName:i.payerName,reference:i.externalReceipt});
   ensure(p.status!=='UNKNOWN'||p.receiptJson?.receiptKey===receiptKey,409,'PAYOUT_ORIGINAL_RESULT_REQUIRED');
   ensure(p.receiptJson?.outcome!=='FAILED_VERIFIED'||p.receiptJson?.receiptKey!==receiptKey,409,'PAYOUT_NEW_REFERENCE_REQUIRED');
   ensure(!await tx.refund.findFirst({where:{bankReceiptKey:receiptKey}}),409,'PAYOUT_RECEIPT_ALREADY_USED');
   ensure(!await tx.compensationPayout.findFirst({where:{receiptKey,id:{not:p.id}}}),409,'PAYOUT_RECEIPT_ALREADY_USED');
   await requireAvailableBankReceipt(tx,'PAYOUT',p.id,receiptKey,[f.sha256]);
   const receiptJson={amount:i.amount,recipientHash:p.recipientHash,receiptKey,paidAt:new Date(i.paidAt).toISOString(),bankCode:i.bankCode,payerName:i.payerName,fileId:f.id,fileHash:f.sha256,uploadedBy:f.adminId};
   data={status:'RECORDED',recordedBy:actor.id,recordedAt:new Date(),receiptJson,receiptKey,evidenceFileId:f.id};
  }else if(i.action==='TRACE'){
   const receiptKey=canonicalHash({payerName:i.payerName,reference:i.externalReceipt});
   ensure(p.receiptJson?.outcome!=='FAILED_VERIFIED'||p.receiptJson?.receiptKey!==receiptKey,409,'PAYOUT_NEW_REFERENCE_REQUIRED');
   ensure(p.recipientHash===i.recipientHash&&p.amount-p.cancelledAmount===i.amount&&(['RESERVED','FAILED'].includes(p.status)||p.status==='UNKNOWN'&&p.receiptJson?.receiptKey===receiptKey),409,'PAYOUT_ORIGINAL_RESULT_REQUIRED');
   ensure(!await tx.refund.findFirst({where:{bankReceiptKey:receiptKey}})&&!await tx.compensationPayout.findFirst({where:{receiptKey,id:{not:p.id}}}),409,'PAYOUT_RECEIPT_ALREADY_USED');
   const f=await receiptFile(tx,i.evidenceFileId,actor.id);
   await requireAvailableBankReceipt(tx,'PAYOUT',p.id,receiptKey,[f.sha256]);
   const receiptJson={receiptKey,bankCode:i.bankCode,outcome:i.outcome,fileId:f.id,fileHash:f.sha256,uploadedBy:actor.id,recipientHash:i.recipientHash,amount:i.amount,observedAt:new Date().toISOString()};
   data={status:'UNKNOWN',receiptKey,receiptJson,evidenceFileId:f.id,recordedAt:new Date(),recordedBy:actor.id};
  }else if(i.action==='VERIFY_FAILURE'){
   const proof=p.receiptJson;
   ensure(p.status==='UNKNOWN'&&proof?.outcome==='FAILED'&&canonicalHash(proof)===i.receiptHash&&proof.receiptKey===p.receiptKey,409,'PAYOUT_ORIGINAL_RESULT_REQUIRED');
   const f=await receiptFile(tx,p.evidenceFileId,proof.uploadedBy);
   ensure(f.sha256===proof.fileHash,409,'PAYOUT_RECEIPT_SOURCE');await assertIndependentStaffReview(tx,actor.id,[p.recordedBy,f.adminId],'INDEPENDENT_FINANCE_REQUIRED');
   data={status:'RESERVED',reviewedBy:actor.id,receiptJson:{...proof,outcome:'FAILED_VERIFIED',failureReviewedBy:actor.id,failureReviewedAt:new Date().toISOString()}};
  }else{
   const proof=p.receiptJson;
   ensure(p.status==='RECORDED'&&proof&&canonicalHash(proof)===i.receiptHash&&proof.recipientHash===p.recipientHash&&proof.amount===p.amount-p.cancelledAmount&&proof.receiptKey===p.receiptKey,409,'PAYOUT_RECEIPT_SOURCE');
   const f=await receiptFile(tx,p.evidenceFileId,proof.uploadedBy);
   ensure(f&&f.sha256===proof.fileHash&&f.adminId===proof.uploadedBy&&f.purpose==='refund-bank',409,'PAYOUT_RECEIPT_SOURCE');
   await assertIndependentStaffReview(tx,actor.id,[p.createdBy,p.recordedBy,f.adminId],'INDEPENDENT_FINANCE_REQUIRED');
   data={status:'CONFIRMED',reviewedBy:actor.id,paidAt:new Date(proof.paidAt)};
  }
  const out=await tx.compensationPayout.update({where:{id:p.id},data:{...data,revision:{increment:1}}});
  await audit(tx,actor.id,'PAYOUT_'+i.action,'luxury-settlements',id,{payoutId:p.id,receiptKey:out.receiptKey});
  const order=await tx.order.findUniqueOrThrow({where:{id:row.orderId}});
  if(out.status==='CONFIRMED'&&isSegmentedMainCar(order))await(await import('./finance-exit')).recheckSegmentResponsibilities(tx,row.orderId,actor.id);
  return {id:p.id,revision:out.revision,status:out.status,amount:p.amount-p.cancelledAmount,receiptHash:canonicalHash(out.receiptJson),deadline:settlementDeadline(row.confirmedAt,isSegmentedMainCar(order)?7:3)};
 });
}
