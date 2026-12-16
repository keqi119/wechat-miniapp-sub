import {effectiveVehiclePowertrain} from './powertrain';
import type {Prisma} from '@prisma/client';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {annualInventoryRange,businessMidnight} from '../luxury-scenarios/annual-inventory';
import {readSingleVehicleActivity} from '../luxury-scenarios/annual-inventory-source';
import {parseBlindBoxPackageSnapshot} from '../luxury-blindbox/package-policy';
import {catalogSnapshot} from '../luxury-maincar/views';
import {shanghaiDay} from '../usage/rules';

type Kind='MAINCAR'|'DRAW'|'SCENE'|'ELECTRIC'|'OCCUPIED'|'BOOKED'|'HELD'|'MAINTENANCE'|'RESTRICTED'|'DISABLED'|'EXCLUDED'|'PROJECTED'|'UNKNOWN';
type Interval={kind:Kind;startAt:string;endAt:string};
const selectCar={
 id:true,revision:true,createdAt:true,status:true,catalogPublished:true,virtualAcceptanceScopeId:true,luxurySupply:{select:{excluded:true}},
 year:true,modelDefinitionId:true,modelDefinition:{select:{modelYear:true,powertrainType:true}},powertrainType:true,
 holdId:true,reservedOrderId:true,
 listings:{where:{status:'PUBLISHED'},select:{productVersion:{select:{businessKind:true,status:true}}}},
} as const;
type Car=Prisma.VehicleGetPayload<{select:typeof selectCar}>;
async function vehicleMembership(tx:Prisma.TransactionClient,car:Car){
 const model=car.modelDefinitionId,year=car.modelDefinition?.modelYear??car.year;
 const enabled=car.listings.filter(x=>x.productVersion.status==='PUBLISHED');
 const power=effectiveVehiclePowertrain(car);
 const electric=(power==='PURE_ELECTRIC'||power==='RANGE_EXTENDED')
  &&enabled.some(x=>x.productVersion.businessKind==='STANDARD_SUBSCRIPTION');
 const mainPlan=enabled.some(x=>x.productVersion.businessKind==='LUXURY_MAINCAR');
 const [offers,packages]=await Promise.all([
  tx.mainCarOfferVersion.findMany({where:{status:'PUBLISHED'},orderBy:[{offerId:'asc'},{version:'desc'}],
   select:{id:true,offerId:true,version:true,vehicleIds:true,snapshot:true,productVersion:{select:{status:true}}}}),
  tx.luxuryBlindBoxPackageVersion.findMany({where:{publishedAt:{not:null}},orderBy:[{packageKey:'asc'},{version:'desc'}],
   select:{packageKey:true,version:true,status:true,snapshot:true,snapshotHash:true}}),
 ]);
 let scene=false,main=false,modelScope=false,unverified=false;
 const seen=new Set<string>();
 for(const row of offers){
  if(seen.has(row.offerId))continue;
  seen.add(row.offerId);
  const snap=catalogSnapshot(row);
  if(!snap){unverified=true;continue;}
  if(row.vehicleIds.includes(car.id))main=true;
  // A matching model is not proof of availability. Keep the signed scope,
  // manual assignment, and current restrictions distinct in the operator view.
  if(snap.stockMode==='MODEL'&&row.productVersion.status==='PUBLISHED'&&model&&year!=null&&
     year>=snap.yearMin&&year<=snap.yearMax&&snap.modelDefinitionIds.includes(model)&&
     snap.models.some(m=>m.id===model&&m.modelYear===year))modelScope=true;
  if(model&&snap.sceneModelDefinitionIds?.includes(model))scene=true;
 }
 const pools:{name:string;random:boolean;designated:boolean}[]=[];
 const keys=new Set<string>();
 for(const row of packages){
  if(keys.has(row.packageKey))continue;
  keys.add(row.packageKey);
  if(row.status!=='PUBLISHED')continue;
  try{
   const snap=parseBlindBoxPackageSnapshot(row.snapshot);
   if(snap.packageKey!==row.packageKey||snap.version!==row.version||snap.snapshotHash!==row.snapshotHash){unverified=true;continue;}
   const matches=(entry:{modelId:string;year:number})=>entry.modelId===model&&entry.year===year;
   const random=snap.poolMappings.some(matches),designated=snap.designatedScope.some(matches);
   if(random||designated)pools.push({name:snap.name,random,designated});
  }catch{unverified=true;}
 }
 return {electric,mainPlan,main,modelScope,scene,pools,unverified};
}

export async function readVehicleSchedule(tx:Prisma.TransactionClient,actor:StaffActor,id:string,query:unknown,now=new Date()){
 const currentStaff=await requireCurrentStaff(tx,actor,'vehicles',false);
 const range=annualInventoryRange(query);
 const car=await tx.vehicle.findUnique({where:{id},select:selectCar});
 ensure(car&&car.id===id&&!car.virtualAcceptanceScopeId,404,'NOT_FOUND','未找到该车辆的档期');
 const [activity,membership]=await Promise.all([
  readSingleVehicleActivity(tx,id,range,now),
  ['ADMIN','OPERATIONS'].includes(currentStaff.role)?vehicleMembership(tx,car):null,
 ]);
 const intervals:Interval[]=[];
 const add=(kind:Kind,start:Date,end:Date)=>{
  const left=Math.max(+range.start,+start),right=Math.min(+range.end,+end);
  if(left<right)intervals.push({kind,startAt:new Date(left).toISOString(),endAt:new Date(right).toISOString()});
 };
 // Current on-sale state cannot establish that a historical gap was free.
 add('UNKNOWN',range.start,new Date(Math.max(+car.createdAt,+businessMidnight(shanghaiDay(now)))));
 if(membership&&car.luxurySupply?.excluded)add('EXCLUDED',now,range.end);
 if(!car.catalogPublished||car.status==='DRAFT'||car.status==='UNPUBLISHED')add('DISABLED',now,range.end);
 for(const row of activity.facts.get(id)??[]){
  const kind=row.kind??(row.status==='BOOKED'?'BOOKED':row.status==='HELD'?'HELD':'OCCUPIED');
  add(kind,row.start,row.end);
 }
 const held=activity.custody.get(id);
 if(held){
  const end=held.expectedRelease&&+held.expectedRelease>Math.max(+held.since,+now)?held.expectedRelease:null;
  add(held.kind??'OCCUPIED',held.since,end??range.end);
  if(end)add('PROJECTED',end,range.end);
 }else if(car.status==='IN_USE')add('OCCUPIED',now,range.end);
 if(car.status==='RESERVED'||car.reservedOrderId&&car.status!=='IN_USE'||car.holdId&&!activity.actualHoldIds.has(car.holdId))
  add('HELD',now,range.end);
 intervals.sort((a,b)=>a.startAt.localeCompare(b.startAt)||a.endAt.localeCompare(b.endAt)||a.kind.localeCompare(b.kind));
 const asOf=now.toISOString();
 const current=range.start<=now&&now<range.end?
  [...new Set(intervals.filter(i=>i.startAt<=asOf&&asOf<i.endAt).map(i=>i.kind))]:null;
 return {vehicleId:id,revision:car.revision,year:range.year,asOf,current,intervals,
  shared:membership?car.catalogPublished:null,membership};
}
