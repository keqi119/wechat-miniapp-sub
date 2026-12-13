import type {Prisma} from '@prisma/client';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {requirePartnerCapability} from './capabilities';
import {monthlyAccount,monthPeriod} from './statement-origin';
import {statementHash,withStatement} from './monthly-statement-evidence';
import {requireFinance,type RevenueActor} from './revenue-types';
import {extraAdjustmentInput,extraAdjustmentQuery,extraAdjustmentKey} from './rent-adjustment-policy';
import {measureAdjustment} from './rent-adjustment-source';

type Tx=Prisma.TransactionClient;

export async function previewRentAdjustment(tx:Tx,actor:RevenueActor,id:string,raw:unknown){
 await requireFinance(tx,actor,false);
 const {lineId}=extraAdjustmentQuery.parse(raw);
 const row=await tx.partnerSettlement.findUnique({where:{id}});
 ensure(row,404,'NOT_FOUND','结算单不存在');
 const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:id}});
 const {fields,period,sourceHash,adjustment:a}=await measureAdjustment(tx,row,lines,lineId);
 const existing=await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:fields.sourceId},select:{settlementId:true,ownerId:true}});
 ensure(!existing||existing.ownerId===row.ownerId,409,'C04_ADJUSTMENT_SOURCE','上次来源不一致');
 return {state:existing?'CLAIMED':a.basisDeltaFen?'READY':'UNCHANGED',successorId:existing?.settlementId??null,
  revision:row.revision,statementHash:a.originalStatementHash,sourceHash,period,originalLineId:lineId,
  previousFen:a.previousFen,updatedFen:a.updatedFen,deltaFen:a.deltaFen,previousBasisFen:a.previousBasisFen,
  updatedBasisFen:a.updatedBasisFen,basisDeltaFen:a.basisDeltaFen,platformDeltaFen:a.platformDeltaFen,
  serviceRefundFen:a.serviceRefundFen,transportRefundFen:a.transportRefundFen,
  documentNumber:a.documentNumber,occurredOn:a.occurredOn};
}

export async function createRentAdjustment(tx:Tx,actor:RevenueActor,id:string,raw:unknown){
 await requireFinance(tx,actor,false);
 await requirePartnerCapability(tx,actor,'partner.accounts.read');
 const input=extraAdjustmentInput.parse(raw);
 return withStatement(tx,actor,id,'additional-adjustment',input,async(row,lines)=>{
  const {ownerId}=row,{originalLineId,accountVersionId}=input;
  ensure(input.statementHash===statementHash(row,lines),409,'C04_DIGEST','原对账单已变化，请重新核对');
  ensure(!await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:extraAdjustmentKey(originalLineId)}}),
   409,'C04_DUPLICATE','该行已有后续调整，请从最新已复核单据核对');
  const {fields,period,sourceHash,adjustment}=await measureAdjustment(tx,row,lines,originalLineId);
  ensure(sourceHash===input.sourceHash,409,'C04_PREVIEW_CHANGED','指定结算已变化，请重新核对');
  ensure(adjustment.basisDeltaFen<0,409,'C04_ADJUSTMENT_UNCHANGED','指定租金未发生核减，无需制单');
  const account=await monthlyAccount(tx,ownerId,accountVersionId);
  const saved=await tx.partnerSettlement.create({data:{ownerId,...monthPeriod(period),accountVersionId,...account,
   payableAmount:fields.payableAmount,createdBy:actor.id,explanation:fields.explanation}});
  const line=await tx.partnerSettlementLine.create({data:{...fields,settlementId:saved.id}});
  const digest=statementHash(saved,[line]);
  await audit(tx,actor.id,'PARTNER_C04_ADDITIONAL_ADJUSTMENT','partner-settlements',saved.id,
   {originalLineId,ownerId,period,statementHash:digest,sourceHash,payableAmount:saved.payableAmount});
  return {id:saved.id,revision:saved.revision,status:saved.status,payableAmount:saved.payableAmount,statementHash:digest};
 });
}
