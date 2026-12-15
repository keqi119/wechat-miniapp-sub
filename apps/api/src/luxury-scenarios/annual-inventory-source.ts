import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {archivedRetention} from '../luxury-blindbox/retention-policy';
import {readAnnualOfferSources,type CandidateOffer} from './annual-offer-sources';
import {catalogSnapshot} from '../luxury-maincar/views';
import {shanghaiDay} from '../usage/rules';
import {readAnnualCandidates} from './inventory';
import {DAY_MS} from './pricing-types';
import {readAnnualBlindBoxHolds} from './annual-inventory-blindbox';
import {inventoryCalendarRange,businessMidnight,projectAnnualVehicle,serviceMidnight,type AnnualInventoryRange,type AssetCustody,type InventoryFact,type InventoryWindow} from './annual-inventory';
import {monthlyInventorySelect,scheduledSegmentEnd} from '../luxury-subscription/monthly-source';

const luxuryKinds=['LUXURY_MAINCAR','LUXURY_LEGACY'];
const pendingStates=['DRAFT','AWAITING_CONFIRMATION','AWAITING_SIGNATURE'] as const;
const maintenanceStates=['IN_PROGRESS','WAITING_EXTERNAL','PENDING_ACCEPTANCE'];
const plannedUsage={vehicleId:true,orderId:true,status:true,startDate:true,endDate:true} as const;
async function availableWindows(tx:Prisma.TransactionClient,rows:CandidateOffer[],range:AnnualInventoryRange,now:Date){
 const result=new Map<string,InventoryWindow[]>();
 if(now>=range.end)return result;
 const fromDate=shanghaiDay(new Date(Math.max(+now,+range.start))),throughDate=shanghaiDay(new Date(+range.end-1));
 const latest=new Map<string,CandidateOffer>();
 for(const row of rows)if(!latest.has(row.offerId))latest.set(row.offerId,row);
 const ready=await readAnnualOfferSources(tx,[...latest.values()]);
 const candidates=await readAnnualCandidates(tx,[...ready.values()],{fromDate,throughDate});
 for(const {vehicleId,validFrom,validUntil,authorizedFrom,authorizedUntil} of candidates){
  const list=result.get(vehicleId)??[];
  list.push({start:authorizedFrom??(validFrom?businessMidnight(validFrom):range.start),end:authorizedUntil??(validUntil?new Date(+businessMidnight(validUntil)+DAY_MS):range.end)});
  result.set(vehicleId,list);
 }
 return result;
}

async function readPendingBookings(tx:Prisma.TransactionClient,range:AnnualInventoryRange){
 const outbound={kind:'LUXURY_SCENE',leg:'OUTBOUND',status:{in:[...pendingStates]}};
 const rows=await tx.luxuryScenarioBooking.findMany({
  where:{reason:'CUSTOMER_SCENE',closedAt:null,order:{businessKind:'LUXURY_MAINCAR',originAppId:luxuryAppId,status:{notIn:['COMPLETED','CANCELLED']}},
   startAt:{lt:range.end},endAt:{gt:range.start},changes:{some:outbound}},
  orderBy:[{startAt:'asc'},{id:'asc'}],
  select:{id:true,startAt:true,endAt:true,mainCarSnapshotJson:true,sceneOfferVersion:{select:{title:true,modelDefinitionIds:true}},
   changes:{where:outbound,select:{status:true},take:1}},
 });
 return rows.flatMap(({id,startAt,endAt,mainCarSnapshotJson,sceneOfferVersion,changes})=>{
  const scope=mainCarSnapshotJson&&typeof mainCarSnapshotJson==='object'&&!Array.isArray(mainCarSnapshotJson)?mainCarSnapshotJson.sceneModelDefinitionIds:undefined;
  const modelDefinitionIds=scope===undefined?sceneOfferVersion.modelDefinitionIds:
   Array.isArray(scope)?sceneOfferVersion.modelDefinitionIds.filter(modelId=>scope.includes(modelId)):[];
  if(!changes[0]||!modelDefinitionIds.length)return [];
  return [{scenarioId:id,startAt:startAt.toISOString(),endAt:endAt.toISOString(),title:sceneOfferVersion.title,modelDefinitionIds,status:changes[0].status}];
 });
}

