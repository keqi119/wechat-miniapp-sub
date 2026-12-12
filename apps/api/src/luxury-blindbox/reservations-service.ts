import {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import type {Db} from '../common/db';
import {ensure} from '../common/errors';
import {staffActor} from '../luxury-maincar/controller';
import {createBlindBoxReservation,expireBlindBoxReservation,type BlindBoxReserveInput} from './reservations';
import {blindBoxReservationStore} from './reservations-store';

/** A staff caller provides the reviewed customer's ID and an exact fallback vehicle. */
export async function reserveBlindBoxCapacity(db:Db,request:unknown,customerId:string,input:BlindBoxReserveInput,now=new Date()){
 ensure(process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED==='true',503,'BLIND_BOX_RESERVATIONS_DISABLED','盲盒档期预留暂未开放');
 const run=()=>db.serial(async tx=>{
  const actor=await staffActor(tx,request,true);
  const owner={customerId,appId:luxuryAppId};
  const identity=await tx.wechatIdentity.findUnique({where:{customerId_appId:owner},select:{id:true}});
  ensure(identity,404,'NOT_FOUND','该客户尚未绑定豪车小程序');
  const saved=await createBlindBoxReservation(blindBoxReservationStore(tx),owner,input,now);
  // Idempotent create replays can land in any status. The reservation ID is the audit identity.
  const auditSource={resourceType:'luxury-blind-box-reservations',resourceId:saved.id,action:'BLIND_BOX_RESERVED'};
  if(!await tx.auditLog.findFirst({where:auditSource,select:{id:true}})){
   await audit(tx,actor.id,auditSource.action,auditSource.resourceType,saved.id,{
    customerId,poolVersionId:saved.poolVersionId,packageHash:saved.packageHash,vehicleId:saved.vehicleId,
    startsAt:saved.startsAt,endsAt:saved.endsAt,expiresAt:saved.expiresAt,
   });
  }
  return saved;
 });
 try{return await run();}
 catch(error){
  // PostgreSQL may report the concurrent unique-key winner instead of a serializable conflict.
  const target=error instanceof Prisma.PrismaClientKnownRequestError?error.meta?.target:null;
  if(!(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002'&&Array.isArray(target)&&
   ['customerId','appId','idempotencyKey'].every(field=>target.includes(field))))throw error;
  return run();
 }
}

/** Internal cleanup uses the same serialized state transition even when intake is paused. */
export function expireBlindBoxCapacity(db:Db,id:string,now=new Date()){
 return db.serial(tx=>expireBlindBoxReservation(blindBoxReservationStore(tx),id,now));
}

export async function readStaffBlindBoxReservation(db:Db,request:unknown,id:string){
 return db.serial(async tx=>{
  await staffActor(tx,request,false);
  const row=await blindBoxReservationStore(tx).readReservation(id);
  ensure(row?.appId===luxuryAppId,404,'NOT_FOUND','盲盒预留不存在');
  return row;
 });
}

const expiryBatchSize=50;
/** Keyset pagination lets paid/reconciling or damaged rows stay held without blocking later rows. */
export async function sweepExpiredBlindBoxCapacity(db:Db,after:string|undefined,now=new Date()){
 const candidates=await db.luxuryBlindBoxReservation.findMany({
  where:{status:'HELD',expiresAt:{lte:now},...(after?{id:{gt:after}}:{})},
  orderBy:{id:'asc'},take:expiryBatchSize,select:{id:true},
 });
 const expiredIds:string[]=[],failedIds:string[]=[];
 for(const {id} of candidates){
  try{
   const row=await expireBlindBoxCapacity(db,id,now);
   if(row?.status==='EXPIRED')expiredIds.push(id);
  }catch{failedIds.push(id);}
 }
 return {expiredIds,failedIds,after:candidates.length===expiryBatchSize?candidates.at(-1)?.id:undefined};
}
