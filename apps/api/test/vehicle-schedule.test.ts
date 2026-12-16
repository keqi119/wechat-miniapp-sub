import test from 'node:test';
import assert from 'node:assert/strict';
import {readVehicleSchedule} from '../src/vehicles/schedule';
import {LuxuryAnnualInventoryController} from '../src/luxury-scenarios/annual-inventory.controller';
const now=new Date('2026-12-15T10:00:00+08:00');
const day=(v:number)=>new Date('2026-12-'+String(v).padStart(2,'0')+'T00:00:00+08:00');
const admin={id:'operator',role:'OPERATIONS',authVersion:2} as const;
function fixture(){
 const car:any={id:'car',status:'PUBLISHED',revision:9,catalogPublished:true,powertrainType:'PURE_ELECTRIC',modelDefinitionId:'model',
  year:2021,createdAt:day(1),holdId:null,reservedOrderId:null,listings:[],virtualAcceptanceScopeId:null};
 const staff:any={...admin,active:true};
 const calls:string[]=[];
 const rows:Record<string,any[]>={};
 const tx:any={adminUser:{findUnique:async()=>staff},vehicle:{findUnique:async({where}:any)=>{calls.push('vehicle');return where.id==='car'?car:null;}}};
 for(const k of ['vehicleAssignment','luxuryServiceSegment','orderServiceStage','vehicleHold','assetWorkOrder','vehicleOperationalRestriction','orderChange','mainCarOfferVersion','luxuryBlindBoxPackageVersion','luxuryBlindBoxCustody','luxuryBlindBoxAllocation','luxuryBlindBoxReservation']){
  rows[k]=[];tx[k]={findMany:async(args:any)=>{calls.push(k);if(k==='vehicleHold'||k==='vehicleAssignment'){
   const ids=args.where.vehicleId;
   assert.ok(ids==='car'||JSON.stringify(ids)==='{"in":["car"]}',k+' must be scoped to the requested vehicle');
  }return rows[k];}};
 }
 tx.luxuryBlindBoxRetention={groupBy:async()=>[]};
 const read=(year='2026')=>readVehicleSchedule(tx,admin,'car',{year},now);
 return {tx,staff,car,rows,calls,read};
}
test('schedule rechecks access, real asset and strict year before loading activity',async()=>{
 const {staff,car,read,calls,tx}=fixture();
 const controller=new LuxuryAnnualInventoryController({serial:(fn:any)=>fn(tx)} as any);
 await assert.rejects(async()=>controller.schedule('car',{admin:{...admin,authVersion:1}},{year:'2026'}));
 staff.active=false;await assert.rejects(read);staff.active=true;
 await assert.rejects(async()=>readVehicleSchedule(tx,admin,'car',{year:'2026',vehicleId:'other'},now));
 await assert.rejects(read('26'));
 await assert.rejects(async()=>readVehicleSchedule(tx,admin,'other',{year:2026},now));
 car.virtualAcceptanceScopeId='isolated';await assert.rejects(read);
 assert.equal(calls.includes('vehicleAssignment'),false);
});
test('actual custody stays in use, a projected release never makes a vehicle deliverable and DTO contains no source details',async()=>{
 const {car,rows,read}=fixture();
 car.status='IN_USE';
 rows.vehicleAssignment.push({status:'ACTIVE',startAt:day(10),vehicleId:car.id,orderId:'private-key',order:{businessKind:'LUXURY_MAINCAR'}});
 rows.luxuryServiceSegment.push({vehicleId:car.id,orderId:'private-key',status:'ACTIVE',startDate:new Date('2026-12-10'),endDate:new Date('2026-12-20')});
 const r=await read();
 assert.equal(r.vehicleId,'car');assert.equal(r.revision,9);assert.equal(r.year,2026);
 assert.deepEqual(r.current,['MAINCAR']);
 assert.ok(r.intervals.some(x=>x.kind==='MAINCAR'&&x.endAt===day(20).toISOString()));
 assert.ok(r.intervals.some(x=>x.kind==='PROJECTED'&&x.startAt===day(20).toISOString()));
 assert.doesNotMatch(JSON.stringify(r),/private-key|orderId|customer|scenarioId|registration|amount|snapshot/i);
});
test('separate assignment, draw custody, confirmed scene, maintenance and supply restrictions share one calendar',async()=>{
 const {rows,car,read}=fixture();
 const closed={vehicleId:'car',orderId:'secret',status:'CLOSED',order:{businessKind:'STANDARD_SUBSCRIPTION'},startAt:day(1),endAt:day(3)};
 rows.vehicleAssignment.push(closed,{...closed,startAt:day(3),endAt:day(5),blindBoxCustodies:[{id:'box',deliveredAt:day(3),returnedAt:day(5)}]},
  {...closed,changeId:'chg',startAt:day(5),endAt:day(8)});
 rows.orderChange.push({id:'chg',scenario:{id:'secret-scene',changes:[]}});
 rows.orderServiceStage.push({vehicleId:'car',status:'SCHEDULED',startDate:new Date('2026-12-19'),endDate:new Date('2026-12-22')});
 rows.assetWorkOrder.push({vehicleId:'car',status:'PENDING',scheduledAt:day(17)});
 rows.vehicleOperationalRestriction.push({vehicleId:'car',status:'ACTIVE',createdAt:day(15)});
 car.catalogPublished=false;
 const r=await read();
 for(const name of ['ELECTRIC','DRAW','SCENE','BOOKED','MAINTENANCE','RESTRICTED','DISABLED'])assert.ok(r.intervals.some(i=>i.kind===name),name);
 assert.equal(r.intervals.find(i=>i.kind==='MAINTENANCE')?.endAt,day(18).toISOString());
 assert.deepEqual(new Set(r.current),new Set(['RESTRICTED','DISABLED']));
 assert.doesNotMatch(JSON.stringify(r),/secret/);
});
test('half-open boundaries, Shanghai local year, unknown histories and unresolved reservations fail closed',async()=>{
 const {car,rows,read}=fixture();
 rows.vehicleAssignment.push({vehicleId:'car',status:'CLOSED',startAt:day(13),endAt:now,order:{businessKind:'STANDARD_SUBSCRIPTION'}});
 const empty=await read();assert.deepEqual(empty.current,[]);assert.ok(empty.intervals.some(i=>i.kind==='UNKNOWN'));
 car.status='RESERVED';car.reservedOrderId='secret';assert.deepEqual((await read()).current,['HELD']);
 const next=await read('2027');
 assert.ok(next.intervals.every(i=>i.startAt>='2026-12-31T16:00:00.000Z'&&i.endAt<='2027-12-31T16:00:00.000Z'));
 assert.ok(next.intervals.some(i=>i.kind==='HELD'));
 car.status='IN_USE';car.reservedOrderId=null;assert.deepEqual((await read()).current,['OCCUPIED']);
});

