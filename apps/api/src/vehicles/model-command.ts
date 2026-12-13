import {z} from 'zod';
import {currentVehicleLabel} from './model-label';
import {audit,key} from '../common/data';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import {archiveCommand} from '../offline-documents/command';

/** Model year is maintained master data, independent from a vehicle's registration year. */
export async function modelCommand(tx:any,actor:any,id:string|undefined,action:'CREATE'|'UPDATE',raw:any,operation:()=>Promise<any>){
 const input=z.object({revision:z.number().int().nonnegative(),idempotencyKey:key}).passthrough().parse(raw);
 await requireCurrentStaff(tx,actor,'model-definitions');
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`model-command:${actor.id}:${id||'NEW'}:${action}:${input.idempotencyKey}`}))`;
 if(id)await tx.$queryRaw`SELECT id FROM "ModelDefinition" WHERE id=${id} FOR UPDATE`;
 return archiveCommand(tx,actor,id||'NEW_MODEL_DEFINITION',`MODEL_${action}`,input,async()=>{
  const current=id?await tx.modelDefinition.findUnique({where:{id}}):null;ensure(!id||current,404,'NOT_FOUND','车型资料不存在');
  ensure(input.revision===(current?.revision??0),409,'REVISION_CONFLICT','车型资料已更新，请刷新核对后再提交');
  const result=await operation();
  const powertrainChanged=current&&(current.powertrainType??null)!==(result.powertrainType??null);
  const labelChanged=current&&(current.brand!==result.brand||current.name!==result.name);
  if(current&&(powertrainChanged||labelChanged)){
   await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE "modelDefinitionId"=${id} ORDER BY id FOR UPDATE`;
   const vehicles=await tx.vehicle.findMany({where:{modelDefinitionId:id},orderBy:{id:'asc'},select:{id:true,revision:true,powertrainType:true,brand:true,model:true,title:true}});
   for(const vehicle of vehicles){
    const label=labelChanged?currentVehicleLabel(vehicle,result):undefined;
    const syncLabel=label&&(label.brand!==vehicle.brand||label.model!==vehicle.model||label.title!==vehicle.title);
    if(!powertrainChanged&&!syncLabel)continue;
    const changed=await tx.vehicle.updateMany({where:{id:vehicle.id,modelDefinitionId:id,revision:vehicle.revision},
     data:{...(syncLabel?label:{}),...(powertrainChanged?{powertrainType:result.powertrainType}:{}),revision:{increment:1}}});
    ensure(changed.count===1,409,'REVISION_CONFLICT','所属车辆资料已变化，请刷新车型后重试');
    if(syncLabel)await audit(tx,actor.id,'SYNC_MODEL_LABEL','vehicles',vehicle.id,{modelDefinitionId:id,modelRevision:result.revision,
     before:{brand:vehicle.brand,model:vehicle.model,title:vehicle.title,revision:vehicle.revision},after:{...label,revision:vehicle.revision+1}});
    if(powertrainChanged)await audit(tx,actor.id,'SYNC_MODEL_POWERTRAIN','vehicles',vehicle.id,{modelDefinitionId:id,modelRevision:result.revision,before:{powertrainType:vehicle.powertrainType??null,revision:vehicle.revision},after:{powertrainType:result.powertrainType,revision:vehicle.revision+1}});
   }
  }
  return result;
 });
}
