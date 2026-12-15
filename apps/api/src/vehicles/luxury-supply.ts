import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {commandInput} from '../luxury-maincar/types';
import {archiveCommand} from '../offline-documents/command';

type Tx=Prisma.TransactionClient;
const command=commandInput.extend({
 vehicleRevision:z.number().int().nonnegative().max(2147483647),
 excluded:z.boolean(),
 reason:z.string().trim().min(1).max(300).refine(v=>!v.includes('\0')),
}).strict();
const idSchema=z.string().min(1).max(200).refine(id=>id===id.trim()&&!id.includes('\0'));

async function access(tx:Tx,user:StaffActor,write:boolean){
 await requireCurrentStaff(tx,user,'vehicles',false);
 await requireCurrentStaff(tx,user,'luxury',write);
 await requireCurrentStaff(tx,user,'goods',write);
}
async function current(tx:Tx,id:string){
 const vehicle=await tx.vehicle.findFirst({where:{id,virtualAcceptanceScopeId:null},select:{
  revision:true,luxurySupply:{select:{revision:true,reason:true,excluded:true,updatedAt:true}},
 }});
 ensure(vehicle,404,'NOT_FOUND','车辆不存在');
 const state=vehicle.luxurySupply;
 return {vehicleId:id,vehicleRevision:vehicle.revision,excluded:state?.excluded??false,
  revision:state?.revision??0,reason:state?.reason??null,changedAt:state?.updatedAt.toISOString()??null};
}

export async function readVehicleSupply(tx:Tx,user:StaffActor,id:string){
 await access(tx,user,false);
 return current(tx,idSchema.parse(id));
}

// Restore only removes this veto. Shared authorization, existing holds, plans, agreements
// and public merchandising are independently controlled and never modified by this command.
export async function changeVehicleSupply(tx:Tx,user:StaffActor,id:string,raw:unknown){
 await access(tx,user,true);
 const vehicleId=idSchema.parse(id);
 const input=command.parse(raw);
 const {revision,vehicleRevision,excluded,reason}=input;
 await tx.$queryRaw`SELECT "id" FROM "Vehicle" WHERE "id"=${vehicleId} FOR UPDATE`;
 return archiveCommand(tx,user,'luxury-supply:'+vehicleId,'CHANGE',input,async()=>{
  const previous=await current(tx,vehicleId);
  ensure(previous.revision===revision&&vehicleRevision===previous.vehicleRevision,409,'REVISION_CONFLICT','车辆或排除状态已变化，请刷新后核对');
  ensure(previous.excluded!==excluded,409,'STATE_CONFLICT','排除状态未变化');
  const fields={excluded,reason,revision:revision+1,updatedBy:user.id};
  const updated=revision===0
   ?await tx.luxuryVehicleSupply.createMany({data:[{vehicleId,...fields}],skipDuplicates:true})
   :await tx.luxuryVehicleSupply.updateMany({where:{vehicleId,revision},data:fields});
  ensure(updated.count===1,409,'REVISION_CONFLICT','排除状态已更新，请刷新后核对');
  const result=await current(tx,vehicleId);
  await audit(tx,user.id,'UPDATE','luxury-supply',vehicleId,{previous:previous.excluded,...result});
  return result;
 });
}