type UseKind='MAINCAR'|'ELECTRIC'|'SCENE'|'DRAW'|'OCCUPIED';
type ScheduleFact=InventoryFact&{kind?:UseKind|'MAINTENANCE'|'RESTRICTED'};
type ScheduleCustody=AssetCustody&{kind?:UseKind};
function assignmentKind(kind?:string|null):UseKind{
 if(kind==='LUXURY_MAINCAR'||kind==='LUXURY_LEGACY')return 'MAINCAR';
 if(kind==='LUXURY_BLIND_BOX')return 'DRAW';
 if(kind==='STANDARD_SUBSCRIPTION')return 'ELECTRIC';
 return 'OCCUPIED';
}
async function readVehicleActivity(tx:Prisma.TransactionClient,ids:string[],range:AnnualInventoryRange,now:Date,
 blindBoxHolds:Awaited<ReturnType<typeof readAnnualBlindBoxHolds>>){
 const vehicleId={in:ids};
 const calendarOverlap={startDate:{lt:new Date(shanghaiDay(range.end))},endDate:{gt:new Date(shanghaiDay(range.start))}};
 const liveOrder={status:{notIn:['COMPLETED','CANCELLED'] as ('COMPLETED'|'CANCELLED')[]}};
 const [assignments,segments,stages,holds,workOrders,restrictions]=await Promise.all([
  tx.vehicleAssignment.findMany({
   where:{vehicleId,startAt:{lt:range.end},OR:[{status:'ACTIVE'},{status:'CLOSED',endAt:{gt:range.start}}]},
   select:{vehicleId:true,orderId:true,startAt:true,endAt:true,status:true,changeId:true,order:{select:{businessKind:true}},
    blindBoxCustodies:{select:{id:true,customerId:true,deliveredAt:true,returnedAt:true,rotationDueAt:true,segmentEndAt:true}}},
  }),
  tx.luxuryServiceSegment.findMany({
   where:{vehicleId,order:liveOrder,OR:[{status:'ACTIVE'},{status:{in:['CONFIRMED','CANCEL_REQUESTED']},...calendarOverlap}]},select:{...plannedUsage,...monthlyInventorySelect},
  }),
  tx.orderServiceStage.findMany({
   where:{vehicleId,order:liveOrder,OR:[{status:'ACTIVE'},{status:'SCHEDULED',...calendarOverlap}]},select:plannedUsage,
  }),
  tx.vehicleHold.findMany({
   where:{vehicleId,status:'HELD',createdAt:{lt:range.end}},
   select:{id:true,vehicleId:true,createdAt:true,capacityRole:true,scenarioId:true,
    scenario:{select:{startAt:true,endAt:true,closedAt:true,confirmedOutboundQuoteId:true}}},
  }),
  tx.assetWorkOrder.findMany({
   where:{vehicleId,kind:{in:['ACCIDENT_REPAIR','REPAIR','MAINTENANCE']},OR:[
    {status:{in:maintenanceStates},occurredAt:{lt:range.end}},
    {status:'PENDING',scheduledAt:{gte:range.start,lt:range.end}},
   ]},select:{vehicleId:true,occurredAt:true,scheduledAt:true,status:true},
  }),
  tx.vehicleOperationalRestriction.findMany({
   where:{vehicleId,scopes:{has:'ALLOCATION'},createdAt:{lt:range.end},OR:[{status:'ACTIVE'},{releasedAt:{gt:range.start}}]},
   select:{vehicleId:true,createdAt:true,status:true,releasedAt:true},
  }),
 ]);
 const changeIds=[...new Set(assignments.flatMap(row=>row.changeId?[row.changeId]:[]))];
 const changes=changeIds.length?await tx.orderChange.findMany({
  where:{id:{in:changeIds},kind:'LUXURY_SCENE',leg:'OUTBOUND'},
  select:{id:true,scenario:{select:{id:true,endAt:true,closedAt:true,confirmedOutboundQuoteId:true,
   changes:{where:{kind:'LUXURY_SCENE_AMENDMENT',status:{notIn:['CANCELLED','REJECTED']}},select:{id:true},take:1}}}},
 }):[];
 const scenes=new Map(changes.flatMap(change=>change.scenario?[[change.id,change.scenario] as const]:[]));
 // Match a B04 only to its own open custody. A later delivery of the same VIN has an independent clock.
 const openCustodies=assignments.flatMap(a=>{
  const box=a.blindBoxCustodies?.[0];
  return box&&!box.returnedAt&&a.status==='ACTIVE'&&!a.endAt?
   [{custodyId:box.id,orderId:a.orderId,vehicleId:a.vehicleId,customerId:box.customerId}]:[];
 });
 const retentions=openCustodies.length?await tx.luxuryBlindBoxRetention.groupBy({
  by:['custodyId'],where:{...archivedRetention,OR:openCustodies},_max:{endsAt:true},
 }):[];
 const retainedUntil=new Map(retentions.map(row=>[row.custodyId,row._max.endsAt]));

 const facts=new Map<string,ScheduleFact[]>();
 const custody=new Map<string,ScheduleCustody>();
 const add=(id:string,fact:ScheduleFact)=>{
  const group=facts.get(id)??[];
  group.push(fact);
  facts.set(id,group);
 };
 const planned=[...segments,...stages];
 for(const row of planned){
  if(row.vehicleId&&row.status!=='ACTIVE')add(row.vehicleId,{start:serviceMidnight(row.startDate),end:serviceMidnight(row.endDate),status:'BOOKED'});
 }
 for(const assignment of assignments){
  const id=assignment.vehicleId,scene=assignment.changeId?scenes.get(assignment.changeId):undefined;
  const kind=scene?'SCENE':assignmentKind(assignment.order?.businessKind);
  const box=assignment.blindBoxCustodies?.[0];
  if(box?.returnedAt){
   add(id,{start:box.deliveredAt,end:box.returnedAt,status:'IN_USE',kind:'DRAW'});
   continue;
  }
  if(assignment.endAt){
   add(id,{start:assignment.startAt,end:assignment.endAt,status:'IN_USE',kind,scenarioId:scene?.id});
   continue;
  }
  if(assignment.status!=='ACTIVE')continue;
  const active=planned.filter(row=>row.vehicleId===id&&row.orderId===assignment.orderId&&row.status==='ACTIVE'&&serviceMidnight(row.startDate)<=now);
  // A changed scene's date must come from its current agreement. When unavailable, show current custody only.
  const distinctEnds=[...new Set(active.map(row=>+scheduledSegmentEnd(row,serviceMidnight(row.endDate))))];
  const mainRelease=distinctEnds.length===1?new Date(distinctEnds[0]):null;
  const sceneRelease=scene&&!scene.closedAt&&scene.confirmedOutboundQuoteId&&!scene.changes.length?scene.endAt:null;
  const retentionEnd=box&&retainedUntil.get(box.id);
  const boxRelease=box&&new Date(Math.min(+box.segmentEndAt,Math.max(+box.rotationDueAt,+(retentionEnd??box.rotationDueAt))));
  const previous=custody.get(id);
  custody.set(id,{
   kind:previous?'OCCUPIED':box?'DRAW':kind,
   since:previous&&previous.since<assignment.startAt?previous.since:assignment.startAt,
   status:'IN_USE',
   expectedRelease:previous?null:box?boxRelease:scene?sceneRelease:mainRelease,
   scenarioId:previous?undefined:scene?.id,
  });
 }
 for(const hold of holds){
  const scenarioId=hold.scenarioId??undefined;
  const scenario=hold.scenario;
  const box=blindBoxHolds.get(hold.id)?.details;
  if(box?.cycle){
   add(hold.vehicleId,{start:new Date(box.startsAt),end:new Date(box.endsAt),status:box.stage==='CONFIRMED'?'BOOKED':'HELD'});
  }else add(hold.vehicleId,{start:hold.createdAt,end:range.end,status:'HELD',scenarioId});
  if(scenario?.confirmedOutboundQuoteId&&!scenario.closedAt&&hold.capacityRole==='OUTBOUND'){
   add(hold.vehicleId,{start:scenario.startAt,end:scenario.endAt,status:'BOOKED',scenarioId});
  }
 }
 for(const work of workOrders){
  const day=work.scheduledAt&&businessMidnight(shanghaiDay(work.scheduledAt));
  if(work.status==='PENDING'&&day)add(work.vehicleId,{kind:'MAINTENANCE',start:day,end:new Date(+day+DAY_MS),status:'UNAVAILABLE'});
  if(maintenanceStates.includes(work.status))add(work.vehicleId,{kind:'MAINTENANCE',start:work.occurredAt,end:range.end,status:'UNAVAILABLE'});
 }
 for(const restriction of restrictions){
  add(restriction.vehicleId,{kind:'RESTRICTED',start:restriction.createdAt,end:restriction.releasedAt??range.end,status:'UNAVAILABLE'});
 }
 return {facts,custody,actualHoldIds:new Set(holds.map(h=>h.id))};
}

