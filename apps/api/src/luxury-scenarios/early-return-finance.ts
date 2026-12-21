import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {audit} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {evidence04,verifyEvidence04} from '../orders/cancellation04-source';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {applySegmentBillReduction} from '../luxury-subscription/finance-cancellation';
import {readScenarioEarlyReturnSource} from './early-return-source';
import {earlyReturnScenarioPrice} from './early-return';
import {settlementDeadline} from './deadlines';
import {readEvidenceBytes} from '../operations/online-handover';
const command=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:z.string().min(8).max(128)}).strict();
const proposal=command.extend({performedTransportFen:z.number().int().nonnegative().max(2147483647),evidenceFileIds:z.array(z.string().min(1)).min(1).max(20).refine(a=>new Set(a).size===a.length)}).strict();
async function physical(tx:any,orderId:string,bookingId:string,actor:any){
 const b=await tx.luxuryScenarioBooking.findUnique({where:{id:bookingId}});ensure(b?.orderId===orderId&&(actor.role!=='CUSTOMER'||b.customerId===actor.id),404,'NOT_FOUND');
 return readScenarioEarlyReturnSource(tx,bookingId);
}
function dto(row:any,actor:any){
 if(!row)return null;
 ensure(row.sourceHash===canonicalHash(row.source),409,'SCENE_EARLY_RETURN_SOURCE');
 return {id:row.id,orderId:row.orderId,bookingId:row.bookingId,revision:row.revision,sourceHash:row.sourceHash,status:row.status,amounts:row.source.amounts,deadline:settlementDeadline(row.customerConfirmedAt,7),canConfirm:actor.role==='CUSTOMER'&&!row.customerConfirmedAt&&['PROPOSED','REVIEWED'].includes(row.status),canReview:['ADMIN','FINANCE'].includes(actor.role)&&row.status==='PROPOSED'&&row.createdBy!==actor.id,canExecute:['ADMIN','FINANCE'].includes(actor.role)&&row.status==='REVIEWED'&&!!row.customerConfirmedAt};
}
export async function readEarlyReturnFinance(tx:any,orderId:string,bookingId:string,actor:any){
 const src=await physical(tx,orderId,bookingId,actor),row=await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId}}),p=src.source;
 const evidence=row?(await tx.storedFile.findMany({where:{id:{in:row.source.evidence.map((e:any)=>e.id)}},select:{id:true,name:true,mimeType:true}})).map((f:any)=>({...f,url:`/${actor.role==='CUSTOMER'?'customer':'admin'}/luxury/subscriptions/${orderId}/scenes/${bookingId}/early-return-finance/evidence/${f.id}`})):[];
 return {orderId,bookingId,revision:src.booking.revision,sourceHash:src.sourceHash,confirmed:{confirmedDays:p.confirmedDays,dailyUpgradeFen:p.dailyUpgradeFen,confirmedTransportFen:p.confirmedTransportFen,confirmedTotalFen:p.confirmedTotalFen,actualStartAt:p.actualStartAt,actualReturnAt:p.actualReturnAt},settlement:row?{...dto(row,actor),evidence}:null,canPropose:!row&&['ADMIN','FINANCE'].includes(actor.role)};
}
export async function earlyReturnEvidenceFile(tx:any,orderId:string,bookingId:string,fileId:string,actor:any){
 await physical(tx,orderId,bookingId,actor);const row=await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId}});ensure(row&&row.orderId===orderId&&row.sourceHash===canonicalHash(row.source),404,'NOT_FOUND');
 const proof=row.source.evidence.find((e:any)=>e.id===fileId);ensure(proof,404,'NOT_FOUND');await verifyEvidence04(tx,[proof]);const file=await tx.storedFile.findUniqueOrThrow({where:{id:fileId}});await readEvidenceBytes(file);return file;
}
// All four settlement events use the service clock. Independent review and
// customer confirmation can arrive in either order but must precede execution.
function settlementTime(row:{createdAt:Date;customerConfirmedAt:Date|null;reviewedAt:Date|null},execute=false){
 const now=new Date();
 const within=(v:Date|null)=>v instanceof Date&&v>=row.createdAt&&v<=now;
 ensure(within(row.createdAt)&&(!execute||within(row.customerConfirmedAt)&&within(row.reviewedAt)),
  409,'SCENE_EARLY_RETURN_TIME','提前还车核减时间顺序异常，请核对创建、客户确认、复核及执行时间。');
 return now;
}

