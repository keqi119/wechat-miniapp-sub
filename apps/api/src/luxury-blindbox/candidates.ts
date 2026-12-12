import {randomInt} from 'node:crypto';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';

export const poolScopeSchema=z.array(z.object({
 key:z.string().trim().min(1).max(80),
 label:z.string().trim().min(1).max(100),
 years:z.array(z.object({modelId:z.string().min(1),year:z.number().int().min(1900).max(2100)})).min(1),
})).min(1).max(100).superRefine((models,context)=>{
 const keys=new Set<string>();
 const modelIds=new Set<string>();
 for(const model of models){
  if(keys.has(model.key))context.addIssue({code:'custom',message:'抽取项重复'});
  keys.add(model.key);
  for(const item of model.years){
   if(modelIds.has(item.modelId))context.addIssue({code:'custom',message:'同一车型年款档案不得归入多个抽取项'});
   modelIds.add(item.modelId);
  }
 }
});

export type PoolModel=z.infer<typeof poolScopeSchema>[number];
type SupplyFacts={agreementVersionId:string;agreementHash:string;lessorId:string;lessorName:string};
export type StockVehicle=SupplyFacts&{id:string;modelId:string};
export type CandidateVehicle=SupplyFacts&{vehicleId:string;vehicleModelId:string;modelKey:string;modelYear:number};
type CandidateGroup={
 key:string;
 label:string;
 years:number[];
 probability:{numerator:1;denominator:number};
 vehicles:CandidateVehicle[];
};
export type CandidateSnapshot={fingerprint:string;checkedAt:string;items:CandidateGroup[]};
export type RandomIndex=(size:number)=>number;

export function disclosedGroups(snapshot:CandidateSnapshot){
 return snapshot.items.map(({key,label,years,probability})=>({key,label,years,probability}));
}

export function buildCandidateSnapshot(scope:PoolModel[],stock:StockVehicle[],at:Date,excludedKey?:string):CandidateSnapshot{
 const members=new Map<string,{key:string;year:number}>();
 const vehiclesByKey=new Map<string,CandidateVehicle[]>();
 for(const model of scope){
  if(model.key===excludedKey)continue;
  for(const item of model.years)members.set(item.modelId,{key:model.key,year:item.year});
 }
 const counted=new Set<string>();
 for(const vehicle of stock){
  const model=members.get(vehicle.modelId);
  if(!model||counted.has(vehicle.id))continue;
  counted.add(vehicle.id);
  const vehicles=vehiclesByKey.get(model.key)??[];
  const {id,modelId,...facts}=vehicle;
  vehicles.push({...facts,vehicleId:id,vehicleModelId:modelId,modelKey:model.key,modelYear:model.year});
  vehiclesByKey.set(model.key,vehicles);
 }
 const items=scope.filter(model=>vehiclesByKey.has(model.key)).map((model):CandidateGroup=>{
  const vehicles=vehiclesByKey.get(model.key)!.sort((left,right)=>left.modelYear-right.modelYear||left.vehicleId.localeCompare(right.vehicleId));
  return {
   key:model.key,label:model.label,years:[...new Set(vehicles.map(item=>item.modelYear))],
   probability:{numerator:1,denominator:vehiclesByKey.size},vehicles,
  };
 }).sort((left,right)=>left.key.localeCompare(right.key));
 const snapshot={checkedAt:at.toISOString(),items,fingerprint:''};
 return {...snapshot,fingerprint:canonicalHash(disclosedGroups(snapshot))};
}

export function selectVehicle(snapshot:CandidateSnapshot,randomIndex:RandomIndex=randomInt):CandidateVehicle{
 ensure(snapshot.items.length>0,409,'BLIND_BOX_NO_STOCK','当前没有可抽车源，请改期或联系运营');
 const group=snapshot.items[randomIndex(snapshot.items.length)];
 return group.vehicles[randomIndex(group.vehicles.length)];
}
