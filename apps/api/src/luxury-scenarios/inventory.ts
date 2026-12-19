import {customerInsuranceWindows} from '../insurance/delivery-coverage';
import {sceneModelLinks} from './model-stock';
import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {mainCarVehicleFacts,type MainCarSnapshot} from '../luxury-maincar/policy';
import {checkMainCarStockPlan,requireMainCarStockPlan} from '../luxury-maincar/holds';
import {readLuxuryInventoryWindow,readLuxuryInventoryWindows} from '../partners/simple-agreements';
import {listedProductSnapshot} from '../products/snapshot';
import {canonicalHash} from '../customers/types';
import {productVersionInclude} from '../products/types';
import {calendarDay} from '../service-calendar/rules';
import {shanghaiDay} from '../usage/rules';
import {monthlyInventorySelect,scheduledSegmentEnd} from '../luxury-subscription/monthly-source';
import {DAY_MS} from './pricing-types';

type InventoryRange={fromDate:string;throughDate:string;start:Date;end:Date};
type BookingWindow={earliest:Date;latestEnd:Date};
type Interval={vehicleId:string;start:Date;end:Date;planned?:{start:Date;end:Date};holdId?:string;maintenance?:boolean};
type CarAvailability={vehicleId:string;validFrom:string|null;validUntil:string|null;authorizedFrom?:Date;authorizedUntil?:Date;orderId?:string|null;holdId?:string|null;assignmentChangeId?:string|null;phase?:'PUBLISHED'|'IN_USE'|'RESERVED'};
const startOfDay=(day:string)=>new Date(day+'T00:00:00+08:00');
function inventoryDate(date:string){
 try{calendarDay(date);}
 catch{ensure(false,400,'SCENE_INVENTORY_RANGE','请输入有效的上海业务日期');}
 return startOfDay(date);
}

/** Inclusive Shanghai dates, capped to avoid unbounded catalog or calendar reads. */
export function sceneInventoryRange(now=new Date(),fromDate?:string,throughDate?:string):InventoryRange{
 const today=shanghaiDay(now);
 const from=fromDate??today;
 const start=inventoryDate(from),through=throughDate??shanghaiDay(new Date(+start+29*DAY_MS));
 const end=new Date(+inventoryDate(through)+DAY_MS);
 ensure(from>=today&&+end>+start&&+end-+start<=60*DAY_MS,400,'SCENE_INVENTORY_RANGE','库存查询须从今天起，单次最多查询60天');
 return {fromDate:from,throughDate:through,start,end};
}

const overlaps=(a:Date,b:Date,x:Interval)=>x.start<b&&x.end>a;
function fromServiceDate(value:Date){return startOfDay(value.toISOString().slice(0,10));}
const activeWork=['IN_PROGRESS','WAITING_EXTERNAL','PENDING_ACCEPTANCE'];

