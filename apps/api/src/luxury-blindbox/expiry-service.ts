import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {lockOrder} from '../offline-documents/readiness';
import {expiryBalance,expiryMessage,expiryStage} from './expiry-policy';
import {flexAccount} from './flex-account';
import {flexDeadline,flexMillis,flexRule,type FlexBalance} from './flex-policy';
import {blindBoxKind} from './reservations';
import {verifiedDrawUse,type DrawUse} from './segment-source';

type Tx=Prisma.TransactionClient;
const resourceType='luxury-draw-expiry';
const live={appId:luxuryAppId,status:'PROMOTED',ruleVersionId:flexRule,orderId:{not:null},
 order:{status:'ACTIVE',originAppId:luxuryAppId,businessKind:blindBoxKind},
 expiryNotices:{none:{stage:7}}} satisfies Prisma.LuxuryBlindBoxReservationWhereInput;

// Coarse bounds only. Test the exact local anniversary under the original order lock.
export async function expiryCandidates(tx:Tx,after:string|undefined,take:number){
 const at=Date.now(),ago=(days:number)=>new Date(at-days*flexMillis.day);
 const range=(from:number,to:number)=>({some:{deliveredAt:{lte:ago(from)}},none:{deliveredAt:{lt:ago(to)}}});
 const rows=await tx.luxuryBlindBoxReservation.findMany({
  where:{...live,...(after?{id:{gt:after}}:{}),OR:[
   {segmentMonths:{in:[3,6]},custodies:range(335,366)},
   {segmentMonths:12,custodies:range(420,460)},
  ]},orderBy:{id:'asc'},take,select:{id:true,orderId:true},
 });
 return rows.map(row=>({id:row.id,orderId:row.orderId!}));
}

// Keep inbox hints separate from rotation acknowledgement and suppress expired items.
// The customer opens the order to see both verified snapshots, including read history.
export async function expiryInbox(tx:Tx,owner:{appId:string;customerId:string},now:Date){
 if(owner.appId!==luxuryAppId)return [];
 const pending=await tx.luxuryDrawExpiryNotice.findMany({where:{
  customerId:owner.customerId,appId:owner.appId,sentAt:{lte:now},expiresAt:{gt:now},notification:{readAt:null,customerId:owner.customerId,resourceType},
  reservation:{status:'PROMOTED',ruleVersionId:flexRule,
   order:{businessKind:blindBoxKind,customerId:owner.customerId,originAppId:luxuryAppId,status:'ACTIVE'}},
 },orderBy:[{expiresAt:'asc'},{sentAt:'desc'}],select:{orderId:true,expiresAt:true,notification:{select:{resourceId:true}}}});
 const seen=new Set<string>();
 return pending.flatMap(row=>{
  if(seen.has(row.orderId)||row.notification.resourceId!==row.orderId)return [];
  seen.add(row.orderId);
  return [{orderId:row.orderId,expiresAt:+row.expiresAt}];
 });
}

function origin(proof:DrawUse){
 const {r,signed,order}=proof;
 return {orderId:order.id,reservationId:r.id,contractId:signed.contractId,packageHash:signed.packageHash,
  appId:r.appId,customerId:r.customerId};
}
export async function deliverDrawExpiry(tx:Tx,orderId:string){
 if(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED!=='true')return false;
 await lockOrder(tx,orderId);
 const row=await tx.luxuryBlindBoxReservation.findFirst({where:{...live,orderId},select:{
  segmentMonths:true,custodies:{orderBy:{deliveredAt:'asc'},take:1,select:{deliveredAt:true}},
  expiryNotices:{select:{stage:true}},
 }});
 if(!row?.custodies.length)return false;
 const at=new Date(),stage=expiryStage(flexDeadline(+row.custodies[0].deliveredAt,row.segmentMonths),+at);
 if(!stage||row.expiryNotices.some(prev=>prev.stage===stage))return false;
 const proof=await verifiedDrawUse(tx,orderId,at);
 const current=expiryBalance((await flexAccount(tx,proof,at,false)).balance);
 if(!current||current.stage!==stage)return false;
 const {r}=proof,message=expiryMessage(current);
 const note=await tx.notification.create({data:{customerId:r.customerId,...message,resourceType,resourceId:orderId,createdAt:at}});
 const source={...origin(proof),...current,...message,notificationId:note.id};
 const sourceHash=canonicalHash(source);
 // ON CONFLICT under SERIALIZABLE retries concurrent workers. Do not leave a
 // stray inbox item even if a caller supplies a lower isolation level.
 const inserted=await tx.luxuryDrawExpiryNotice.createMany({skipDuplicates:true,data:{
  reservationId:r.id,orderId,customerId:r.customerId,appId:r.appId,notificationId:note.id,
  stage,sentAt:at,expiresAt:new Date(current.expiresAt),source,sourceHash,
 }});
 if(!inserted.count){
  await tx.notification.delete({where:{id:note.id}});
  return false;
 }
 await audit(tx,'SYSTEM','DRAW_EXPIRY_SENT',resourceType,orderId,{stage,notificationId:note.id,sourceHash},'SYSTEM');
 return true;
}

const visit=z.object({stage:z.union([z.literal(7),z.literal(30)]),firstAt:z.number().int(),asOf:z.number().int(),
 totalLeftMs:z.number().int().positive(),paidLeftMs:z.number().int().nonnegative(),expiresAt:z.number().int(),
 orderId:z.string(),reservationId:z.string(),contractId:z.string(),packageHash:z.string(),appId:z.string(),
 customerId:z.string(),notificationId:z.string(),title:z.string().min(1),content:z.string().min(1)}).strict();

export async function readExpiryNotices(tx:Tx,proof:DrawUse,balance:FlexBalance){
 const rows=await tx.luxuryDrawExpiryNotice.findMany({where:{reservationId:proof.r.id},include:{notification:true},orderBy:{sentAt:'desc'}});
 const identity=origin(proof);
 return rows.map(row=>{
  const n=row.notification,parsed=visit.safeParse(row.source),s=parsed.data;
  ensure(s&&canonicalHash(s)===row.sourceHash&&s.orderId===identity.orderId&&s.reservationId===identity.reservationId&&
   s.appId===identity.appId&&s.customerId===identity.customerId&&s.contractId===identity.contractId&&s.packageHash===identity.packageHash&&
   s.asOf===+row.sentAt&&s.asOf===+n.createdAt&&s.stage===row.stage&&s.stage===expiryStage(s.expiresAt,s.asOf)&&
   s.expiresAt===+row.expiresAt&&s.expiresAt===balance.expiresAt&&s.firstAt===balance.firstAt&&s.asOf>=s.firstAt&&
   s.paidLeftMs<=s.totalLeftMs&&s.paidLeftMs<=flexMillis.period&&s.totalLeftMs<=balance.entitlementDays*flexMillis.day&&
   n.customerId===s.customerId&&n.resourceId===s.orderId&&n.resourceType===resourceType&&n.id===s.notificationId&&
   n.title===s.title&&n.content===s.content&&(!n.readAt||n.readAt>=n.createdAt),
   409,'DRAW_EXPIRY_SOURCE','请核对到期提醒与原订单、签约及发送记录');
  return {notificationId:n.id,title:n.title,content:n.content,sentAt:s.asOf,readAt:n.readAt?+n.readAt:null,
   stage:s.stage,totalLeftMs:s.totalLeftMs,paidLeftMs:s.paidLeftMs,expiresAt:s.expiresAt};
 });
}
