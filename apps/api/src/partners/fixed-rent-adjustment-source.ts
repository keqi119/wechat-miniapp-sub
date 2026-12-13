import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {checkedEvidence,statementHash,validateConfirmation} from './monthly-statement-evidence';
import {adjustmentClaim,fixedAdjustment} from './fixed-rent-adjustment-policy';
import type {fixedRentPreview} from './fixed-rent-preview';

type Preview=Awaited<ReturnType<typeof fixedRentPreview>>;
type Evidence=Awaited<ReturnType<typeof checkedEvidence>>;
type Facts={reason:string;occurredOn:string;documentNumber:string;revision:number};
const reviewed=new Set(['APPROVED','PAYMENT_RECORDED','PAID','OFFSET_REQUIRED','RECOVERED','SETTLED']);

export async function originalForAdjustment(tx:any,row:any,lines:any[],lineId:string){
 const line=lines.find(l=>l.id===lineId);
 ensure(row&&line&&reviewed.has(row.status)&&row.reviewedBy&&row.reviewedAt&&line.settlementId===row.id&&
  line.ownerId===row.ownerId&&line.sourceType==='C02_FIXED'&&line.rentClaimKey&&line.rentClaimKey===line.sourceId&&
  ['FIXED_RENT','ADJUSTMENT'].includes(line.category),409,'C04_ADJUSTMENT_SOURCE','请从已复核的固定保底明细发起更正');
 await validateConfirmation(tx,row,lines);
 const proof=await tx.partnerStatementConfirmation.findUniqueOrThrow({where:{settlementId:row.id}});
 const previous:Preview=line.sourceSnapshot.preview;
 const {agreement,calculation,facts,digest}=previous;
 const support=await checkedEvidence(tx,row.ownerId,line.evidenceFileIds);
 ensure(agreement.ownerId===row.ownerId&&canonicalHash(support)===canonicalHash(line.sourceSnapshot.evidence)&&
  canonicalHash({agreement,calculation,facts})===digest,409,'C04_DIGEST','上次对账的供车原件或金额摘要已变化');
 return {row,line,proof,previous,support,originalStatementHash:statementHash(row,lines)};
}
type Parent=Awaited<ReturnType<typeof originalForAdjustment>>;
function sameVehicle(previous:Preview,current:Preview){
 const a=previous.agreement,b=current.agreement;
 return a.ownerId===b.ownerId&&a.agreementVersionId===b.agreementVersionId&&a.vehicleId===b.vehicleId&&
  a.vin===b.vin&&a.termHash===b.termHash&&a.signedSha256===b.signedSha256&&a.archiveVersionId===b.archiveVersionId&&
  previous.facts.month===current.facts.month;
}
export function adjustmentSnapshot(parent:Parent,current:Preview,support:Evidence,input:Facts){
 const {row,line,proof,previous,originalStatementHash}=parent;
 ensure(sameVehicle(previous,current),409,'C04_ADJUSTMENT_SCOPE','仅能按前次已签约定、同一辆车及原账期重算');
 const amounts=fixedAdjustment(previous.calculation,current.calculation);
 ensure(canonicalHash(previous.facts)!==canonicalHash(current.facts)||
  canonicalHash(previous.calculation)!==canonicalHash(current.calculation),409,'C04_ADJUSTMENT_UNCHANGED','供车事实和计付结果没有变化');
 const prior=new Set([...parent.support.map(f=>f.sha256),...proof.evidenceSha256]);
 ensure(support.some(f=>!prior.has(f.sha256))&&new Set(support.map(f=>f.sha256)).size===support.length&&
  !support.some(f=>proof.evidenceSha256.includes(f.sha256)),409,'C04_ADJUSTMENT_EVIDENCE','请单独上传新事实的原件，不能仅沿用上次凭证');
 const origin=line.sourceSnapshot.adjustment;
 return {kind:'C02_ADJUSTMENT_V1',sequence:(origin?.sequence??0)+1,rootSettlementId:origin?.rootSettlementId??row.id,
  rootLineId:origin?.rootLineId??line.id,originalSettlementId:row.id,originalLineId:line.id,
  originalRevision:input.revision,originalStatementHash,originalProofHash:proof.proofHash,
  originalPreviewDigest:previous.digest,originalAmountFen:line.payableAmount,originalDocumentNumber:proof.documentNumber,
  reason:input.reason,occurredOn:input.occurredOn,documentNumber:input.documentNumber,...amounts};
}

export async function validateAdjustment(tx:any,row:any,line:any,preview:Preview){
 const saved=line.sourceSnapshot.adjustment;
 ensure(line.originalSettlementLineId&&saved?.originalLineId===line.originalSettlementLineId&&
  line.sourceId===adjustmentClaim(saved.originalLineId)&&saved.originalSettlementId!==row.id&&line.category==='ADJUSTMENT',
  409,'C04_ADJUSTMENT_SOURCE','更正行的上次来源已变化');
 const parentRow=await tx.partnerSettlement.findUnique({where:{id:saved.originalSettlementId}});
 ensure(parentRow?.ownerId===row.ownerId&&parentRow.revision>=saved.originalRevision,409,'C04_ADJUSTMENT_SOURCE','更正单与上次确认的主体或版本不一致');
 const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:parentRow.id}});
 const parent=await originalForAdjustment(tx,parentRow,lines,saved.originalLineId);
 const rebuilt=adjustmentSnapshot(parent,preview,line.sourceSnapshot.evidence,{...saved,revision:saved.originalRevision});
 ensure(canonicalHash(rebuilt)===canonicalHash(saved)&&line.payableAmount===rebuilt.deltaFen&&
  canonicalHash(line.sourceSnapshot.parties)===canonicalHash(parent.line.sourceSnapshot.parties),
  409,'C04_DIGEST','更正需保留原单、原金额及签约主体，差额由系统重新计算');
}
