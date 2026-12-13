import type {PartnerStatementRecovery,PartnerStatementRecoveryReview,Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {intact,recoveryProgress} from './statement-recovery-policy';

type Report=Omit<PartnerStatementRecovery,'id'|'entryHash'|'createdAt'>;
type Review=Omit<PartnerStatementRecoveryReview,'reviewHash'|'createdAt'>;
export type Entry=Omit<PartnerStatementRecovery,'entry'>&{entry:any;review:PartnerStatementRecoveryReview|null;decision:string|null};
export function reportHash({settlementId,ownerId,version,kind,amount,paymentId,paymentLineId,targetId,targetLineId,entry,recordedBy}:Report){
 return canonicalHash({settlementId,ownerId,version,kind,amount,paymentId,paymentLineId,targetId,targetLineId,entry,recordedBy});
}
export function reviewHash({recoveryId,decision,reason,postingKey,proofSha256,reviewedBy}:Review,entryHash:string){
 return canonicalHash({recoveryId,decision,reason,postingKey,proofSha256,reviewedBy,entryHash});
}
export async function recoveryEntries(tx:Prisma.TransactionClient,ownerId:string,filter:Prisma.PartnerStatementRecoveryWhereInput):Promise<Entry[]>{
 const rows=await tx.partnerStatementRecovery.findMany({where:{ownerId,AND:filter},orderBy:[{createdAt:'asc'},{version:'asc'},{id:'asc'}]});
 if(!rows.length)return [];
 const reviews=await tx.partnerStatementRecoveryReview.findMany({where:{recoveryId:{in:rows.map(r=>r.id)}}});
 const decisions=new Map(reviews.map(r=>[r.recoveryId,r]));
 return rows.map(r=>{
  const review=decisions.get(r.id)??null;
  const data=r.entry as any;
  intact(reportHash(r)===r.entryHash&&r.kind===data.kind&&r.amount===data.amountFen&&
   (data.targetId??null)===r.targetId&&(data.targetLineId??null)===r.targetLineId&&
   (data.paymentId??null)===r.paymentId&&(data.paymentLineId??null)===r.paymentLineId);
  if(review){
   intact(review.reviewedBy!==r.recordedBy&&reviewHash(review,r.entryHash)===review.reviewHash);
   if(review.decision==='APPROVE')intact(review.postingKey===data.postingKey&&
    canonicalHash(review.proofSha256)===canonicalHash(data.evidence.map((e:any)=>e.sha256)));
  }
  return {...r,entry:data,review,decision:review?.decision??null};
 });
}
export function recoveryRecord(r:Entry){
 const {entry,review}=r;
 const {evidence,basisEvidence,postingKey,proofHash,otherProofHash,...data}=entry;
 return {id:r.id,version:r.version,settlementId:r.settlementId,entryHash:r.entryHash,createdAt:r.createdAt,
  recordedBy:r.recordedBy,uploaders:[...new Set([...evidence,...basisEvidence].map(f=>f.adminId))],
  ...data,review:review?{decision:review.decision,reviewedBy:review.reviewedBy,reason:review.reason,createdAt:review.createdAt}:null};
}
export async function recoveryDetail(tx:Prisma.TransactionClient,row:any,read:boolean){
 if(!['OFFSET_REQUIRED','RECOVERED'].includes(row.status))return {};
 const records=await recoveryEntries(tx,row.ownerId,{settlementId:row.id});
 records.forEach((r,i)=>intact(r.version===i+1));
 const progress=recoveryProgress(row.payableAmount,records);
 intact((progress.phase==='RECOVERED')===(row.status==='RECOVERED'));
 return {recoveryProgress:progress,...(read?{recoveries:records.map(recoveryRecord)}:{})};
}
