import {ensure} from '../common/errors';

/** Operational exits never invalidate the legal archive or erase the canonical slot. */
export async function assertCooperationVehicleRelease(tx:any,agreementId:string,vehicleId:string,binding:any,replacement?:{agreementId:string;revision:number}){
 const exited=await tx.partnerCooperationExit.findFirst({where:{agreementId,OR:[{vehicleId},{vehicleId:null}]},select:{id:true}});
 ensure(!exited&&!(binding?.releasedAt&&binding.agreementId===agreementId),409,'COOPERATION_SCOPE_EXITED','本协议已解除该车辆合作，请另建合作协议');
 if(!binding?.releasedAt)return;
 // A future signed version cannot silently reclaim a slot released after its preparation.
 if(replacement)ensure(binding.agreementId===replacement.agreementId&&binding.revision===replacement.revision,409,'REVISION_CONFLICT','车辆合作关系已变化，请重新核对协议');
 ensure(replacement,409,'COOPERATION_BINDING_RELEASED','车辆合作已解除，请另存新合作草稿后重新签署');
}
