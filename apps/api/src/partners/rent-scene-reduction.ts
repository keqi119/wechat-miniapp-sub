import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {readScenarioEarlyReturnSource} from '../luxury-scenarios/early-return-source';
import {readEvidenceBytes} from '../operations/online-handover';
import {verifyEvidence04} from '../orders/cancellation04-source';
import type {RentDrive} from './rent-performance-policy';
import {sceneCheck,type SceneCharge} from './rent-scene-policy';

export async function sceneReduction(tx:Prisma.TransactionClient,d:RentDrive,bookingId:string,charge:SceneCharge,due:number,now:Date){
 const row=await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId}});
 if(!row&&d.endAt>=due)return {decision:null};
 if(!row||row.status!=='EXECUTED')return null;
 sceneCheck(d.endAt<due&&row.billId===charge.billId&&row.orderId===d.orderId&&row.customerId===d.customerId&&
  row.reviewedBy&&row.reviewedBy!==row.createdBy&&row.reviewedAt&&row.executedAt&&row.customerConfirmedAt&&
  row.reviewedAt>=row.createdAt&&row.customerConfirmedAt>=row.createdAt&&row.executedAt>=row.reviewedAt&&
  row.executedAt>=row.customerConfirmedAt&&row.executedAt<=now);
 const physical=await readScenarioEarlyReturnSource(tx,bookingId);
 const source=row.source as any;
 sceneCheck(source&&row.sourceHash===canonicalHash(source)&&source.physicalHash===physical.sourceHash&&
  source.physical&&canonicalHash(source.physical)===physical.sourceHash&&source.physical.assignmentId===d.id&&
  source.physical.receiptId===d.receiptId&&source.physical.receiptHash===d.receiptHash&&source.physical.actualReturnAt===d.endAt&&
  source.physical.actualStartAt===d.startAt&&source.physical.outboundQuoteId===charge.quoteId&&
  source.physical.outboundQuoteHash===charge.quoteHash&&source.billId===charge.billId&&source.billAmount===charge.grossFen&&
  source.amounts&&source.performedTransportFen===source.amounts.transportFen&&Array.isArray(source.evidence)&&source.evidence.length);
 await verifyEvidence04(tx,source.evidence);
 for(const proof of source.evidence){
  sceneCheck((proof.adminId===row.createdBy&&!proof.customerId)||(!proof.adminId&&proof.customerId===d.customerId));
  await readEvidenceBytes(await tx.storedFile.findUniqueOrThrow({where:{id:proof.id}}));
 }
 return {amounts:source.amounts,decision:{settlementId:row.id,settlementHash:row.sourceHash,physicalHash:physical.sourceHash,
  segmentSnapshotHash:physical.source.segmentHash,confirmedAt:row.customerConfirmedAt}};
}