export async function proposeEarlyReturnFinance(tx:any,orderId:string,bookingId:string,actor:any,raw:unknown){
 const i=proposal.parse(raw);ensure(['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'scene-early-return:'+bookingId,'PROPOSE',i,async()=>{
  const src=await physical(tx,orderId,bookingId,actor);ensure(src.sourceHash===i.sourceHash&&src.booking.revision===i.revision,409,'REVISION_CONFLICT');
  ensure(!await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId}}),409,'SCENE_EARLY_RETURN_ALREADY_PROPOSED');
  const bill=await tx.bill.findUnique({where:{scenarioQuoteId:src.source.outboundQuoteId},include:billBalanceInclude});
  ensure(bill?.type==='LUXURY_SCENE'&&bill.orderId===orderId&&bill.customerId===src.order.customerId&&bill.scenarioId===bookingId&&bill.amount===src.source.confirmedTotalFen,409,'SCENE_CHARGE_SOURCE_CHANGED');
  const balance=balanceFromBill(bill);ensure(!balance.serviceReductionAmount&&!balance.creditAmount&&!balance.depositAppliedAmount,409,'SCENE_FEE_ALREADY_COMMITTED');
  const price=earlyReturnScenarioPrice({...src.source,performedTransportFen:i.performedTransportFen});
  const evidence=await evidence04(tx,i.evidenceFileIds,actor.id,src.order.customerId);
  for(const e of evidence)await readEvidenceBytes(await tx.storedFile.findUniqueOrThrow({where:{id:e.id}}));
  const source={physical:src.source,physicalHash:src.sourceHash,billId:bill.id,billAmount:bill.amount,performedTransportFen:i.performedTransportFen,evidence,amounts:{...price,reductionAmount:bill.amount-price.totalFen}};
  ensure(source.amounts.reductionAmount>=0,409,'SCENE_EARLY_RETURN_AMOUNT');
  await tx.luxurySceneEarlyReturnSettlement.create({data:{bookingId,orderId,customerId:src.order.customerId,billId:bill.id,source,sourceHash:canonicalHash(source),createdBy:actor.id,createdAt:new Date()}});
  return readEarlyReturnFinance(tx,orderId,bookingId,actor);
 });
}
export async function commandEarlyReturnFinance(tx:any,orderId:string,bookingId:string,actor:any,action:'REVIEW'|'CONFIRM'|'EXECUTE',raw:unknown){
 const i=command.parse(raw);ensure(action==='CONFIRM'?actor.role==='CUSTOMER':['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'scene-early-return:'+bookingId,action,i,async()=>{
  const src=await physical(tx,orderId,bookingId,actor),row=await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId}});
  ensure(row&&row.orderId===orderId&&row.customerId===src.order.customerId&&row.sourceHash===canonicalHash(row.source)&&row.sourceHash===i.sourceHash&&row.revision===i.revision&&row.source.physicalHash===src.sourceHash,409,'SCENE_EARLY_RETURN_SOURCE');
  await verifyEvidence04(tx,row.source.evidence);
  for(const e of row.source.evidence)await readEvidenceBytes(await tx.storedFile.findUniqueOrThrow({where:{id:e.id}}));
  const expected=earlyReturnScenarioPrice({...src.source,performedTransportFen:row.source.performedTransportFen});
  ensure(canonicalHash({...expected,reductionAmount:row.source.billAmount-expected.totalFen})===canonicalHash(row.source.amounts),409,'SCENE_EARLY_RETURN_SOURCE');
  if(action==='REVIEW'){
   ensure(row.status==='PROPOSED',409,'REVISION_CONFLICT');await assertIndependentStaffReview(tx,actor.id,[row.createdBy,...row.source.evidence.map((e:any)=>e.adminId).filter(Boolean)],'INDEPENDENT_FINANCE_REQUIRED');
   await tx.luxurySceneEarlyReturnSettlement.update({where:{id:row.id},data:{status:'REVIEWED',reviewedBy:actor.id,reviewedAt:settlementTime(row),revision:{increment:1}}});
  }else if(action==='CONFIRM'){
   ensure(row.customerId===actor.id&&!row.customerConfirmedAt&&['PROPOSED','REVIEWED'].includes(row.status),409,'REVISION_CONFLICT');await requireElectronicCustomerIdentity(tx,actor.id);
   await tx.luxurySceneEarlyReturnSettlement.update({where:{id:row.id},data:{customerConfirmedAt:settlementTime(row),revision:{increment:1}}});
  }else{
   ensure(row.status==='REVIEWED'&&row.reviewedBy&&row.customerConfirmedAt,409,'SCENE_EARLY_RETURN_CONFIRMATION_REQUIRED');await assertIndependentStaffReview(tx,row.reviewedBy,[row.createdBy,...row.source.evidence.map((e:any)=>e.adminId).filter(Boolean)],'INDEPENDENT_FINANCE_REQUIRED');
   const bill=await tx.bill.findUniqueOrThrow({where:{id:row.billId},include:billBalanceInclude});ensure(bill.amount===row.source.billAmount&&bill.scenarioId===bookingId,409,'SCENE_CHARGE_SOURCE_CHANGED');
   await tx.luxurySceneEarlyReturnSettlement.update({where:{id:row.id},data:{status:'EXECUTED',executedAt:settlementTime(row,true),revision:{increment:1}}});
   if(row.source.amounts.reductionAmount)await applySegmentBillReduction(tx,src.order,src.segment,bill,row.source.amounts.reductionAmount,actor.id,'SCENE_EARLY_RETURN',row.customerConfirmedAt,{settlementId:row.id,settlementHash:row.sourceHash,physicalHash:src.sourceHash});
   await audit(tx,actor.id,'SCENE_EARLY_RETURN_SETTLED','luxury-scenarios',bookingId,{settlementId:row.id,sourceHash:row.sourceHash,amounts:row.source.amounts});
   await (await import('./finance-exit')).recheckSegmentResponsibilities(tx,orderId,actor.id);
  }
  return readEarlyReturnFinance(tx,orderId,bookingId,actor);
 });
}
