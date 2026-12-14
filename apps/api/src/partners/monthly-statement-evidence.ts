import {z} from 'zod';
import {recoveryDetail} from './statement-recovery-ledger';
import {transferDetail} from './statement-transfer-ledger';
import {canonicalHash} from '../customers/types';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {assertNotAssetFiles} from '../files/asset-files';
import {assertStoredFinanceBytes} from '../files/storage';
import {changedRevision,commandFields,evidenceIds,financeCommand,financialFiles,requireFinance,type RevenueActor} from './revenue-types';

const text=z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f]+$/);
export const confirmInput=z.object({
 ...commandFields,statementHash:z.string().regex(/^[a-f0-9]{64}$/),documentNumber:text,
 ownerSigner:text,platformSigner:text,ownerAuthority:text,platformAuthority:text,
 confirmedAt:z.iso.datetime({offset:true}).refine(s=>/T\d\d:\d\d:\d\d(?:\.\d{1,3})?\+08:00$/.test(s)),
 evidenceFileIds:evidenceIds,
}).strict();

export async function checkedEvidence(tx:any,ownerId:string,ids:string[],kind='SETTLEMENT'){
 const files=await financialFiles(tx,ownerId,ids,kind);
 await assertNotAssetFiles(tx,ids);
 const bindings=await tx.partnerSettlementFile.findMany({where:{ownerId,fileId:{in:ids},kind}});
 const list=ids.map(id=>files.find((f:any)=>f.id===id));
 for(const file of list){
  ensure(file&&!file.customerId&&bindings.some((b:any)=>b.fileId===file.id&&b.uploadedBy===file.adminId),
   409,'SETTLEMENT_EVIDENCE_REQUIRED','凭证上传人与合作商绑定不一致');
  await assertStoredFinanceBytes(file);
 }
 return list.map(({id,sha256,size,adminId,mimeType})=>({id,sha256,size,adminId,mimeType}));
}

