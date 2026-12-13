import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {performanceSummary,type PerformanceFacts} from './designation-performance';
import {intact,type Settlement} from './designation-settlement-source';
import {verifyExchangeHead} from './designation-transfer-facts';
import {transferSource} from './designation-transfer-source';

// Re-check B04, its original checkout and the B08 custody chain. Recovery and refund revisions
// may advance independently of these two immutable handovers.
export async function performanceFor(tx:Prisma.TransactionClient,v:Settlement,now:Date){
 if(v.unapplied||!v.checkout.transfers.some(t=>t.leg==='DESIGNATED_RETURN')){
  intact(!v.history.some(e=>e.fact.performance));
  return null;
 }
 const s=await transferSource(tx,v.d.orderId,v.d.id,now);
 const [,drive,back]=s.active;
 const head=await verifyExchangeHead(tx,s.custody,s);
 intact(s.v.binding===v.binding&&s.v.checkout.id===v.checkout.id&&s.v.p.id===v.p.id&&s.v.revision===v.revision&&
  drive?.handover.assignmentId&&drive.handover.actualAt&&back?.handover.actualAt&&head.count===1&&head.returnedAt&&
  head.vehicleId===v.f.stock.id&&+head.returnedAt===+back.handover.actualAt&&s.original.quote.quoteHash===v.s.quoteHash);
 const facts:PerformanceFacts={checkoutId:v.checkout.id,assignmentId:drive.handover.assignmentId,
  deliveredAt:drive.handover.actualAt.toISOString(),returnedAt:back.handover.actualAt.toISOString(),
  deliveryId:drive.handover.id,returnId:back.handover.id,deliveryHash:drive.sourceHash,returnHash:back.sourceHash};
 const quote=s.original.quote;
 const summary=performanceSummary(facts,quote,v.s.quoteHash);
 intact(v.history.every(e=>!e.measure||e.fact.performance&&canonicalHash(e.fact.performance)===summary.handoverHash));
 return {facts,quote,summary};
}
