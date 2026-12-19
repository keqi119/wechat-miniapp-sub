import type {LuxuryBlindBoxDesignation,LuxuryBlindBoxDesignationOffer,Prisma} from '@prisma/client';

type Decision=Pick<LuxuryBlindBoxDesignation,'id'|'orderId'|'customerId'|'status'|'closedAt'|'closedBy'|'closeReason'>&{
 offers:Pick<LuxuryBlindBoxDesignationOffer,'status'|'releasedAt'|'releasedBy'|'releaseReason'>[];
};

// A sweep and the worker that releases a replacement can have different clocks.
// The decision and its release, however, use the same actor and exact timestamp
// in one transaction. Only look up mismatches. Never displace a live hold.
export async function offersAtDecision(tx:Prisma.TransactionClient,rows:readonly Decision[]){
 const filters:Prisma.LuxuryBlindBoxDesignationOfferWhereInput[]=[];
 for(const row of rows){
  const {closedAt,closedBy,closeReason}=row;
  if((row.status!=='CANCELLED'&&row.status!=='DECLINED')||!closedAt||!closedBy||!closeReason)continue;
  const last=row.offers[0];
  if(!last?.releasedAt)continue;
  if(+last.releasedAt===+closedAt&&last.releasedBy===closedBy&&
   (last.status==='EXPIRED'||last.releaseReason===closeReason))continue;
  filters.push({designationId:row.id,orderId:row.orderId,customerId:row.customerId,releasedAt:closedAt,releasedBy:closedBy,
   OR:[{status:'RELEASED',releaseReason:closeReason},{status:'EXPIRED'}]});
 }
 const result=new Map<string,LuxuryBlindBoxDesignationOffer>();
 if(!filters.length)return result;
 const matches=await tx.luxuryBlindBoxDesignationOffer.findMany({where:{OR:filters},orderBy:[{createdAt:'desc'},{id:'desc'}]});
 for(const offer of matches)if(!result.has(offer.designationId))result.set(offer.designationId,offer);
 return result;
}
