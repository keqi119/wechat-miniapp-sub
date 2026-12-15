import type {Prisma} from '@prisma/client';
import type {z} from 'zod';
import {audit} from '../common/data';
import type {Db} from '../common/db';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {distanceSource} from '../luxury-scenarios/source-readiness';
import {lockOrder} from '../offline-documents/readiness';
import {readDesignatedAvailability} from './designated-preview';
import {designationHoldKind,ensureOfferWindow,offerSource,type offerInput,type releaseInput} from './designation-offer-state';
import {expireOrderOffer,lockOfferVehicles,releaseHeldOffer} from './designation-offer-release';
import {publicState,requestView,verifiedRequest} from './designation-requests';

type Tx=Prisma.TransactionClient;
export async function holdDesignation(tx:Tx,orderId:string,id:string,actor:string,input:z.infer<typeof offerInput>,now:Date){
 const commandHash=canonicalHash({orderId,id,actor,input});
 const request=await tx.luxuryBlindBoxDesignation.findFirst({where:{id,orderId}});
 ensure(request,404,'NOT_FOUND','未找到该订单的指定换车申请');
 const s=verifiedRequest(request);
 await expireOrderOffer(tx,orderId,now);
 const replay=await tx.luxuryBlindBoxDesignationOffer.findUnique({where:{createdBy_idempotencyKey:{createdBy:actor,idempotencyKey:input.idempotencyKey}}});
 if(replay){
  ensure(replay.commandHash===commandHash,409,'IDEMPOTENCY_MISMATCH','预留指令已变更，请刷新申请');
  return requestView(request,now,replay);
 }
 ensure(process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED==='true',503,'BLIND_BOX_OFFER_EXPIRY_DISABLED','自动释放车源服务未开启，请联系平台管理员');
 ensure(publicState(request,now)==='REQUESTED'&&request.revision===input.revision,409,'BLIND_BOX_DESIGNATION_CHANGED','申请已变化，请重新读取');
 ensureOfferWindow(input.expiresAt,request.startsAt,now);
 ensure(!await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{orderId,status:'HELD'}}),409,'BLIND_BOX_OFFER_HELD','已有车源预留，请刷新查看');
 const evidence=await distanceSource(tx,input.distanceEvidenceId,actor);
 const availability=await readDesignatedAvailability(tx,orderId,request.custodyId,{startsAt:request.startsAt,days:s.days},now);
 ensure(availability.source.customerId===request.customerId&&availability.source.segmentId===s.segmentId&&availability.source.packageHash===s.packageHash,
  409,'BLIND_BOX_DESIGNATION_CHANGED','签约套餐或当前用车段已变化');
 const source=offerSource(request,availability,input,evidence);
 await lockOfferVehicles(tx,source.legs.map(l=>l.stock.id));
 const row=await tx.luxuryBlindBoxDesignationOffer.create({data:{
  orderId,designationId:id,customerId:request.customerId,createdBy:actor,createdAt:now,startsAt:request.startsAt,endsAt:request.endsAt,
  source,sourceHash:canonicalHash(source),commandHash,idempotencyKey:input.idempotencyKey,expiresAt:input.expiresAt,
 }});
 for(const leg of source.legs){
  const vehicleId=leg.stock.id;
  const change=await tx.vehicle.updateMany({where:{id:vehicleId,modelDefinitionId:leg.stock.modelId,status:'PUBLISHED',
   catalogPublished:true,luxurySupply:{isNot:{excluded:true}},virtualAcceptanceScopeId:null,reservedOrderId:null,holdId:null,assignments:{none:{status:'ACTIVE'}}},
   data:{holdId:leg.holdId,revision:{increment:1}}});
  ensure(change.count===1,409,'BLIND_BOX_DESIGNATED_STOCK_CHANGED','两程车源有变化，请重新核对');
  await tx.vehicleHold.create({data:{id:leg.holdId,kind:designationHoldKind,vehicleId,orderId,designationOfferId:row.id,
   capacityRole:leg.role,expiresAt:input.expiresAt,createdAt:now}});
 }
 ensureOfferWindow(input.expiresAt,request.startsAt,new Date());
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_OFFER_HELD','luxury-blind-box-offer',row.id,
  {orderId,designationId:id,sourceHash:row.sourceHash,expiresAt:row.expiresAt,legCount:source.legs.length});
 return requestView(request,now,row);
}

export async function withdrawOffer(tx:Tx,orderId:string,id:string,offerId:string,actor:string,input:z.infer<typeof releaseInput>,now:Date){
 const row=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{id:offerId,designationId:id,orderId},include:{designation:true}});
 ensure(row,404,'NOT_FOUND','未找到该申请的预留');
 ensure(row.sourceHash===input.sourceHash,409,'BLIND_BOX_OFFER_CHANGED','预留内容已变化，请重新读取');
 if(row.status==='RELEASED'&&row.releasedBy===actor&&row.releaseReason===input.reason&&row.revision===input.revision+1)
  return requestView(row.designation,now,row);
 ensure(row.status==='HELD'&&row.revision===input.revision&&row.designation.status==='REQUESTED',409,'BLIND_BOX_OFFER_CHANGED','预留状态已变化，请重新读取');
 return requestView(row.designation,now,await releaseHeldOffer(tx,row,now,actor,input.reason));
}

export async function sweepDesignationOffers(db:Db,after?:string,now=new Date()){
 const batch=40;
 const candidates=await db.luxuryBlindBoxDesignationOffer.findMany({where:{status:'HELD',expiresAt:{lte:now},...(after?{id:{gt:after}}:{})},
  orderBy:{id:'asc'},take:batch,select:{id:true,orderId:true}});
 const expiredIds:string[]=[],failedIds:string[]=[];
 for(const {id,orderId} of candidates){
  try{
   const changed=await db.serial(async tx=>{
    await lockOrder(tx,orderId);
    const row=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{id,orderId,status:'HELD',expiresAt:{lte:now}}});
    if(!row)return false;
    await releaseHeldOffer(tx,row,now,'SYSTEM','预留到期','SYSTEM');
    return true;
   });
   if(changed)expiredIds.push(id);
  }catch{failedIds.push(id);}
 }
 return {expiredIds,failedIds,after:candidates.length===batch?candidates.at(-1)?.id:undefined};
}
