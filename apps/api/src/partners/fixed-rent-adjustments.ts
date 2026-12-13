import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {type RevenueActor,businessDayStart} from './revenue-types';
import {monthlyAccount,monthlyParties} from './monthly-statements';
import {fixedRentPreview} from './fixed-rent-preview';
import {checkedEvidence,statementHash,withStatement} from './monthly-statement-evidence';
import {adjustmentClaim,adjustmentInput} from './fixed-rent-adjustment-policy';
import {adjustmentSnapshot,originalForAdjustment} from './fixed-rent-adjustment-source';

// Append a new C04. The original row, agreed facts, proof and cash ledger are
// never rewritten, even after the new entry is signed off.
export async function adjustRent(tx:any,actor:RevenueActor,id:string,raw:unknown){
 const input=adjustmentInput.parse(raw);
 return withStatement(tx,actor,id,'adjust',input,async(row,lines)=>{
  const {ownerId,periodStart,periodEnd}=row;
  const {accountVersionId,evidenceFileIds,originalLineId,input:facts}=input;
  const original=await originalForAdjustment(tx,row,lines,originalLineId);
  ensure(input.statementHash===original.originalStatementHash,409,'C04_DIGEST','请刷新并核对之前的对账单');
  const sourceId=adjustmentClaim(originalLineId);
  ensure(!await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:sourceId}}),
   409,'C04_ADJUSTMENT_EXISTS','本项已有后续更正，请打开最新一张核对');
  const before=original.previous;
  ensure(facts.agreementVersionId===before.agreement.agreementVersionId&&facts.vehicleId===before.agreement.vehicleId&&
   facts.month===before.facts.month,409,'C04_ADJUSTMENT_SCOPE','不能用其他约定、车辆或月份更正原账单');
  ensure(+businessDayStart(input.occurredOn)<=Date.now(),409,'C04_ADJUSTMENT_TIME','新事实发生日期不得晚于今天');
  const preview=await fixedRentPreview(tx,ownerId,facts);
  ensure(preview.digest===input.previewDigest&&preview.calculation.completeMonth,
   409,'C04_PREVIEW_CHANGED','新事实或约定已变化，请重新试算');
  const parties=await monthlyParties(tx,preview);
  ensure(canonicalHash(parties)===canonicalHash(original.line.sourceSnapshot.parties),409,'C04_PARTIES','签约主体与原单不符');
  const evidence=await checkedEvidence(tx,ownerId,evidenceFileIds);
  const adjustment=adjustmentSnapshot(original,preview,evidence,input);
  const account=await monthlyAccount(tx,ownerId,accountVersionId);
  const payableAmount=adjustment.deltaFen;
  const direction=payableAmount>0?'调增':payableAmount<0?'调减':'金额不变';
  const explanation=facts.month+' 固定保底更正 · 第 '+adjustment.sequence+' 次 · '+direction;
  const saved=await tx.partnerSettlement.create({data:{ownerId,accountVersionId,...account,createdBy:actor.id,
   periodStart,periodEnd,payableAmount,explanation}});
  const line=await tx.partnerSettlementLine.create({data:{settlementId:saved.id,ownerId,category:'ADJUSTMENT',sourceType:'C02_FIXED',
   sourceId,rentClaimKey:sourceId,originalSettlementLineId:originalLineId,sourceShareAmount:0,payableAmount,
   sourceSnapshot:{preview,evidence,parties,adjustment},evidenceFileIds,
   explanation:preview.agreement.plateNumber+' · '+preview.agreement.number+' · '+direction+' · 上次单据 '+id}});
  const digest=statementHash(saved,[line]);
  await audit(tx,actor.id,'PARTNER_C04_ADJUSTMENT_DRAFT','partner-settlements',saved.id,
   {ownerId,originalSettlementId:id,originalLineId,statementHash:digest,payableAmount});
  return {id:saved.id,revision:saved.revision,status:saved.status,payableAmount,statementHash:digest};
 });
}
