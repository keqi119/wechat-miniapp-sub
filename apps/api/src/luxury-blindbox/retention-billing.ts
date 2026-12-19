import {checkRecoveredBill,type BillCollision} from './billing-conflict';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {currentSwapReceipt} from '../vehicle-changes/swap-receipt';
import {shanghaiDay} from '../usage/rules';
import {requireSignedDraw} from './r4-contract';
import {settleRotationUse} from './rotation-pricing';
import {signedRetentionProof} from './retention-signing';
import {retentionBillType} from './retention';

/** B04 rent and B08 responsibility use the same verified physical receipt and signed intervals. */
export async function returnedCustodyFacts(tx:any,orderId:string,custodyId:string,now:Date,requireRetention=true){
 const signed=await requireSignedDraw(tx,orderId);
 const c=await tx.luxuryBlindBoxCustody.findFirst({where:{id:custodyId,orderId,contractId:signed.contractId,customerId:signed.customerId}});
 ensure(c?.returnedAt&&c.returnedAt<=now&&c.returnHandoverId&&c.receiptEventId,409,'BLIND_BOX_RETENTION_RETURN','须先登记本车真实归还、实际时间及接收凭据');
 const h=await tx.handover.findFirst({where:{id:c.returnHandoverId,orderId,customerId:signed.customerId,status:'COMPLETED',vehicleId:c.vehicleId,assignmentId:c.assignmentId}});
 ensure(h&&['RETURN','SWAP_RETURN'].includes(h.type),409,'BLIND_BOX_RETENTION_RETURN');
 const receipt=h.type==='SWAP_RETURN'&&h.changeId?await currentSwapReceipt(tx,h.changeId,true):await tx.vehicleReceiptEvent.findFirst({where:{id:c.receiptEventId,isCurrent:true}});
 ensure(receipt?.id===c.receiptEventId&&receipt.orderId===orderId&&receipt.vehicleId===c.vehicleId&&receipt.assignmentId===c.assignmentId&&receipt.handoverId===h.id&&
  receipt.factHash&&receipt.evidenceFileIds?.length&&+receipt.receivedAt===+c.returnedAt,409,'BLIND_BOX_RETENTION_RETURN','原车归还更正或凭据已变化，请重新核对');
 if(h.type==='RETURN')await verifyReceiptFact(tx,receipt);
 const rows=await tx.luxuryBlindBoxRetention.findMany({where:{orderId,custodyId,status:{in:['EFFECTIVE','REVIEW','AWAITING_SIGNATURE']}},orderBy:{startsAt:'asc'}});
 ensure((!requireRetention||rows.length)&&rows.every((r:any)=>r.status==='EFFECTIVE'),409,'BLIND_BOX_RETENTION_REVIEW','请核对本车全部待签、已签及待复核的留用约定');
 const terms=[];
 for(const r of rows){
  ensure(r.customerConfirmedAt&&r.archiveVersionId&&r.signedAt&&r.customerId===c.customerId&&r.vehicleId===c.vehicleId,409,'BLIND_BOX_RETENTION_ARCHIVE');
  const proof=await signedRetentionProof(tx,r,r.archiveVersionId);
  ensure(+r.signedAt===Math.max(...proof.parties.map(p=>Date.parse(p.providerSignedAt)))&&r.customerConfirmedAt<=r.signedAt&&r.signedAt<=r.startsAt,
   409,'BLIND_BOX_RETENTION_ARCHIVE','本次留用各方事前确认时点不符');
  terms.push({vehicleId:c.vehicleId,startAt:+r.startsAt,endAt:+r.endsAt,confirmedAt:+r.signedAt,confirmationId:proof.archiveVersionId,availabilityEvidenceId:r.sourceHash});
 }
 return {signed,c,receipt,terms};
}
async function actualRetention(tx:any,orderId:string,custodyId:string,now:Date){
 const {c,receipt,terms}=await returnedCustodyFacts(tx,orderId,custodyId,now);
 const priced=settleRotationUse({vehicleId:c.vehicleId,handoverId:c.deliveryHandoverId,returnId:c.returnHandoverId,deliveredAt:+c.deliveredAt,serviceEndAt:+c.segmentEndAt,actualReturnAt:+c.returnedAt,retentions:terms,liabilityWindows:[]});
 const source={kind:retentionBillType,orderId,customerId:c.customerId,custodyId,vehicleId:c.vehicleId,vin:c.vin,deliveryId:c.deliveryHandoverId,
  returnId:c.returnHandoverId,receiptId:c.receiptEventId,receiptHash:receipt.factHash,returnedAt:c.returnedAt.toISOString(),terms,actualMinutes:priced.retention.actualMinutes,amount:priced.retention.amountFen};
 return {source,sourceHash:canonicalHash(source)};
}
export async function settleRetention(tx:any,orderId:string,id:string,actorId:string,now:Date,race?:BillCollision){
 await lockOrder(tx,orderId);
 const row=await tx.luxuryBlindBoxRetention.findFirst({where:{id,orderId,status:'EFFECTIVE'}});
 ensure(row,409,'BLIND_BOX_RETENTION_ARCHIVE','请核对已生效的留用确认单');
 const {source,sourceHash}=await actualRetention(tx,orderId,row.custodyId,now);
 const prior=await tx.luxuryBlindBoxRetentionSettlement.findUnique({where:{custodyId:row.custodyId}});
 if(prior){
  ensure(prior.sourceHash===sourceHash&&canonicalHash(prior.source)===sourceHash&&prior.orderId===orderId&&
   prior.customerId===source.customerId&&Boolean(prior.billId)===(source.amount>0),
   409,'BLIND_BOX_RETENTION_BILL_REVIEW','实际归还或留用依据已更正，原账单需先复核');
  if(race&&prior.billId)await checkRecoveredBill(tx,race,{id:prior.billId,orderId,customerId:source.customerId,
   amount:source.amount,type:retentionBillType,idempotencyKey:'b04:'+row.custodyId});
  return prior;
 }
 if(race)throw race;
 let billId=null;
 if(source.amount>0){
  const count=await tx.bill.aggregate({where:{orderId,type:retentionBillType},_max:{sequence:true}});
  const bill=await tx.bill.create({data:{orderId,customerId:source.customerId,type:retentionBillType,sequence:(count._max.sequence??0)+1,amount:source.amount,
   description:'原车留用费 · '+source.vin+' · '+source.actualMinutes+' 分钟',reviewedBy:actorId,reviewedAt:now,createdBy:actorId,
   dueDate:new Date(shanghaiDay(now)),idempotencyKey:'b04:'+row.custodyId,status:'PENDING'}});
  billId=bill.id;
 }
 const settled=await tx.luxuryBlindBoxRetentionSettlement.create({data:{custodyId:row.custodyId,orderId,customerId:source.customerId,billId,source,sourceHash,createdBy:actorId}});
 await audit(tx,actorId,'BLIND_BOX_RETENTION_SETTLED','orders',orderId,{custodyId:row.custodyId,billId,amountFen:source.amount,sourceHash});
 return settled;
}
export async function guardRetentionBill(tx:any,bill:any,order:any,now:Date){
 const row=await tx.luxuryBlindBoxRetentionSettlement.findUnique({where:{billId:bill.id}});
 ensure(order.businessKind==='LUXURY_BLIND_BOX'&&bill.type===retentionBillType&&bill.orderId===order.id&&bill.customerId===order.customerId&&
  row?.orderId===order.id&&row.customerId===order.customerId&&row.sourceHash===canonicalHash(row.source)&&row.createdAt<=now,409,'BLIND_BOX_RETENTION_BILL_REVIEW');
 const {source,sourceHash}=await actualRetention(tx,order.id,row.custodyId,now);
 ensure(sourceHash===row.sourceHash&&source.amount===bill.amount&&source.amount>0,409,'BLIND_BOX_RETENTION_BILL_REVIEW','实际还车或签署凭据已变更，须复核后结算');
 return source;
}
