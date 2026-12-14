import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {transferSource,verifyOutboundVehicle} from './designation-transfer-source';
import type {NextUse} from './flex-advance-policy';
import {flexRule,type FlexBalance} from './flex-policy';
import type {DrawUse} from './segment-source';

// This is subscription rent. The signed designation and both exchange legs
// establish the right to continue, never the amount of the monthly bill.
export async function exchangeContinuation(tx:Prisma.TransactionClient,p:DrawUse,s:FlexBalance):Promise<NextUse|null>{
 const {order,signed,assignments,drivers}=p;
 const c=p.custodies.at(-1),a=assignments.at(-1),at=new Date(s.asOf);
 if(!c?.returnHandoverId||c.returnKind!=='EXCHANGE_RETURN'||!c.returnedAt||!c.receiptEventId||!a||
  !['ACTIVE','RETURNED'].includes(s.state))return null;
 const link=await tx.luxuryBlindBoxDesignationTransfer.findFirst({where:{
  orderId:order.id,handoverId:c.returnHandoverId,leg:'ORIGINAL_RETURN'},select:{checkout:{select:{offer:{select:{designationId:true}}}}}});
 if(!link)return null;
 const source=await transferSource(tx,order.id,link.checkout.offer.designationId,at);
 const {v,active,original,custody}=source,{d,offer,f}=v;
 if(c.id!==custody.id||signed.ruleVersionId!==flexRule||f.ruleVersionId!==flexRule||
  d.contractId!==signed.contractId||d.appId!==signed.appId||d.customerId!==signed.customerId||
  d.status!=='CONFIRMED'||offer.status!=='CONFIRMED'||original.packageHash!==signed.packageHash||
  source.originalReceipt!==c.receiptEventId||s.asOf<+d.startsAt||s.asOf>=+d.endsAt)return null;
 const binding={id:d.id,offer:offer.sourceHash,checkout:v.checkout.id,vehicle:f.stock.id,
  receipt:c.receiptEventId,returnedAt:+c.returnedAt};
 const common={allocationId:c.allocationId,until:+d.endsAt};
 if(s.state==='ACTIVE'){
  const transfer=active[1],delivery=transfer?.handover,from=s.asOf-s.unpaidUsedMs;
  if(active.length!==2||transfer?.leg!=='DESIGNATED_DELIVERY'||delivery.status!=='COMPLETED'||
   drivers.get(a.id)?.source!=='DESIGNATED'||a.endAt||a.id!==order.currentAssignmentId||
   a.id!==delivery.assignmentId||a.vehicleId!==f.stock.id||a.vehicleId!==order.vehicleId||
   a.deliveryHandoverId!==delivery.id||from<+a.startAt)return null;
  return {...common,kind:'DESIGNATED',from,
   proof:canonicalHash({...binding,assignment:a.id,delivery:delivery.id,transfer:transfer.sourceHash})};
 }
 if(active.length!==1||order.currentAssignmentId||a.id!==c.assignmentId||!a.endAt||
  +a.endAt!==+c.returnedAt||order.vehicleId!==c.vehicleId)return null;
 const car=await tx.vehicle.findUnique({where:{id:f.stock.id}});
 if(!car)return null;
 try{
  const out=await verifyOutboundVehicle(tx,source,car,at,at);
  return {...common,kind:'OUTBOUND',from:Math.max(+d.startsAt,+c.returnedAt),
   proof:canonicalHash({...binding,hold:out.holdId,stock:out.stock})};
 }catch(error){
  if(error instanceof HttpException&&[403,404,409].includes(error.getStatus()))return null;
  throw error;
 }
}
