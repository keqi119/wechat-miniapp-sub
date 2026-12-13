import {z} from 'zod';
import {text} from '../common/data';
import {ensure} from '../common/errors';

export const vehiclePowertrainType=z.enum(['FUEL','RANGE_EXTENDED','PURE_ELECTRIC']);
export type VehiclePowertrain=z.infer<typeof vehiclePowertrainType>;
const known=(value:unknown):VehiclePowertrain|null=>vehiclePowertrainType.safeParse(value).success?value as VehiclePowertrain:null;

/** A linked model is authoritative, including an explicitly unconfirmed model. */
export function effectiveVehiclePowertrain(vehicle:any):VehiclePowertrain|null{
 return known(vehicle?.modelDefinitionId?vehicle.modelDefinition?.powertrainType:vehicle?.powertrainType);
}
export async function resolveVehiclePowertrain(tx:any,vehicle:any):Promise<VehiclePowertrain|null>{
 if(vehicle?.modelDefinitionId&&!Object.hasOwn(vehicle,'modelDefinition')){
  const modelDefinition=await tx.modelDefinition.findUnique({where:{id:vehicle.modelDefinitionId},select:{powertrainType:true}});
  return effectiveVehiclePowertrain({...vehicle,modelDefinition});
 }
 return effectiveVehiclePowertrain(vehicle);
}
export async function requireElectricBattery(tx:any,vehicle:any){
 ensure(await resolveVehiclePowertrain(tx,vehicle)==='PURE_ELECTRIC',409,'BATTERY_NOT_APPLICABLE','仅已确认纯电动力的车辆可维护电池或 BaaS 资料，请先核对所属车型动力形式');
}

/** Normalize supplied vehicle facts inside the existing guarded write transaction. */
export async function normalizeVehicleDetails(tx:any,previous:Record<string,any>|null,changes:Record<string,any>){
 const data={...changes};
 const modelDefinitionId=Object.hasOwn(data,'modelDefinitionId')?data.modelDefinitionId:previous?.modelDefinitionId;
 let powertrain=known(Object.hasOwn(data,'powertrainType')?data.powertrainType:previous?.powertrainType);
 if(modelDefinitionId){
  const definition=await tx.modelDefinition.findUnique({where:{id:modelDefinitionId}});
  ensure(definition,404,'MODEL_DEFINITION_NOT_FOUND','所选车型已不存在，请重新选择');
  powertrain=known(definition.powertrainType);
  ensure(!Object.hasOwn(data,'powertrainType')||data.powertrainType===powertrain,409,'MODEL_POWERTRAIN_CONFLICT','动力形式由所属车型统一维护，请刷新车型后重试');
  data.powertrainType=powertrain;
  if(!previous||modelDefinitionId!==previous.modelDefinitionId||Object.hasOwn(data,'brand')||Object.hasOwn(data,'model')){
   data.brand=text.parse(definition.brand);data.model=text.parse(definition.name);
  }
 }else if(!previous){
  data.brand=text.parse(data.brand);
  data.model=text.parse(data.model);
 }else if(Object.hasOwn(data,'modelDefinitionId')&&previous.modelDefinitionId&&!Object.hasOwn(data,'powertrainType')){
  powertrain=null;data.powertrainType=null;
 }
 // Hidden battery fields are omitted, never cleared: preserve historical evidence.
 ensure(!Object.hasOwn(data,'batteryHealthPercent')||powertrain==='PURE_ELECTRIC',409,'BATTERY_NOT_APPLICABLE','仅已确认纯电动力的车辆可维护电池健康度');
 return data;
}