/** Read the same allocation facts for the catalog, customer intake and staff quotes. */
export async function readSceneOccupancy(tx:Prisma.TransactionClient,vehicleIds:string[],start:Date,end:Date,ownHoldIds:string[]=[],forecastAsOf?:Date):Promise<Interval[]>{
 if(!vehicleIds.length)return [];
 const from=shanghaiDay(start),last=shanghaiDay(new Date(+end-1));
 const occupiedRange={startDate:{lte:new Date(last)},endDate:{gt:new Date(from)}};
 const [held,segments,stages,scheduled]=await Promise.all([
  tx.vehicleHold.findMany({where:{vehicleId:{in:vehicleIds},status:'HELD',...(ownHoldIds.length?{id:{notIn:ownHoldIds}}:{})},select:{
   id:true,vehicleId:true,kind:true,capacityRole:true,expiresAt:true,scenario:{select:{endAt:true,closedAt:true,confirmedOutboundQuoteId:true}},
  }}),
  tx.luxuryServiceSegment.findMany({where:{vehicleId:{in:vehicleIds},status:{in:['CONFIRMED','ACTIVE','CANCEL_REQUESTED']},order:{status:{notIn:['CANCELLED','COMPLETED']}},startDate:occupiedRange.startDate,endDate:{gte:new Date(from)}},select:{vehicleId:true,startDate:true,endDate:true,...monthlyInventorySelect}}),
  tx.orderServiceStage.findMany({where:{vehicleId:{in:vehicleIds},status:{in:['SCHEDULED','ACTIVE']},order:{status:{notIn:['CANCELLED','COMPLETED']}},...occupiedRange},select:{vehicleId:true,startDate:true,endDate:true}}),
  tx.assetWorkOrder.findMany({where:{vehicleId:{in:vehicleIds},kind:{in:['ACCIDENT_REPAIR','REPAIR','MAINTENANCE']},
   OR:[{status:{in:activeWork}},{status:'PENDING',scheduledAt:{gte:startOfDay(from),lt:new Date(+startOfDay(last)+DAY_MS)}}]},
   select:{vehicleId:true,scheduledAt:true,status:true}}),
 ]);
 return [
  ...held.map(h=>{
   const knownEnd=h.scenario?.endAt;
   const known=forecastAsOf&&h.kind==='LUXURY_SCENE'&&h.capacityRole==='OUTBOUND'&&!h.expiresAt&&h.scenario?.confirmedOutboundQuoteId&&!h.scenario.closedAt&&knownEnd&&knownEnd>forecastAsOf;
   return {vehicleId:h.vehicleId,holdId:h.id,start,end,...(known&&knownEnd?{planned:{start,end:new Date(Math.max(+start,+knownEnd))}}:{})};
  }),
  ...[...segments,...stages].flatMap(s=>{
   const release=scheduledSegmentEnd(s,fromServiceDate(s.endDate));
   return s.vehicleId&&release>start?[{vehicleId:s.vehicleId,start:fromServiceDate(s.startDate),end:release}]:[];
  }),
  ...scheduled.flatMap(s=>{
   if(activeWork.includes(s.status))return [{vehicleId:s.vehicleId,start,end,maintenance:true}];
   if(!s.scheduledAt)return [];
   const day=startOfDay(shanghaiDay(s.scheduledAt));return [{vehicleId:s.vehicleId,start:day,end:new Date(+day+DAY_MS),maintenance:true}];
  }),
 ];
}

// The year view reads the entire fleet. Resolve current listings together
// and match each against its own validated offer before checking authority.
export async function readAnnualCandidates(tx:Prisma.TransactionClient,snapshots:MainCarSnapshot[],range:{fromDate:string;throughDate:string}):Promise<CarAvailability[]>{
 const models=new Map(snapshots.filter(s=>s.stockMode==='MODEL').map(s=>[s.snapshotHash,s]));
 const matched:CarAvailability[]=[];
 for(const s of models.values())matched.push(...await readCandidates(tx,s,range,true));
 snapshots=snapshots.filter(s=>s.stockMode!=='MODEL');
 if(!snapshots.length)return matched;
 const grouped=new Map<string,Map<string,MainCarSnapshot>>();
 for(const s of snapshots){
  const models=grouped.get(s.productVersionId)??new Map<string,MainCarSnapshot>();
  models.set(s.snapshotHash,s);
  grouped.set(s.productVersionId,models);
 }
 const listed={productVersionId:{in:[...grouped.keys()]},active:true,listing:{status:'PUBLISHED',visible:true}} satisfies Prisma.SubscriptionPlanWhereInput;
 const rows=await tx.vehicle.findMany({
  where:{modelDefinitionId:{in:[...new Set(snapshots.flatMap(s=>s.modelDefinitionIds))]},virtualAcceptanceScopeId:null,
   luxurySupply:{isNot:{excluded:true}},catalogPublished:true,status:{in:['PUBLISHED','RESERVED','IN_USE']},operationalRestrictions:{none:{status:'ACTIVE',scopes:{has:'ALLOCATION'}}},
   plans:{some:listed}},
  include:{modelDefinition:true,conditionAssessment:true,assignments:{where:{status:'ACTIVE'},select:{orderId:true,changeId:true},take:2},
   plans:{where:listed,include:{listing:true,productVersion:{include:productVersionInclude}}}},
 });
 const eligible=new Map<string,typeof rows[number]>();
 for(const vehicle of rows){
  if(vehicle.assignments.length>1||vehicle.assignments.some(a=>a.orderId!==vehicle.reservedOrderId))continue;
  for(const plan of vehicle.plans){
   const offers=plan.productVersionId&&grouped.get(plan.productVersionId);
   if(!offers)continue;
   try{
    const {listingId,listingRevision,sourceHash,...product}=listedProductSnapshot({...plan,vehicle});
    const hash=canonicalHash(product);
    if([...offers.values()].some(s=>{
     if(s.productHash!==hash||!s.modelDefinitionIds.includes(vehicle.modelDefinitionId??''))return false;
     const facts=mainCarVehicleFacts(s,vehicle,typeof (s.segmentedPolicy?.scarceVehicle??s.scarceVehicle)!=='boolean');
     return facts.identity&&facts.withinLimits;
    })){
     eligible.set(vehicle.id,vehicle);break;
    }
   }catch(error){if(!(error instanceof HttpException&&[400,403,404,409].includes(error.getStatus())))throw error;}
  }
 }
 const windows=await readLuxuryInventoryWindows(tx,eligible,startOfDay(range.fromDate),new Date(+startOfDay(range.throughDate)+DAY_MS));
 const result:CarAvailability[]=[];
 for(const vehicleId of eligible.keys()){
  const agreement=windows.get(vehicleId);
  if(agreement){
   const term=agreement.luxuryTerm;
   result.push({vehicleId,validFrom:agreement.validFrom,validUntil:agreement.validUntil,
    ...(term?{authorizedFrom:new Date(term.startsAt),authorizedUntil:new Date(term.endsAt)}:{})});
  }
 }
 return [...result,...matched];
}

