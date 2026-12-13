import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {RentDrive,SignedWindow} from './rent-performance-policy';
import type {BaseRentFunds} from './rent-service-funds';
import type {postingMonth} from './rent-base-claim';

export function fresh(v:unknown):asserts v{
 ensure(v,409,'C04_PREVIEW_CHANGED','原签、实收或交接记录已变化，请回到本车重新试算');
}

export function signedVehicle(ownerId:string,w:SignedWindow){
 const t=w.term;
 fresh(w.ownerId===ownerId&&t.mode==='REVENUE_SHARE');
 return {ownerId,vehicleId:t.vehicleId,agreementVersionId:w.agreementVersionId,agreementId:w.agreementId,
  archiveVersionId:w.archiveVersionId,termHash:canonicalHash(t),signedSha256:w.signedSha256,
  number:t.number,version:t.version,vin:t.vin,plateNumber:t.plateNumber,partnerRateBps:t.partnerRateBps,
  startsAt:t.startsAt,endsAt:t.endsAt,
  paymentTerms:t.paymentTerms,statementDay:t.statementDay,taxBasis:t.taxBasis,invoiceTerms:t.invoiceTerms};
}

export function signedHandover(d:RentDrive){
 return {assignmentId:d.id,deliveryId:d.deliveryId,returnId:d.returnId,receiptId:d.receiptId,
   archiveIds:d.archiveIds,digest:d.digest};
}

export async function availableClaim(tx:Prisma.TransactionClient,orderId:string,claim:string,
 payments:BaseRentFunds['payments'],posting:ReturnType<typeof postingMonth>,existing?:string){
 ensure(posting.state!=='OPEN',409,'C04_MONTH_OPEN','收款月尚未结束，可试算，暂不能制单');
 ensure(posting.state==='ELIGIBLE',409,'C04_PARTIAL','请核对收款月份、原始费用行及分配方式');
 const claimed=await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:claim},select:{id:true}});
 if(existing)fresh(existing===claimed?.id);
 else ensure(!claimed,409,'C04_DUPLICATE','本笔租金已制单，请查阅原单');
 const paymentIds=payments.filter(p=>p.kind==='CASH').map(p=>p.paymentId);
 const legacy=await tx.partnerSettlementLine.findMany({where:{sourceType:'PAYMENT',sourceId:{in:paymentIds}},select:{settlementId:true}});
 ensure(!legacy.length||!await tx.partnerSettlement.count({where:{id:{in:legacy.map(l=>l.settlementId)},status:{notIn:['DRAFT','REJECTED']}}}),
  409,'C04_DUPLICATE','原收款已在其他单据中使用，请核对');
 ensure(!await tx.archiveFeedback.count({where:{status:'OPEN',version:{archive:{orderId}}}}),
  409,'SETTLEMENT_DISPUTED','订单档案仍有未处理的异议');
 return posting.month;
}
