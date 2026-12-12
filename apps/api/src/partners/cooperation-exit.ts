import {z} from 'zod';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import {requireSimplePartnerOperator} from './simple-access';
import type {PartnerActor} from './types';

const exitInput=z.object({
 revision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(128),
 reason:z.string().trim().min(1).max(500),
}).strict();

async function exitCooperation(tx:any,actor:PartnerActor,ownerId:string,agreementId:string,vehicleId:string|null,raw:unknown,now:()=>Date){
 await requireSimplePartnerOperator(tx,actor);
 const input=exitInput.parse(raw);
 const scopeKey=vehicleId?`VEHICLE:${vehicleId}`:'AGREEMENT';
 const action=vehicleId?'PARTNER_COOPERATION_VEHICLE_UNBOUND':'PARTNER_COOPERATION_ENDED';
 const resource=`cooperation-exit:${ownerId}:${agreementId}:${scopeKey}`;
 const key=`${resource}:${actor.id}:${input.idempotencyKey}`;
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
 return archiveCommand(tx,actor,resource,action,input,async()=>{
  const liveBindings={ownerId,agreementId,releasedAt:null};
  const vehicleIds:string[]=vehicleId?[vehicleId]:(await tx.partnerAgreementVehicle.findMany({where:liveBindings,select:{vehicleId:true}})).map((row:{vehicleId:string})=>row.vehicleId);
  // Binding and electronic preparation take the same vehicle → owner → agreement locks.
  for(const id of vehicleIds.sort())await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${id} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "VehicleOwner" WHERE id=${ownerId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "PartnerAgreement" WHERE id=${agreementId} AND "ownerId"=${ownerId} FOR UPDATE`;
  const agreement=await tx.partnerAgreement.findUnique({where:{id:agreementId}});
  ensure(agreement?.ownerId===ownerId,404,'NOT_FOUND','合作协议不存在');
  ensure(agreement.status==='ACTIVE'&&agreement.currentVersionId,409,'COOPERATION_NOT_ACTIVE','合作协议已结束或不是当前生效协议，请刷新');
  const version=await tx.partnerAgreementVersion.findUnique({where:{id:agreement.currentVersionId}});
  ensure(version?.agreementId===agreementId&&version.ownerId===ownerId&&version.status==='ACTIVE',409,'COOPERATION_NOT_ACTIVE','当前合作协议版本待核对，请刷新');
  if(vehicleId)ensure(version.vehicleIds.includes(vehicleId),409,'REVISION_CONFLICT','车辆合作关联已变化，请刷新');
  const selected=vehicleId?{...liveBindings,vehicleId,agreementVersionId:version.id,revision:input.revision}:liveBindings;
  if(!vehicleId)ensure(agreement.revision===input.revision,409,'REVISION_CONFLICT','合作协议已变化，请刷新');
  const releasedAt=now();
  const updated=await tx.partnerAgreementVehicle.updateMany({where:selected,data:{releasedAt,revision:{increment:1}}});
  if(vehicleId)ensure(updated.count===1,409,'REVISION_CONFLICT','车辆合作关联已变化，请刷新');
  const next=await tx.partnerAgreement.update({where:{id:agreementId},data:{revision:{increment:1},...(!vehicleId?{status:'STOPPED'}:{})}});
  await tx.partnerCooperationExit.create({data:{ownerId,agreementId,agreementVersionId:version.id,vehicleId,scopeKey,releasedAt,actorId:actor.id,reason:input.reason}});
  await audit(tx,actor.id,action,'partner-agreements',agreementId,{ownerId,agreementVersionId:version.id,vehicleId,releasedAt,releasedVehicleCount:updated.count,reason:input.reason});
  return{ownerId,agreementId,agreementVersionId:version.id,vehicleId,revision:next.revision,status:next.status,releasedVehicleCount:updated.count,releasedAt:releasedAt.toISOString()};
 });
}

export function endPartnerCooperation(tx:any,actor:PartnerActor,ownerId:string,agreementId:string,raw:unknown,now=()=>new Date()){
 return exitCooperation(tx,actor,ownerId,agreementId,null,raw,now);
}

export function unbindPartnerVehicle(tx:any,actor:PartnerActor,ownerId:string,agreementId:string,vehicleId:string,raw:unknown,now=()=>new Date()){
 return exitCooperation(tx,actor,ownerId,agreementId,vehicleId,raw,now);
}
