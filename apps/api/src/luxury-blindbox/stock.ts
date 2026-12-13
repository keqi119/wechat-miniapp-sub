import {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {readSimpleAgreementSnapshot} from '../partners/simple-agreements';
import {shanghaiDay} from '../usage/rules';
import {publicationReadiness} from '../vehicles/publish-readiness';
import {customerInsuredWindow} from '../insurance/delivery-coverage';
import type {StockVehicle} from './candidates';
import type {Allocation} from './draw';
import {blindBoxSupplyWindows,viableInitialVehicles} from './supply-cycles';
import {blindBoxR4RuleVersion} from './r4-documents';

type StockWindow=Pick<Allocation,'scope'|'startsAt'|'endsAt'>;
type StockOptions={vehicleId?:string;lessorId?:string;ownHold?:{id:string;vehicleId:string};rotationFromVehicleId?:string;requireInsurance?:boolean};
const stockModelIds=(window:Pick<StockWindow,'scope'>)=>window.scope.flatMap(model=>model.years.map(item=>item.modelId));

export async function lockBlindBoxVehicles(tx:Prisma.TransactionClient,allocation:Pick<Allocation,'scope'|'current'>){
 const cars=await tx.vehicle.findMany({where:{modelDefinitionId:{in:stockModelIds(allocation)},virtualAcceptanceScopeId:null,
  status:'PUBLISHED',catalogPublished:true,reservedOrderId:null},select:{id:true}});
 const ids=[...new Set([...cars.map(row=>row.id),...(allocation.current?[allocation.current.vehicleId]:[])])].sort();
 if(ids.length)await tx.$queryRaw(Prisma.sql`SELECT id FROM "Vehicle" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
}

export async function readBlindBoxWindowStock(
 tx:Prisma.TransactionClient,window:StockWindow,at:Date,options:StockOptions={},
):Promise<StockVehicle[]>{
 const {vehicleId,lessorId,ownHold}=options;
 const startDate=shanghaiDay(window.startsAt),endDate=shanghaiDay(new Date(+window.endsAt-1));
 const rows=await tx.vehicle.findMany({
  where:{
   ...(vehicleId?{id:vehicleId}:{}),modelDefinitionId:{in:stockModelIds(window)},virtualAcceptanceScopeId:null,status:'PUBLISHED',catalogPublished:true,
   reservedOrderId:null,assignments:{none:{status:'ACTIVE'}},
   operationalRestrictions:{none:{status:'ACTIVE',scopes:{has:'ALLOCATION'}}},
   OR:[{holdId:null},...(ownHold?[{id:ownHold.vehicleId,holdId:ownHold.id}]:[])],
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
  const agreement=await readSimpleAgreementSnapshot(tx,row.id,{startDate,endDate});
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

export async function readBlindBoxSegmentCapacity(tx:Prisma.TransactionClient,segment:StockWindow,ruleVersion:string,at:Date,options:StockOptions){
 const windows=blindBoxSupplyWindows(ruleVersion,segment),r4=ruleVersion===blindBoxR4RuleVersion;
 const first=await readBlindBoxWindowStock(tx,{...segment,...windows[0]},at,{...options,requireInsurance:r4});
 const evidence=[{startsAt:windows[0].startsAt,endsAt:windows[0].endsAt,vehicleIds:first.map(v=>v.id)}];
 if(!first.length||windows.length===1)return {vehicles:first,evidence};
 for(const window of windows.slice(1)){
  const cars=await readBlindBoxWindowStock(tx,{...segment,...window},at,{ownHold:options.ownHold,requireInsurance:true});
  evidence.push({...window,vehicleIds:cars.map(v=>v.id)});
  if(!cars.length)return {vehicles:[],evidence};
 }
 const viable=new Set(viableInitialVehicles(evidence.map(window=>window.vehicleIds)));
 return {vehicles:first.filter(car=>viable.has(car.id)),evidence};
}

export function readBlindBoxStock(tx:Prisma.TransactionClient,allocation:Allocation,lessorId:string,ownedHoldId:string|null,at:Date){
 const ownHold=ownedHoldId&&allocation.current?{id:ownedHoldId,vehicleId:allocation.current.vehicleId}:undefined;
 return readBlindBoxWindowStock(tx,allocation,at,{lessorId:allocation.ruleVersionId===blindBoxR4RuleVersion?undefined:lessorId,
  ownHold,rotationFromVehicleId:allocation.rotation?.vehicleId??allocation.recovery?.vehicleId});
}

export async function requireOwnedBlindBoxHold(tx:Prisma.TransactionClient,allocation:Allocation){
 const current=allocation.current;
 if(!current)return null;
 const hold=await tx.vehicleHold.findFirst({
  where:{id:current.holdId,kind:'LUXURY_BLIND_BOX',status:'HELD',orderId:allocation.orderId,vehicleId:current.vehicleId,
   blindBoxAllocationId:allocation.id,expiresAt:null},
 });
 ensure(hold,409,'BLIND_BOX_HOLD_CHANGED','原预留车辆已失效，请联系运营重新核对档期');
 const vehicle=await tx.vehicle.findFirst({where:{id:current.vehicleId,holdId:hold.id,reservedOrderId:null},select:{id:true}});
 ensure(vehicle,409,'BLIND_BOX_HOLD_CHANGED','原预留车辆已发生变化，请联系运营核对');
 return hold;
}