export async function readCandidates(tx:Prisma.TransactionClient,snapshot:MainCarSnapshot,range:{fromDate:string;throughDate:string},forecast=false):Promise<CarAvailability[]>{
 const vehicles=await tx.vehicle.findMany({
  where:{modelDefinitionId:{in:snapshot.modelDefinitionIds},virtualAcceptanceScopeId:null,luxurySupply:{isNot:{excluded:true}},catalogPublished:true,
   ...(forecast?{status:{in:['PUBLISHED','RESERVED','IN_USE']}}:{status:'PUBLISHED',holdId:null,reservedOrderId:null,assignments:{none:{status:'ACTIVE'}}}),
   operationalRestrictions:{none:{status:'ACTIVE',scopes:{has:'ALLOCATION'}}},
   ...(snapshot.stockMode==='MODEL'?{}:{plans:{some:{productVersionId:snapshot.productVersionId,active:true,listing:{status:'PUBLISHED',visible:true}}}})},
  include:{modelDefinition:true,conditionAssessment:true,assignments:{where:{status:'ACTIVE'},select:{orderId:true,changeId:true},take:2}},
 });
 const links=snapshot.stockMode==='MODEL'?await sceneModelLinks(tx,snapshot,vehicles):undefined;
 const result:CarAvailability[]=[];
 for(const vehicle of vehicles){
  const link=links?.get(vehicle.id);
  if(links&&!link)continue;
  const facts=mainCarVehicleFacts(snapshot,vehicle,typeof (snapshot.segmentedPolicy?.scarceVehicle??snapshot.scarceVehicle)!=='boolean');
  if(!facts.identity||!facts.withinLimits)continue;
  try{
   if(!link||link==='ACTIVE'){
    const plan=await requireMainCarStockPlan(tx,vehicle.id,snapshot.productVersionId);
    await checkMainCarStockPlan(tx,plan.id,snapshot.productHash);
   }
   const agreement=await readLuxuryInventoryWindow(tx,vehicle.id,startOfDay(range.fromDate),new Date(+startOfDay(range.throughDate)+DAY_MS));
   if(agreement){
    const inconsistent=vehicle.assignments.length>1||vehicle.assignments.some(a=>a.orderId!==vehicle.reservedOrderId);
    // Active cars may appear in the forecast only when their allocation pointers agree.
    if(inconsistent||!['PUBLISHED','IN_USE','RESERVED'].includes(vehicle.status))continue;
    const authority=agreement.luxuryTerm?{authorizedFrom:new Date(agreement.luxuryTerm.startsAt),authorizedUntil:new Date(agreement.luxuryTerm.endsAt)}:{};
    const base:CarAvailability={...authority,vehicleId:vehicle.id,validFrom:agreement.validFrom,validUntil:agreement.validUntil,phase:vehicle.status as CarAvailability['phase'],holdId:vehicle.holdId,orderId:vehicle.reservedOrderId,assignmentChangeId:vehicle.assignments[0]?.changeId};
    if(!link)result.push(base);
    else{
     const start=new Date(Math.max(+startOfDay(range.fromDate),base.authorizedFrom?.getTime()??-Infinity,base.validFrom?+startOfDay(base.validFrom):-Infinity));
     const end=new Date(Math.min(+startOfDay(range.throughDate)+DAY_MS,base.authorizedUntil?.getTime()??Infinity,base.validUntil?+startOfDay(base.validUntil)+DAY_MS:Infinity));
     for(const window of await customerInsuranceWindows(tx,vehicle.id,start,end)){
      result.push({...base,authorizedFrom:window.start,authorizedUntil:window.end});
     }
    }
   }
  }catch(error){if(!(error instanceof HttpException&&[400,403,404,409].includes(error.getStatus())))throw error;}
 }
 return result;
}

