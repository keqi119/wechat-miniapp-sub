import type {Prisma} from '@prisma/client';

type Tx=Prisma.TransactionClient;

export async function pendingWork(tx:Tx,orderId:string){
 const blockers=[];
 if(await tx.luxuryCustomerChargeClaim.count({where:{orderId,status:{notIn:['EXECUTED','REJECTED']}}})||
    await tx.compensationPayout.count({where:{orderId,status:{notIn:['CONFIRMED','CANCELLED']}}}))blockers.push('CLAIM_PENDING');
 if(await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}})||
    await tx.luxuryBlindBoxDesignation.count({where:{orderId,status:{in:['REQUESTED','CONFIRMED']}}})||
    await tx.vehicleHold.count({where:{orderId,status:'HELD'}})||
    await tx.luxuryBlindBoxAllocation.count({where:{orderId,status:{in:['READY','DRAWN']}}}))blockers.push('CHANGE_PENDING');
 if(await tx.serviceRequest.count({where:{orderId,status:{notIn:['COMPLETED','CANCELLED']}}})||
    await tx.entitlementReservation.count({where:{orderId,status:'RESERVED'}}))blockers.push('SERVICE_PENDING');
 return blockers;
}
