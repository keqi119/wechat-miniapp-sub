import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {ensure} from '../common/errors';
import {listCatalogRows,offerPriceIsCurrent,offerSourcesReady} from '../luxury-maincar/offers';
import {catalogSnapshot} from '../luxury-maincar/views';
import {sceneDailyRentCatalogPrice} from './pricing';
import {DAY_MS} from './pricing-types';
import {sceneInventoryRange,sceneVehiclesForWindow} from './inventory';
import {selectSceneOfferModels} from './model-scope';

const input=z.object({
 modelIds:z.string().max(1800).transform(value=>value.split(',')).pipe(
  z.array(z.string().min(1).max(200).regex(/^[^,\s\0]+$/)).min(1).max(10).refine(a=>new Set(a).size===a.length)),
 startDate:z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(day=>day<='9998-12-31'),
 days:z.string().regex(/^(?:[3-9]|1[0-4])$/).transform(Number),
}).strict();

/** Counts are indicative supply for a single continuous interval, not booking permission.
 * Do not combine two different cars, or add the same car through two price versions. */
export async function reviewSceneStock(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown,now=new Date()){
 for(const p of ['luxury','products','goods','vehicles'])await requireCurrentStaff(tx,actor,p,false);
 ensure(['ADMIN','OPERATIONS'].includes(actor.role),403,'FORBIDDEN','仅管理员和运营人员可核对换用库存');
 const {modelIds,startDate,days}=input.parse(raw);
 const {start}=sceneInventoryRange(now,startDate,startDate),end=new Date(+start+days*DAY_MS);
 const [models,counts]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:modelIds}},select:{id:true,brand:true,name:true,modelYear:true}}),
  tx.vehicle.groupBy({by:['modelDefinitionId'],where:{modelDefinitionId:{in:modelIds},virtualAcceptanceScopeId:null},_count:{_all:true}}),
 ]);
 const sizes=new Map(counts.map(c=>[c.modelDefinitionId,c._count._all]));
 const selected=new Map(modelIds.map(key=>[key,{rates:new Set<number>(),cars:new Set<string>()}]));
 for(let page=1;;page++){
  const {rows,total,pageSize}=await listCatalogRows(tx,{page:String(page),pageSize:'20'},false,
   s=>s.modelDefinitionIds.some(id=>selected.has(id)),'SCENE');
  for(const row of rows){
   const source=catalogSnapshot(row);
   if(!source||!await offerPriceIsCurrent(tx,row)||!await offerSourcesReady(tx,row))continue;
   const daily=sceneDailyRentCatalogPrice(source.monthlyFeeAmount);
   if(daily===null)continue;
   for(const id of source.modelDefinitionIds){
    const item=selected.get(id),scope=item&&selectSceneOfferModels([id],source);
    if(!item||!scope)continue;
    item.rates.add(daily);
    for(const vehicleId of await sceneVehiclesForWindow(tx,scope,start,end))item.cars.add(vehicleId);
   }
  }
  if(!rows.length||page*pageSize>=total)break;
 }
 return {startDate,days,items:modelIds.map(modelId=>{
  const model=models.find(m=>m.id===modelId),item=selected.get(modelId)!;
  return {modelId,label:model?[model.brand,model.name,model.modelYear?model.modelYear+' 款':''].filter(Boolean).join(' '):null,
   registered:sizes.get(modelId)??0,available:item.cars.size,dailyRates:[...item.rates].sort((a,b)=>a-b)};
 })};
}