async function readPlannedReleaseIntervals(tx:Prisma.TransactionClient,candidates:CarAvailability[],range:InventoryRange,occupied:Interval[],now:Date):Promise<Interval[]>{
 const orders=candidates.flatMap(c=>c.orderId?[c.orderId]:[]);
 const keys=candidates.filter(c=>c.orderId).map(c=>c.vehicleId);
 const why={vehicleId:{in:keys},orderId:{in:orders},endDate:{gt:new Date(shanghaiDay(now))},order:{status:{notIn:['CANCELLED','COMPLETED'] as ('CANCELLED'|'COMPLETED')[]}}};
 const select={vehicleId:true,orderId:true,status:true,startDate:true,endDate:true} as const;
 const scheduled=keys.length?await Promise.all([
  tx.luxuryServiceSegment.findMany({where:{...why,status:{in:['ACTIVE','CONFIRMED']},endDate:{gte:new Date(shanghaiDay(now))}},select:{...select,...monthlyInventorySelect}}),
  tx.orderServiceStage.findMany({where:{...why,status:{in:['ACTIVE','SCHEDULED']}},select}),
 ]):[[],[]];
 const sceneAssignmentIds=candidates.flatMap(c=>c.assignmentChangeId?[c.assignmentChangeId]:[]);
 const activeScenes=sceneAssignmentIds.length?await tx.orderChange.findMany({
  where:{id:{in:sceneAssignmentIds},kind:'LUXURY_SCENE',leg:'OUTBOUND',status:'APPLIED',
   scenario:{closedAt:null,confirmedOutboundQuoteId:{not:null},changes:{none:{kind:'LUXURY_SCENE_AMENDMENT',status:{notIn:['REJECTED','CANCELLED']}}}}},
  select:{id:true,orderId:true,targetVehicleId:true,scenario:{select:{endAt:true}}},
 }):[];
 const closed=[];
 for(const candidate of candidates){
  const {vehicleId,phase,orderId,holdId}=candidate;
  const blocked={vehicleId,start:range.start,end:range.end};
  if(holdId&&!occupied.some(row=>row.vehicleId===vehicleId&&row.holdId===holdId))closed.push(blocked);
  if(!orderId&&phase==='PUBLISHED')continue;
  const matching=scheduled.flat().filter(row=>row.vehicleId===vehicleId&&row.orderId===orderId);
  const active=matching.filter(row=>row.status==='ACTIVE'&&fromServiceDate(row.startDate)<=now);
  const reserved=matching.filter(row=>row.status!=='ACTIVE').sort((a,b)=>+a.startDate-+b.startDate);
  const relevant=phase==='IN_USE'?active.length===1?active[0]:undefined:phase==='RESERVED'?reserved[0]:undefined;
  const scene=phase==='IN_USE'?activeScenes.find(x=>x.id===candidate.assignmentChangeId&&x.orderId===orderId&&x.targetVehicleId===vehicleId):undefined;
  const endAt=scene?.scenario?+scene.scenario.endAt:relevant?+scheduledSegmentEnd(relevant,fromServiceDate(relevant.endDate)):0;
  closed.push(endAt>+now?{...blocked,planned:{start:range.start,end:new Date(Math.max(endAt,+range.start))}}:blocked);
 }
 return closed;
}

function fits(c:CarAvailability,start:Date,end:Date,blocked:Map<string,Interval[]>){
 const from=shanghaiDay(start),through=shanghaiDay(new Date(+end-1));
 return start<end&&(!c.authorizedFrom||c.authorizedFrom<=start)&&(!c.authorizedUntil||c.authorizedUntil>=end)&&(!c.validFrom||c.validFrom<=from)&&(!c.validUntil||c.validUntil>=through)&&!(blocked.get(c.vehicleId)||[]).some(row=>overlaps(start,end,row));
}