export function isMonthly(lines:any[]){return lines.some(l=>l.sourceType==='C02_FIXED'||l.sourceType==='C03_BASE'||l.sourceType==='C03_ADDITIONAL'||l.sourceType==='C03_SCENE'||l.sourceType==='C03_ADJUSTMENT');}
export function statementHash(row:any,lines:any[]){
 const {id,ownerId,createdBy,createdAt,periodStart,periodEnd,accountVersionId,accountHash,payableAmount,explanation}=row;
 // Ignore display masking, workflow state, and the claim slot released on rejection.
 const entries=lines.map(({id,ownerId,category,sourceType,sourceId,sourceSnapshot,payableAmount,explanation,evidenceFileIds})=>
  ({id,ownerId,category,sourceType,sourceId,sourceSnapshot,payableAmount,explanation,evidenceFileIds})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return canonicalHash({version:'C04_V1',id,ownerId,createdBy,createdAt,periodStart,periodEnd,accountVersionId,accountHash,payableAmount,explanation,entries});
}
async function adjustmentLinks(tx:any,row:any,lines:any[]){
 const successors=await tx.partnerSettlementLine.findMany({where:{ownerId:row.ownerId,sourceType:{in:['C02_FIXED','C03_ADJUSTMENT']},
  originalSettlementLineId:{in:lines.map(l=>l.id)}},select:{originalSettlementLineId:true,settlementId:true}});
 if(!successors.length)return [];
 const records=await tx.partnerSettlement.findMany({where:{id:{in:successors.map((s:any)=>s.settlementId)},ownerId:row.ownerId},
  select:{id:true,status:true,payableAmount:true,createdAt:true},orderBy:{createdAt:'desc'}});
 return records.map((s:any)=>({...s,originalLineId:successors.find((l:any)=>l.settlementId===s.id).originalSettlementLineId}));
}
export async function monthlyDetail(tx:any,row:any,lines:any[],readPayments=false){
 if(!isMonthly(lines))return {};
 const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:row.id}});
 const verified=['APPROVED','OFFSET_REQUIRED','PAYMENT_RECORDED','PAID','SETTLED','RECOVERED'].includes(row.status);
 return {c04:{...await recoveryDetail(tx,row,readPayments),adjustments:await adjustmentLinks(tx,row,lines),...await transferDetail(tx,row,lines,readPayments),statementHash:statementHash(row,lines),
  status:verified?'VERIFIED':row.status==='SUBMITTED'&&proof?'RECORDED':row.status,
  confirmation:proof?{...proof.basis,documentNumber:proof.documentNumber,evidenceFileIds:proof.evidenceFileIds,
   recordedBy:proof.recordedBy,recordedAt:proof.createdAt,proofHash:proof.proofHash}:null}};
}
export async function proofOperators(tx:any,row:any,lines:any[]){
 if(!isMonthly(lines))return [];
 const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:row.id}});
 if(!proof)return [];
 const files=await financialFiles(tx,row.ownerId,proof.evidenceFileIds);
 return [proof.recordedBy,...files.map((file:any)=>file.adminId)];
}
export async function validateConfirmation(tx:any,row:any,lines:any[]){
 const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:row.id}});
 ensure(proof,409,'C04_BILATERAL_REQUIRED','请先登记双方对本单无争议部分的确认凭证');
 const {ownerId,settlementId,statementHash:expected,basis,documentNumber,recordedBy,evidenceFileIds,evidenceSha256}=proof;
 const evidence=await checkedEvidence(tx,row.ownerId,evidenceFileIds);
 ensure(ownerId===row.ownerId&&expected===statementHash(row,lines)&&
  proof.proofHash===canonicalHash({ownerId,settlementId,statementHash:expected,basis,documentNumber,recordedBy,evidenceFileIds,evidenceSha256,evidence}),
  409,'C04_DIGEST','已确认对账单或凭证摘要不一致，请核查原件');
}
export async function withStatement(tx:any,actor:RevenueActor,id:string,action:string,
 input:{revision:number;idempotencyKey:string},work:(row:any,lines:any[])=>Promise<any>){
 await requireFinance(tx,actor);
 const initial=await tx.partnerSettlement.findUnique({where:{id}});
 ensure(initial,404,'NOT_FOUND','结算单不存在');
 return financeCommand(tx,actor,initial.ownerId,`settlement.rent.${action}:${id}`,input,async()=>{
  const row=await tx.partnerSettlement.findUnique({where:{id}});
  changedRevision(row,input.revision);
  const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:id}});
  ensure(isMonthly(lines),409,'C04_REQUIRED','仅适用于按逐车约定编制的月度对账单');
  return work(row,lines);
 });
}
export async function registerConfirmation(tx:any,actor:RevenueActor,row:any,lines:any[],input:z.infer<typeof confirmInput>){
 ensure(row.status==='SUBMITTED',409,'SETTLEMENT_IMMUTABLE','只能为已提交且待复核的对账单登记凭证');
 const {id:settlementId,ownerId}=row;
 ensure(!await tx.partnerStatementConfirmation.findUnique({where:{settlementId}}),
  409,'C04_ALREADY_RECORDED','本对账单已有确认凭证，不能覆盖');
 const {revision,idempotencyKey,statementHash:expected,documentNumber,evidenceFileIds,...basis}=input;
 ensure(expected===statementHash(row,lines),409,'C04_DIGEST','请重新核对单据和摘要');
 const submitted=await tx.auditLog.findFirst({where:{resourceId:settlementId,resourceType:'partner-settlements',
  action:'PARTNER_SETTLEMENT_SUBMIT',actorId:row.submittedBy},orderBy:{createdAt:'desc'}});
 const time=Date.parse(basis.confirmedAt);
 ensure(submitted&&time>=+submitted.createdAt&&time<=Date.now(),409,'C04_CONFIRMATION_TIME','双方确认时间须在提交后且不能晚于当前时间');
 const evidence=await checkedEvidence(tx,ownerId,evidenceFileIds);
 const evidenceSha256=evidence.map(e=>e.sha256);
 const support=new Set(lines.flatMap(l=>l.sourceSnapshot.evidence.map((e:any)=>e.sha256)));
 ensure(new Set(evidenceSha256).size===evidence.length&&!evidenceSha256.some(h=>support.has(h)),
  409,'C04_SEPARATE_EVIDENCE','请单独上传双方对本单的确认凭证，不可沿用供车依据或重复附件');
 ensure(!await tx.partnerStatementConfirmation.findFirst({where:{OR:[{ownerId,documentNumber},{evidenceSha256:{hasSome:evidenceSha256}}]}}),
  409,'C04_PROOF_REUSED','该编号或确认凭证已登记，请查阅原记录');
 const fields={ownerId,settlementId,statementHash:expected,documentNumber,basis,recordedBy:actor.id,evidenceFileIds,evidenceSha256};
 const proofHash=canonicalHash({...fields,evidence});
 await tx.partnerStatementConfirmation.create({data:{...fields,proofHash}});
 const result=await tx.partnerSettlement.update({where:{id:settlementId},data:{revision:{increment:1}}});
 await audit(tx,actor.id,'PARTNER_C04_CONFIRMATION_RECORDED','partner-settlements',settlementId,{statementHash:expected,proofHash});
 return result;
}