export async function readSingleVehicleActivity(tx:Prisma.TransactionClient,id:string,range:AnnualInventoryRange,now:Date){
 const draws=await readAnnualBlindBoxHolds(tx,range.end,now,id);
 return readVehicleActivity(tx,[id],range,now,draws);
}

export async function readAnnualInventory(tx:Prisma.TransactionClient,raw:unknown,now=new Date()){
 const {range,throughDate}=inventoryCalendarRange(raw);
 const [offers,blindBoxHolds]=await Promise.all([
  tx.mainCarOfferVersion.findMany({where:{status:'PUBLISHED'},orderBy:[{offerId:'asc'},{version:'desc'}]}),
  readAnnualBlindBoxHolds(tx,range.end,now),
 ]);
 const acceptedModels=[...new Set(offers.flatMap(row=>catalogSnapshot(row)?.sceneModelDefinitionIds??[]))];
 const [assets,pendingBookings]=await Promise.all([
  tx.vehicle.findMany({
   where:{virtualAcceptanceScopeId:null,createdAt:{lt:range.end},OR:[
    {id:{in:[...new Set(offers.flatMap(offer=>offer.vehicleIds))]}},
    {modelDefinition:{luxuryPricingProduct:{isNot:null}}},
    {modelDefinitionId:{in:acceptedModels}},
    {plans:{some:{productVersion:{businessKind:{in:luxuryKinds}}}}},
    {assignments:{some:{order:{businessKind:{in:[...luxuryKinds,'LUXURY_BLIND_BOX']}}}}},
    ...(blindBoxHolds.size?[{holdId:{in:[...blindBoxHolds.keys()]}}]:[]),
   ]},orderBy:[{plateNumber:'asc'},{title:'asc'},{id:'asc'}],
   select:{id:true,plateNumber:true,title:true,modelDefinitionId:true,createdAt:true,status:true,holdId:true,reservedOrderId:true,
    modelDefinition:{select:{brand:true,name:true,modelYear:true}}},
  }),
  readPendingBookings(tx,range),
 ]);
 const meta={year:range.year,...(throughDate?{throughDate}:{}),asOf:now.toISOString(),bookingEnabled:process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true',pendingBookings};
 if(!assets.length)return {...meta,vehicles:[]};
 const [windows,{facts,custody,actualHoldIds}]=await Promise.all([
  availableWindows(tx,offers,range,now),
  readVehicleActivity(tx,assets.map(asset=>asset.id),range,now,blindBoxHolds),
 ]);
 const vehicles=assets.map(({id,plateNumber,title,modelDefinitionId,createdAt,status,holdId,reservedOrderId,modelDefinition})=>{
  const intervals=facts.get(id)??[];
  let current=custody.get(id);
  if(status==='IN_USE'&&!current)current={since:now,status:'IN_USE'};
  if(status==='RESERVED'||reservedOrderId&&status!=='IN_USE'||holdId&&!actualHoldIds.has(holdId)){
   intervals.push({start:now,end:range.end,status:'HELD'});
  }
  const modelLabel=modelDefinition?[modelDefinition.brand,modelDefinition.name,modelDefinition.modelYear&&modelDefinition.modelYear+'款'].filter(Boolean).join(' '):undefined;
  const blindBox=holdId?blindBoxHolds.get(holdId):undefined;
  const blindBoxHold=blindBox?.vehicleId===id?blindBox.details:undefined;
  const row=projectAnnualVehicle(range,now,{vehicleId:id,plateNumber,title,modelDefinitionId,createdAt,modelLabel},windows.get(id)??[],intervals,current);
  return {...row,...(blindBoxHold?{blindBoxHold}:{})};
 });
 return {...meta,vehicles};
}
