import type {Prisma} from '@prisma/client';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {publicationReadiness} from '../vehicles/publish-readiness';
import {customerInsuredWindow} from '../insurance/delivery-coverage';
import type {PoolModel,StockVehicle} from './candidates';

export type StockWindow={scope:(Pick<PoolModel,'years'>&Partial<Pick<PoolModel,'key'|'label'>>)[];startsAt:Date;endsAt:Date};
export type StockOptions={vehicleId?:string;lessorId?:string;ownHold?:{id:string;vehicleId:string};rotationFromVehicleId?:string;requireInsurance?:boolean};
export const stockModelIds=(window:Pick<StockWindow,'scope'>)=>window.scope.flatMap(model=>model.years.map(item=>item.modelId));

export async function readBlindBoxWindowStock(
 tx:Prisma.TransactionClient,window:StockWindow,at:Date,options:StockOptions={},
):Promise<StockVehicle[]>{
 const {vehicleId,lessorId,ownHold}=options;
 const rows=await tx.vehicle.findMany({
  where:{
   ...(vehicleId?{id:vehicleId}:{}),modelDefinitionId:{in:stockModelIds(window)},virtualAcceptanceScopeId:null,status:'PUBLISHED',catalogPublished:true,
   reservedOrderId:null,assignments:{none:{status:'ACTIVE'}},
   operationalRestrictions:{none:{status:'ACTIVE',scopes:{has:'ALLOCATION'}}},
   OR:[{holdId:null,luxurySupply:{isNot:{excluded:true}}},...(ownHold?[{id:ownHold.vehicleId,holdId:ownHold.id}]:[])],
  },
  select:{id:true,modelDefinitionId:true,modelDefinition:{select:{modelYear:true}}},
  orderBy:{id:'asc'},
 });
 const occupied=await readSceneOccupancy(tx,rows.map(row=>row.id),window.startsAt,window.endsAt,ownHold?[ownHold.id]:[]);
 const blocked=new Set(occupied.filter(row=>row.start<window.endsAt&&row.end>window.startsAt).map(row=>row.vehicleId));
 const yearsByModel=new Map(window.scope.flatMap(model=>model.years.map(item=>[item.modelId,item.year] as const)));
 const owners=new Map<string,string|null>();
 const result:StockVehicle[]=[];
 for(const row of rows){
  if(row.id===options.rotationFromVehicleId)continue;
  if(!row.modelDefinitionId||row.modelDefinition?.modelYear!==yearsByModel.get(row.modelDefinitionId)||blocked.has(row.id))continue;
  const agreement=await readLuxuryAgreementSnapshot(tx,row.id,{startsAt:window.startsAt,endsAt:window.endsAt});
  if(!agreement||lessorId&&agreement.ownerId!==lessorId||!/^[a-f0-9]{64}$/.test(agreement.contentHash))continue;
  if(!owners.has(agreement.ownerId)){
   const owner=await tx.vehicleOwner.findUnique({where:{id:agreement.ownerId},select:{name:true}});
   owners.set(agreement.ownerId,owner?.name||null);
  }
  const lessorName=owners.get(agreement.ownerId);
  if(!lessorName)continue;
  const readiness=await publicationReadiness(tx,row.id,undefined,at);
  if(readiness.checks.some(check=>check.required&&!check.passed&&check.key!=='PRODUCT'))continue;
  if((options.rotationFromVehicleId||options.requireInsurance)&&!await customerInsuredWindow(tx,row.id,window.startsAt,window.endsAt))continue;
  result.push({
   id:row.id,modelId:row.modelDefinitionId,agreementVersionId:agreement.agreementVersionId,agreementHash:agreement.contentHash,
   lessorId:agreement.ownerId,lessorName,
  });
 }
 return result;
}
