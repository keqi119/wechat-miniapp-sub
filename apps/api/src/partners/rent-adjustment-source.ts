import type {PartnerSettlement as Row,PartnerSettlementLine as Line,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {additionalClaimType} from './rent-additional-claim';
import {materializeAdditional} from './rent-additional-statement';
import {designationDelta,extraAdjustmentKey,extraAdjustmentType} from './rent-adjustment-policy';
import {statementHash,validateConfirmation} from './monthly-statement-evidence';
import {monthPeriod} from './statement-origin';
import {fresh} from './rent-statement-source';
import {recoveryDetail} from './statement-recovery-ledger';

type Tx=Prisma.TransactionClient;
type Snapshot=Awaited<ReturnType<typeof materializeAdditional>>['line']['sourceSnapshot'];
type Previous={rootLineId:string;rootSettlementId:string;originalLineId:string;originalSettlementId:string;
 originalRevision:number;sequence:number;deltaFen:number;basisDeltaFen:number};
function stored(line:Line){
 const snapshot=line.sourceSnapshot as unknown as Snapshot&{adjustment?:Previous};
 const p=snapshot?.preview;
 ensure(p?.kind==='DESIGNATION'&&'lines' in p.decision&&p.handover?.assignmentId&&p.agreement?.ownerId===line.ownerId&&
  p.orderId===line.orderId&&line.sourceId&&line.rentClaimKey===line.sourceId,
  409,'C04_ADJUSTMENT_SOURCE','请从已复核的付费指定租金明细核对调整');
 return snapshot;
}
function ref(p:Snapshot['preview']){
 const {vehicleId,agreementVersionId}=p.agreement;
 return {kind:'DESIGNATION' as const,vehicleId,agreementVersionId,assignmentId:p.handover.assignmentId};
}
function isVerified(row:Row){
 return row.reviewedBy&&row.reviewedAt&&['APPROVED','PAYMENT_RECORDED','PAID','SETTLED','OFFSET_REQUIRED','RECOVERED'].includes(row.status);
}

export async function measureAdjustment(tx:Tx,row:Row,lines:Line[],lineId:string,revision=row.revision,approvalId?:string){
 const line=lines.find(l=>l.id===lineId);
 ensure(line&&line.ownerId===row.ownerId&&line.settlementId===row.id&&isVerified(row)&&row.revision>=revision,
  409,'C04_ADJUSTMENT_SOURCE','须核对同一合作商已复核的原明细');
 const {preview:previous,parties,adjustment:prior}=stored(line);
 const rootLineId=prior?.rootLineId??line.id,rootSettlementId=prior?.rootSettlementId??row.id;
 fresh(prior?line.sourceType===extraAdjustmentType&&line.category==='ADJUSTMENT'&&lines.length===1&&
  prior.originalLineId===line.originalSettlementLineId&&prior.deltaFen===line.payableAmount&&prior.basisDeltaFen===line.sourceShareAmount:
  line.sourceType===additionalClaimType&&line.category==='REVENUE'&&!line.originalSettlementLineId&&
  previous.additional.partnerFen===line.payableAmount&&previous.additional.basisFen===line.sourceShareAmount);
 ensure(!await tx.partnerSettlementFeedback.count({where:{settlementId:{in:[row.id,rootSettlementId]},status:'OPEN'}}),
  409,'SETTLEMENT_DISPUTED','原单存在未处理异议，请先核对');
 await validateConfirmation(tx,row,lines);
 const proof=await tx.partnerStatementConfirmation.findUniqueOrThrow({where:{settlementId:row.id}});
 const originalStatementHash=statementHash(row,lines);
 const item=ref(previous);
 // Replay the previous authorization from the verified B07 event chain,
 // then price the newly approved cumulative allocation on the same source.
 const old=await materializeAdditional(tx,row.ownerId,item,rootLineId,previous.decision.id);
 fresh(canonicalHash(old.line.sourceSnapshot)===canonicalHash({preview:previous,parties,evidence:[]}));
 const next=await materializeAdditional(tx,row.ownerId,item,rootLineId,approvalId);
 const snapshot=next.line.sourceSnapshot,current=snapshot.preview;
 fresh('lines' in previous.decision&&'lines' in current.decision&&
  canonicalHash([previous.agreement,previous.handover,previous.payments,previous.postedMonth,parties])===
  canonicalHash([current.agreement,current.handover,current.payments,current.postedMonth,snapshot.parties])&&
  current.decision.checkoutId===previous.decision.checkoutId&&current.decision.sourceId===previous.decision.sourceId&&
  current.decision.offerId===previous.decision.offerId&&Date.parse(current.decision.decidedAt)>=Date.parse(previous.decision.decidedAt)&&
  previous.decision.obligations.every(o=>'obligations' in current.decision&&current.decision.obligations.some(t=>canonicalHash(t)===canonicalHash(o))));
 const amounts=designationDelta(previous.additional,current.additional,previous.decision.lines,current.decision.lines);
 const occurredOn=new Date(Date.parse(current.decision.decidedAt)+28800000).toISOString().slice(0,10);
 const adjustment={kind:'C03_DESIGNATION_V1',sequence:(prior?.sequence??0)+1,rootLineId,rootSettlementId,
  originalLineId:line.id,originalSettlementId:row.id,originalRevision:revision,originalStatementHash,
  originalProofHash:proof.proofHash,originalDocumentNumber:proof.documentNumber,originalAmountFen:line.payableAmount,
  originalPreviewDigest:previous.additional.sourceHash,previousDecisionId:previous.decision.id,
  reason:'指定换用结算核减租金',documentNumber:current.decision.id,occurredOn,...amounts};
 const sourceId=extraAdjustmentKey(line.id),period=occurredOn.slice(0,7);
 const fields={ownerId:row.ownerId,orderId:previous.orderId,sourceType:extraAdjustmentType,category:'ADJUSTMENT',
  originalSettlementLineId:line.id,sourceId,rentClaimKey:sourceId,sourceShareAmount:amounts.basisDeltaFen,payableAmount:amounts.deltaFen,
  evidenceFileIds:[] as string[],sourceSnapshot:{...snapshot,adjustment},
  explanation:period+' · '+previous.agreement.plateNumber+' · 指定租金调整 第 '+adjustment.sequence+' 次'};
 return {fields,period,sourceHash:canonicalHash(fields),adjustment};
}

export async function validateExtraAdjustment(tx:Tx,row:Row,lines:Line[]){
 const [line]=lines,a=stored(line),saved=a.adjustment;
 fresh(lines.length===1&&saved&&line.originalSettlementLineId===saved.originalLineId&&saved.originalSettlementId!==row.id&&
  line.settlementId===row.id&&line.ownerId===row.ownerId&&!line.ruleVersionId&&!line.ruleSnapshot);
 const source=await tx.partnerSettlement.findUnique({where:{id:saved.originalSettlementId}});
 fresh(source?.ownerId===row.ownerId);
 const items=await tx.partnerSettlementLine.findMany({where:{settlementId:source.id}});
 const {fields,period}=await measureAdjustment(tx,source,items,saved.originalLineId,saved.originalRevision,
  isVerified(row)?a.preview.decision.id:undefined);
 const {periodStart,periodEnd}=monthPeriod(period);
 const {id,settlementId,createdAt,ruleVersionId,ruleSnapshot,...actual}=line;
 fresh(+row.periodStart===+periodStart&&+row.periodEnd===+periodEnd&&fields.sourceShareAmount<0&&
  row.payableAmount===fields.payableAmount&&canonicalHash(actual)===canonicalHash(fields));
}

// Collection of an existing payment receipt must remain possible. A new
// instruction, however, must wait until all later reductions are accounted for.
export async function checkNewRentTransfer(tx:Tx,row:Row,lines:Line[],allocations:{lineId:string}[]){
 for(const line of lines){
  if(line.sourceType!==additionalClaimType||!allocations.some(a=>a.lineId===line.id))continue;
  const p=(line.sourceSnapshot as unknown as Snapshot).preview;
  if(p.kind!=='DESIGNATION')continue;
  const current=await materializeAdditional(tx,row.ownerId,ref(p),line.id);
  const latest=current.line.sourceSnapshot.preview.additional;
  let last=line;
  const seen=new Set<string>();
  while(true){
   fresh(!seen.has(last.id));seen.add(last.id);
   const next=await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:extraAdjustmentKey(last.id)}});
   if(!next)break;
   const header=await tx.partnerSettlement.findUniqueOrThrow({where:{id:next.settlementId}});
   ensure(header.ownerId===row.ownerId&&next.originalSettlementLineId===last.id&&next.sourceType===extraAdjustmentType&&
    (header.status==='RECOVERED'||header.status==='APPROVED'&&header.payableAmount===0),
    409,'C04_ADJUSTMENT_PENDING','请先完成指定租金调整的确认和返还或抵销核对');
   await validateConfirmation(tx,header,[next]);
   await recoveryDetail(tx,header,false);
   last=next;
  }
  const a=stored(last).preview.additional;
  ensure(latest.basisFen===a.basisFen&&latest.partnerFen===a.partnerFen,409,'C04_ADJUSTMENT_PENDING',
   '指定租金已变化，请先核对原单后续调整');
 }
}
