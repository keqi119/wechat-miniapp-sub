import {ApiError} from './core.ts';
import {CommandIdentity} from './domain-commands.ts';
export function firstVehiclePayload(application:{revision?:unknown},vehicle:{id?:unknown;revision?:unknown},subscriptionPlanId:string){
 if(!Number.isInteger(application.revision)||Number(application.revision)<0||!Number.isInteger(vehicle.revision)||Number(vehicle.revision)<0||typeof vehicle.id!=='string'||!vehicle.id||!subscriptionPlanId)throw Error('请重新读取申请、实际车辆与已发布套餐，再确认首车');
 return {revision:application.revision as number,vehicleId:vehicle.id,vehicleRevision:vehicle.revision as number,subscriptionPlanId};
}
type Request=(path:string,options:{method:string;permission:string;body:Record<string,unknown>})=>Promise<unknown>;
export class LuxuryCommand{
 phase:'idle'|'unknown'|'readback'|'conflict'='idle';private pending?:{path:string;body:Record<string,unknown>;committed:boolean};private identity=new CommandIdentity();private running=false;private epoch=0;
 get hasPending(){return !!this.pending;}
 dispose(){this.epoch++;this.pending=undefined;this.phase='idle';}
 async execute(path:string,body:Record<string,unknown>,request:Request,readback:()=>Promise<void>){
  if(this.running)return;if(this.phase==='conflict')throw Error('版本已变化，请重新读取并核对后再操作');
  this.running=true;const epoch=this.epoch,current=()=>{if(epoch!==this.epoch)throw new ApiError('登录或权限已变化',0,'SESSION_CHANGED');};
  try{
   if(!this.pending){const snapshot=structuredClone(body);this.pending={path,body:{...snapshot,idempotencyKey:this.identity.for(path,snapshot)},committed:false};}
   const pending=this.pending;
   if(!pending.committed){try{await request(pending.path,{method:'POST',permission:'luxury.write',body:pending.body});current();pending.committed=true;}catch(error){current();if(error instanceof ApiError&&error.status>=200&&error.status<300)pending.committed=true;else throw error;}}
   this.phase='readback';await readback();current();this.pending=undefined;this.phase='idle';
  }catch(error){if(epoch===this.epoch){if(this.pending?.committed)this.phase='readback';else if(error instanceof ApiError&&error.status>=400&&error.status<500&&![408,429].includes(error.status)){this.pending=undefined;this.phase=error.status===409?'conflict':'idle';}else if(this.pending)this.phase='unknown';}throw error;}
  finally{this.running=false;}
 }
}