export function projectSceneInventory(range:InventoryRange,candidates:CarAvailability[],occupied:Interval[],booking?:BookingWindow){
 const days=[];
 const blocked=new Map<string,Interval[]>(),planned=new Map<string,Interval[]>();
 const add=(index:Map<string,Interval[]>,row:Interval)=>{const list=index.get(row.vehicleId)??[];list.push(row);index.set(row.vehicleId,list);};
 for(const row of occupied){
  add(blocked,row);
  const forecast=row.planned?{vehicleId:row.vehicleId,...row.planned}:row;
  if(forecast.start<forecast.end)add(planned,forecast);
 }
 for(let ts=+range.start;ts<+range.end;ts+=DAY_MS){
  const start=new Date(ts),end=new Date(ts+DAY_MS),date=shanghaiDay(start);
  const availableVehicleCount=candidates.filter(c=>fits(c,start,end,blocked)).length;
  const plannedAvailableVehicleCount=candidates.filter(c=>fits(c,start,end,planned)).length;
  days.push({date,availableVehicleCount,plannedAvailableVehicleCount});
 }
 let earliestBookableDate:string|null=null;
 if(booking){
  // Each VIN must cover the full minimum rental. A morning return or an
  // afternoon authority start can make a slot possible before the next midnight.
  const minimum=3*DAY_MS;
  let first=Infinity;
  for(const candidate of candidates){
   let cursor=Math.max(+booking.earliest,+range.start,candidate.validFrom?+startOfDay(candidate.validFrom):-Infinity,
    candidate.authorizedFrom?.getTime()??-Infinity);
   const limit=Math.min(+booking.latestEnd,+range.end,candidate.validUntil?+startOfDay(candidate.validUntil)+DAY_MS:Infinity,
    candidate.authorizedUntil?.getTime()??Infinity);
   if(cursor>=first||cursor+minimum>limit)continue;
   for(const row of [...(blocked.get(candidate.vehicleId)??[])].sort((a,b)=>+a.start-+b.start)){
    if(+row.end<=cursor||row.end<=row.start)continue;
    if(+row.start>=cursor+minimum)break;
    cursor=+row.end;
    if(cursor+minimum>limit||cursor>=first)break;
   }
   if(cursor+minimum<=limit)first=Math.min(first,cursor);
  }
  if(Number.isFinite(first))earliestBookableDate=shanghaiDay(new Date(first));
 }
 return {fromDate:range.fromDate,throughDate:range.throughDate,days,earliestAvailableDate:days.find(d=>d.availableVehicleCount>0)?.date??null,earliestBookableDate};
}

export async function readSceneInventory(tx:Prisma.TransactionClient,snapshot:MainCarSnapshot,range:InventoryRange,booking?:BookingWindow){
 const now=new Date();
 const candidates=await readCandidates(tx,snapshot,range,true);
 const occupied=await readSceneOccupancy(tx,candidates.map(c=>c.vehicleId),range.start,range.end,[],now);
 const plan=await readPlannedReleaseIntervals(tx,candidates,range,occupied,now);
 return projectSceneInventory(range,candidates,[...occupied,...plan],booking);
}

export async function sceneVehiclesForWindow(tx:Prisma.TransactionClient,snapshot:MainCarSnapshot,start:Date,end:Date){
 const fromDate=shanghaiDay(start),throughDate=shanghaiDay(new Date(+end-1));
 const candidates=(await readCandidates(tx,snapshot,{fromDate,throughDate})).filter(c=>fits(c,start,end,new Map()));
 const occupied=await readSceneOccupancy(tx,candidates.map(c=>c.vehicleId),start,end);
 const blocked=new Set(occupied.map(row=>row.vehicleId));
 return [...new Set(candidates.flatMap(c=>blocked.has(c.vehicleId)?[]:[c.vehicleId]))];
}

export async function requireSceneInventory(tx:Prisma.TransactionClient,snapshot:MainCarSnapshot,start:Date,end:Date){
 ensure((await sceneVehiclesForWindow(tx,snapshot,start,end)).length,409,'SCENE_STOCK_UNAVAILABLE','该时间段无可完整履约的场景车辆，请调整日期或车型');
}

export async function requireSceneVehicleWindow(tx:Prisma.TransactionClient,vehicleId:string,start:Date,end:Date,ownHoldIds:string[]=[]){
 ensure(!(await readSceneOccupancy(tx,[vehicleId],start,end,ownHoldIds)).length,409,'SCENE_VEHICLE_UNAVAILABLE','候选车在该时段已有订单、预约或运营排班');
}
