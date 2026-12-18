import type {Prisma,UsageSegment,VehicleAssignment} from '@prisma/client';
import {hash} from '../common/data';
import {swapReceiptMeteringSource} from './swap-receipt';

// The byte representation is also used for historic freezes. Keep the key order.
export async function segmentEvidence(tx:Prisma.TransactionClient,s:UsageSegment & {assignment:VehicleAssignment},start:number){
 const receiptSource=s.endHandoverId?await swapReceiptMeteringSource(tx,s):null;
 const ids:string[]=receiptSource?receiptSource.fileIds:
  s.readingId?(await tx.mileage.findUniqueOrThrow({where:{id:s.readingId}})).fileIds:
  s.endHandoverId?(await tx.handover.findUniqueOrThrow({where:{id:s.endHandoverId}})).fileIds:[];
 const frozenHash=hash({assignmentId:s.assignmentId,vehicleId:s.vehicleId,startAt:s.startAt,endAt:s.endAt,
  startReadingKm:start,endReadingKm:s.endReadingKm,readingId:s.readingId,endHandoverId:s.endHandoverId,
  fileIds:ids,...(receiptSource?{receiptSource}:{})});
 return {receiptSource,ids,frozenHash};
}
