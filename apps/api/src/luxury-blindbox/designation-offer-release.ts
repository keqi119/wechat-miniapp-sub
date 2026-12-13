import {Prisma,type LuxuryBlindBoxDesignationOffer} from '@prisma/client';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {assertOfferHolds,designationHoldKind} from './designation-offer-state';

type Tx=Prisma.TransactionClient;
export async function lockOfferVehicles(tx:Tx,vehicleIds:string[]){
 const ids=[...new Set(vehicleIds)].sort();
 ensure(ids.length>0&&ids.length===vehicleIds.length,409,'BLIND_BOX_OFFER_CHANGED','请重新核对换出和返程实车');
 await tx.$queryRaw(Prisma.sql`SELECT id FROM "Vehicle" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
}

// The caller already holds the order lock. Do not clear a replacement hold or any operational block.
export async function releaseHeldOffer(tx:Tx,offer:LuxuryBlindBoxDesignationOffer,now:Date,actor:string,reason:string,actorType='ADMIN'){
 const holds=await tx.vehicleHold.findMany({where:{designationOfferId:offer.id}});
 const legs=assertOfferHolds(offer,holds);
 await lockOfferVehicles(tx,legs.map(l=>l.stock.id));
 for(const leg of legs){
  const car=await tx.vehicle.updateMany({where:{id:leg.stock.id,holdId:leg.holdId,reservedOrderId:null},
   data:{holdId:null,revision:{increment:1}}});
  const held=await tx.vehicleHold.updateMany({where:{id:leg.holdId,kind:designationHoldKind,designationOfferId:offer.id,
   orderId:offer.orderId,vehicleId:leg.stock.id,status:'HELD',capacityRole:leg.role,expiresAt:offer.expiresAt},
   data:{status:'RELEASED',releasedAt:now}});
  ensure(car.count===1&&held.count===1,409,'BLIND_BOX_OFFER_CHANGED','预留状态异常，请核对两程车源后再释放');
 }
 const checkout=await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{offerId:offer.id}});
 if(checkout?.status==='AWAITING_PAYMENT'){
  const voidBill=await tx.bill.updateMany({where:{id:checkout.billId,orderId:offer.orderId,customerId:offer.customerId,
   status:'PENDING',amount:checkout.amountFen,paidAmount:0},data:{status:'VOID'}});
  ensure(voidBill.count===1,409,'BLIND_BOX_DESIGNATION_BILL','请先核对本次换车的实际收款');
  await tx.luxuryBlindBoxDesignationCheckout.update({where:{id:checkout.id,status:'AWAITING_PAYMENT'},data:{status:'VOID',voidedAt:now}});
 }else ensure(!checkout||checkout.status==='REVIEW',409,'BLIND_BOX_DESIGNATION_BILL','预约已确认，请核对实际收退款');
 const expired=offer.expiresAt<=now;
 const row=await tx.luxuryBlindBoxDesignationOffer.update({where:{id:offer.id,status:'HELD',revision:offer.revision},
  data:{status:expired?'EXPIRED':'RELEASED',revision:{increment:1},releasedAt:now,releasedBy:actor,releaseReason:expired?'预留时间已到':reason}});
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_OFFER_'+row.status,'luxury-blind-box-offer',offer.id,
  {orderId:row.orderId,designationId:row.designationId,sourceHash:row.sourceHash,revision:row.revision},actorType);
 return row;
}

export async function releaseCustodyOffer(tx:Tx,orderId:string,custodyId:string,now:Date,actor:string,reason:string,actorType='ADMIN'){
 const active=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{orderId,status:{in:['HELD','CONFIRMED']},designation:{custodyId}}});
 ensure(active?.status!=='CONFIRMED',409,'BLIND_BOX_DESIGNATION_BOOKED','已预付指定换车，请先在本次预约核对交接或退款');
 if(active)await releaseHeldOffer(tx,active,now,actor,reason,actorType);
}

export async function expireOrderOffer(tx:Tx,orderId:string,now:Date){
 const held=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{orderId,status:'HELD',expiresAt:{lte:now}}});
 if(held)await releaseHeldOffer(tx,held,now,'SYSTEM','保留期已过','SYSTEM');
}
