import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';

export function bankReference(value:string){
 return value.normalize('NFKC').replace(/\s+/gu,'').toUpperCase();
}

// Only finalized C04 payments lock a receipt. An unverified bank report may
// still be corrected or returned without consuming the receipt.
export async function rejectVerifiedReceipt(tx:Prisma.TransactionClient,reference:string,files:{sha256:string}[]){
 const receiptKey=canonicalHash(bankReference(reference)),hashes=files.map(f=>f.sha256);
 const repeated=await tx.partnerStatementTransferEvent.findFirst({
  where:{OR:[{receiptKey},{receiptSha256:{hasSome:hashes}}]},select:{id:true}});
 const recovered=await tx.partnerStatementRecoveryReview.findFirst({
  where:{OR:[{postingKey:receiptKey},{proofSha256:{hasSome:hashes}}]},select:{recoveryId:true}});
 ensure(!repeated&&!recovered,409,'C04_RECEIPT_DUPLICATE','相同回单编号或文件已入账，请查阅原记录');
}

export async function rejectLegacyReceipt(tx:Prisma.TransactionClient,reference:string,hashes:string[]){
 // Old payments have no normalized key. Match the previous records in place
 // without updating historic documents or exposing their account data.
 const normalized=bankReference(reference);
 const found=await tx.$queryRaw<{id:string}[]>`
  SELECT "id" FROM "PartnerSettlementPayment"
  WHERE "statementTransferId" IS NULL AND "status" IN ('RECONCILED','RECORDED')
    AND upper(regexp_replace(normalize("reference",NFKC),'[[:space:]]','','g'))=${normalized}
  LIMIT 1`;
 const matches=await tx.storedFile.findMany({where:{purpose:'partner-settlement',sha256:{in:hashes}},select:{id:true}});
 const prior=matches.length&&await tx.partnerSettlementPayment.findFirst({where:{statementTransferId:null,
  status:{in:['RECONCILED','RECORDED']},evidenceFileIds:{hasSome:matches.map(m=>m.id)}},select:{id:true}});
 ensure(!found.length&&!prior,409,'C04_RECEIPT_DUPLICATE','相同回单编号或文件已用于其他付款');
}
