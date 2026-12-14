import {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {readBlindBoxWindowStock,stockModelIds,type StockOptions} from './stock-window';
export {readBlindBoxWindowStock} from './stock-window';
import type {Allocation} from './draw';
import {blindBoxSupplyWindows,viableInitialVehicles} from './supply-cycles';
import {isDrawRule} from './draw-release';

type StockWindow=Pick<Allocation,'scope'|'startsAt'|'endsAt'>;

export async function lockBlindBoxVehicles(tx:Prisma.TransactionClient,allocation:Pick<Allocation,'scope'|'current'>){
 const cars=await tx.vehicle.findMany({where:{modelDefinitionId:{in:stockModelIds(allocation)},virtualAcceptanceScopeId:null,
  status:'PUBLISHED',catalogPublished:true,reservedOrderId:null},select:{id:true}});
 const ids=[...new Set([...cars.map(row=>row.id),...(allocation.current?[allocation.current.vehicleId]:[])])].sort();
 if(ids.length)await tx.$queryRaw(Prisma.sql`SELECT id FROM "Vehicle" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
}

export async function readBlindBoxSegmentCapacity(tx:Prisma.TransactionClient,segment:StockWindow,ruleVersion:string,at:Date,options:StockOptions){
 const windows=blindBoxSupplyWindows(ruleVersion,segment),controlled=isDrawRule(ruleVersion);
 const first=await readBlindBoxWindowStock(tx,{...segment,...windows[0]},at,{...options,requireInsurance:controlled});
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
 return readBlindBoxWindowStock(tx,allocation,at,{lessorId:isDrawRule(allocation.ruleVersionId)?undefined:lessorId,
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