test('membership uses the current model powertrain and never implies that a published plan is a live offer',async()=>{
 const {car,rows,read,staff,tx}=fixture();
 car.listings=['STANDARD_SUBSCRIPTION','LUXURY_MAINCAR'].map(businessKind=>({productVersion:{status:'PUBLISHED',businessKind}}));
 car.modelDefinition={powertrainType:'FUEL',modelYear:2021};
 const result=await read();assert.equal(result.membership?.electric,false);assert.equal(result.membership?.mainPlan,true);
 assert.equal(result.membership?.main,false);car.modelDefinition.powertrainType='RANGE_EXTENDED';
 assert.equal((await read()).membership?.electric,true);
 rows.luxuryBlindBoxPackageVersion.push({packageKey:'BUSINESS',version:2,status:'PUBLISHED',snapshot:{name:'unverified'}});
 const incomplete=await read();assert.equal(incomplete.membership?.unverified,true);assert.deepEqual(incomplete.membership?.pools,[]);
 rows.luxuryBlindBoxPackageVersion.unshift({packageKey:'BUSINESS',version:3,status:'SUSPENDED'});
 const paused=await read();assert.equal(paused.membership?.unverified,false);assert.deepEqual(paused.membership?.pools,[]);
 staff.role='SUPPORT';
 const view=await readVehicleSchedule(tx,{...admin,role:'SUPPORT'},car.id,{year:'2026'},now);
 assert.equal(view.shared,null);assert.equal(view.membership,null);
});
