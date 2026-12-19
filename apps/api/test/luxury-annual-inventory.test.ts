import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import {PATH_METADATA} from '@nestjs/common/constants';
import {LuxuryAnnualInventoryController} from '../src/luxury-scenarios/annual-inventory.controller';
import {readAnnualInventory} from '../src/luxury-scenarios/annual-inventory-source';
import {annualInventoryRange, projectAnnualVehicle} from '../src/luxury-scenarios/annual-inventory';
import {luxuryAppId} from '../src/business-scope/policy';
import {custodyRotationView} from '../src/luxury-blindbox/retention-policy';

const local=(day:string)=>new Date(day+'T00:00:00+08:00');
const asset={vehicleId:'actual-car',plateNumber:'沪TEST02',title:'合成车辆',modelDefinitionId:'model-2018',createdAt:local('2025-01-01')};
const dayAt=(s:string)=>local(s).toISOString();
const range=()=>annualInventoryRange({year:'2026'});
const coverage=[{start:local('2026-01-01'),end:local('2027-01-01')}];
const known=<T extends {status:string}>(intervals:T[])=>intervals.filter(interval=>interval.status!=='UNKNOWN');

test('calendar uses the full Shanghai business year and rejects malformed year queries',()=>{
 const result=annualInventoryRange({year:'2028'});
 assert.equal(result.start.toISOString(),'2027-12-31T16:00:00.000Z');
 assert.equal(result.end.toISOString(),'2028-12-31T16:00:00.000Z');
 assert.equal((+result.end-+result.start)/86_400_000,366);
 assert.throws(()=>annualInventoryRange({year:'2028.0'}));
 assert.throws(()=>annualInventoryRange({year:'2028',orderId:'irrelevant'}));
});

test('future release is only a projection, and overdue active custody never becomes available',()=>{
 const now=local('2026-12-03'),r=range();
 const custody={status:'IN_USE' as const,since:local('2026-11-23'),expectedRelease:local('2026-12-16'),scenarioId:'booking'};
 const projected=projectAnnualVehicle(r,now,asset,coverage,[],custody);
 assert.deepEqual(known(projected.intervals),[
  {startAt:dayAt('2026-11-23'),endAt:dayAt('2026-12-16'),status:'IN_USE',scenarioId:'booking'},
  {startAt:dayAt('2026-12-16'),endAt:dayAt('2027-01-01'),status:'PROJECTED_FREE'},
 ]);
 const overdue=projectAnnualVehicle(r,local('2026-12-17'),asset,coverage,[],custody);
 assert.deepEqual(known(overdue.intervals),[
  {startAt:dayAt('2026-11-23'),endAt:dayAt('2027-01-01'),status:'IN_USE',scenarioId:'booking'},
 ]);
 const released=projectAnnualVehicle(r,local('2026-12-17'),asset,coverage,[
  {start:custody.since,end:custody.expectedRelease,status:'IN_USE',scenarioId:'booking'},
 ]);
 assert.deepEqual(known(released.intervals),known(projected.intervals).slice(0,1));
});

test('history without a verified occupancy interval is distinguished from available vehicle stock',()=>{
 const r=range(),now=new Date('2026-12-03T12:00:00+08:00');
 const row=projectAnnualVehicle(r,now,asset,coverage,[]);
 assert.deepEqual(row.intervals,[{startAt:dayAt('2026-01-01'),endAt:dayAt('2026-12-03'),status:'UNKNOWN'}]);
});

test('cooperation windows cover valid days only and recorded bookings or holds keep their status',()=>{
 const r=range(),now=local('2026-12-01');
 const result=projectAnnualVehicle(r,now,asset,[{start:local('2026-12-08'),end:local('2026-12-22')}],[
  {start:local('2026-12-09'),end:local('2026-12-11'),status:'HELD',scenarioId:'pending'},
  {start:local('2026-12-12'),end:local('2026-12-16'),status:'BOOKED',scenarioId:'confirmed'},
 ]);
 assert.deepEqual(known(result.intervals),[
  {startAt:dayAt('2026-12-01'),endAt:dayAt('2026-12-08'),status:'UNAVAILABLE'},
  {startAt:dayAt('2026-12-09'),endAt:dayAt('2026-12-11'),status:'HELD',scenarioId:'pending'},
  {startAt:dayAt('2026-12-12'),endAt:dayAt('2026-12-16'),status:'BOOKED',scenarioId:'confirmed'},
  {startAt:dayAt('2026-12-22'),endAt:dayAt('2027-01-01'),status:'UNAVAILABLE'},
 ]);
});

test('annual endpoint rejects expired and forbidden staff before reading any inventory rows',async()=>{
 const actor={id:'ops',role:'OPERATIONS',authVersion:2,active:true};
 const session={id:'session',adminId:actor.id,authVersion:2,expiresAt:new Date('2099-01-01')};
 let inventoryReads=0;
 const tx={adminUser:{findUnique:async()=>actor},adminSession:{findUnique:async()=>session},mainCarOfferVersion:{findMany:async()=>{inventoryReads++;return [];}}};
 const controller=new LuxuryAnnualInventoryController({serial:async(fn:any)=>fn(tx)} as any);
 assert.equal(Reflect.getMetadata(PATH_METADATA,controller.inventory),'admin/luxury/inventory');
 assert.equal(Reflect.getMetadata(PATH_METADATA,controller.firstMonth),'admin/luxury/inventory/vehicles/:id/first-month');
 await assert.rejects(controller.firstMonth('vehicle',{admin:actor},{startDate:'2026-12-19'}),(e:any)=>e.getStatus()===401);
 await assert.rejects(controller.firstMonth('vehicle',{admin:{...actor,role:'FIELD'},session},{startDate:'2026-12-19'}),(e:any)=>e.getStatus()===403);
 await assert.rejects(controller.inventory({admin:actor},{year:'2026'}),(e:any)=>e.getStatus()===401);
 await assert.rejects(controller.inventory({admin:{...actor,role:'FIELD'},session},{year:'2026'}),(e:any)=>e.getStatus()===403);
 session.expiresAt=new Date('2000-01-01');
 await assert.rejects(controller.inventory({admin:actor,session},{year:'2026'}),(e:any)=>e.getStatus()===401);
 assert.equal(inventoryReads,0);
});


test('staff inventory uses real fleet sources and preserves the customer queue even without an available car',async()=>{
 const actor={id:'ops',role:'OPERATIONS',authVersion:2,active:true};
 const session={id:'session',adminId:actor.id,authVersion:2,expiresAt:new Date('2099-01-01')};
 let vehicleWhere:unknown;
 let pendingWhere:unknown;
 const tx={
  adminUser:{findUnique:async()=>actor},
  adminSession:{findUnique:async()=>session},
  mainCarOfferVersion:{findMany:async()=>[]},
  vehicle:{findMany:async({where}:any)=>{vehicleWhere=where;return [{
   id:'car',title:'车辆',modelDefinitionId:'model',modelDefinition:{brand:'品牌',name:'车型',modelYear:2018},plateNumber:'沪TEST02',
   status:'PUBLISHED',holdId:null,reservedOrderId:null,createdAt:local('2025-10-01'),
  }];}},
  luxuryScenarioBooking:{findMany:async({where}:any)=>{pendingWhere=where;return [{
   id:'pending',startAt:local('2026-12-15'),endAt:local('2026-12-18'),
   mainCarSnapshotJson:{sceneModelDefinitionIds:['model']},sceneOfferVersion:{title:'目标车型',modelDefinitionIds:['model','excluded']},changes:[{status:'DRAFT'}],
  }];}},
  vehicleAssignment:{findMany:async()=>[
   {vehicleId:'car',orderId:'last-order',changeId:null,startAt:local('2026-01-15'),endAt:local('2026-01-20'),status:'CLOSED'},
  ]},
  vehicleHold:{findMany:async()=>[
   {id:'locked',vehicleId:'car',createdAt:local('2026-12-10'),scenarioId:'pending',capacityRole:'OUTBOUND',scenario:null},
  ]},
  luxuryServiceSegment:{findMany:async()=>[]},
  orderServiceStage:{findMany:async()=>[]},
  assetWorkOrder:{findMany:async()=>[]},
  vehicleOperationalRestriction:{findMany:async()=>[]},
 };
 assert.throws(()=>annualInventoryRange({year:'2026',throughDate:'2027-01-01'}));
 for(const throughDate of ['2027-01-00','2027-01-30','2026-12-31','2027-02-01','2028-01-01','2027-01-01T00:00:00Z',['2027-01-01']]){
  await assert.rejects(readAnnualInventory(tx as any,{year:'2026',throughDate},local('2026-12-11')));
 }
 const across=await readAnnualInventory(tx as any,{year:'2026',throughDate:'2027-01-29'},local('2026-12-11'));
 assert.equal(across.throughDate,'2027-01-29');
 assert.equal((pendingWhere as any).startAt.lt.toISOString(),dayAt('2027-01-30'));
 assert.ok(known(across.vehicles[0].intervals).some(x=>x.status==='HELD'&&x.endAt===dayAt('2027-01-30')));
 const result=await readAnnualInventory(tx as any,{year:'2026'},local('2026-12-11'));
 assert.equal('throughDate' in result,false);
 assert.equal((vehicleWhere as any).virtualAcceptanceScopeId,null);
 assert.equal((pendingWhere as any).order.businessKind,'LUXURY_MAINCAR');
 assert.deepEqual({...result.vehicles[0],intervals:known(result.vehicles[0].intervals)},{vehicleId:'car',title:'车辆',modelDefinitionId:'model',modelLabel:'品牌 车型 2018款',plateNumber:'沪TEST02',intervals:[
  {startAt:dayAt('2026-01-15'),endAt:dayAt('2026-01-20'),status:'IN_USE'},
  {startAt:dayAt('2026-12-10'),endAt:dayAt('2027-01-01'),status:'HELD',scenarioId:'pending'},
  {startAt:dayAt('2026-12-11'),endAt:dayAt('2027-01-01'),status:'UNAVAILABLE'},
 ]});
 assert.deepEqual(result.pendingBookings,[{scenarioId:'pending',startAt:dayAt('2026-12-15'),endAt:dayAt('2026-12-18'),title:'目标车型',modelDefinitionIds:['model'],status:'DRAFT'}]);
});

const blindBoxNow=new Date('2026-12-10T11:20:00+08:00');
const blindBoxStart=new Date('2026-12-25T13:30:00+08:00');
const blindBoxEnd=new Date('2027-01-25T13:30:00+08:00');
const blindBoxLockedAt=local('2026-12-09');
const blindBoxKey='BLIND_BOX_V1_9';
function blindBoxSources(suffix:string,status:'HELD'|'READY'|'DRAWN'|'CONFIRMED'){
 const holdId='hold-'+suffix,vehicleId='actual-'+suffix,reservationId='reservation-'+suffix;
 const allocationId=status==='HELD'?null:'allocation-'+suffix,orderId=allocationId?'order-'+suffix:null;
 const reservation={
  id:reservationId,holdId:allocationId?'released-'+suffix:holdId,vehicleId,orderId,allocationId,appId:luxuryAppId,
  customerId:'private-customer-'+suffix,status:allocationId?'PROMOTED':'HELD',poolVersionId:'pool-1',ruleVersionId:blindBoxKey,
  startsAt:blindBoxStart,endsAt:blindBoxEnd,expiresAt:blindBoxNow,
 };
 const allocation=allocationId?{
  id:allocationId,currentHoldId:holdId,currentVehicleId:vehicleId,orderId,appId:luxuryAppId,
  customerId:reservation.customerId,sourceKey:'reservation:'+reservationId,status,poolVersionId:reservation.poolVersionId,
  ruleVersionId:blindBoxKey,startsAt:blindBoxStart,endsAt:blindBoxEnd,reservations:[reservation],
 }:null;
 const hold={
  id:holdId,vehicleId,kind:allocation?'LUXURY_BLIND_BOX':'LUXURY_BLIND_BOX_RESERVATION',status:'HELD',
  createdAt:blindBoxLockedAt,expiresAt:allocation?null:blindBoxNow,orderId:allocation?orderId:null,
  blindBoxReservation:allocation?null:reservation,blindBoxAllocation:allocation,scenario:null,scenarioId:null,capacityRole:null,
 };
 const vehicle={
  id:vehicleId,title:'隔离库存车辆',modelDefinitionId:'approved-model',modelDefinition:{brand:'合成',name:'跑车',modelYear:2022},
  plateNumber:null,status:'PUBLISHED',holdId,reservedOrderId:null,createdAt:local('2025-10-01'),
 };
 return {vehicle,hold,reservation,allocation};
}

function blindBoxInventoryFixture(sources:ReturnType<typeof blindBoxSources>[],custodies:unknown[]=[],assignments:unknown[]=[],retentions:any[]=[]){
 let holdFilter:any,vehicleFilter:any;
 const retentionFilters:any[]=[];
 const tx={
  mainCarOfferVersion:{findMany:async()=>[]},
  vehicle:{findMany:async({where}:any)=>{vehicleFilter=where;return sources.map(row=>row.vehicle);}},
  luxuryScenarioBooking:{findMany:async()=>[]},vehicleAssignment:{findMany:async()=>assignments},
  luxuryBlindBoxCustody:{findMany:async()=>custodies},
  luxuryBlindBoxRetention:{groupBy:async({where}:any)=>{
   retentionFilters.push(where);
   const rows=retentions.filter(r=>r.status===where.status&&r.archiveVersionId!==where.archiveVersionId.not&&
    where.OR.some((scope:any)=>Object.entries(scope).every(([k,v])=>r[k]===v)));
   const latest=new Map<string,Date>();
   for(const r of rows)if(!latest.has(r.custodyId)||r.endsAt>latest.get(r.custodyId)!)latest.set(r.custodyId,r.endsAt);
   return [...latest].map(([custodyId,endsAt])=>({custodyId,_max:{endsAt}}));
  }},
  vehicleHold:{findMany:async({where,select}:any)=>{
   if(select.blindBoxReservation)holdFilter=where;
   return sources.map(row=>row.hold);
  }},
  luxuryServiceSegment:{findMany:async()=>[]},orderServiceStage:{findMany:async()=>[]},
  assetWorkOrder:{findMany:async()=>[]},vehicleOperationalRestriction:{findMany:async()=>[]},
 };
 return {read:()=>readAnnualInventory(tx as any,{year:'2026'},blindBoxNow),retentionFilters,get vehicleFilter(){return vehicleFilter;},get holdFilter(){return holdFilter;}};
}

test('annual inventory exposes the blind-box windows and keeps held cars unavailable outside those windows',async()=>{
 const drawn=blindBoxSources('drawn','DRAWN');
 drawn.reservation.vehicleId='original-fallback';
 const f=blindBoxInventoryFixture([
  blindBoxSources('pending','HELD'),blindBoxSources('ready','READY'),drawn,blindBoxSources('confirmed','CONFIRMED'),
 ]);
 const result=await f.read();
 assert.deepEqual(result.vehicles.map(row=>row.blindBoxHold?.stage),['RESERVATION_HELD','AWAITING_DRAW','DRAWN','CONFIRMED']);
 assert.deepEqual(result.vehicles[0].blindBoxHold,{
  holdId:'hold-pending',reservationId:'reservation-pending',orderId:null,allocationId:null,poolVersionId:'pool-1',stage:'RESERVATION_HELD',
  startsAt:'2026-12-25T05:30:00.000Z',endsAt:'2027-01-25T05:30:00.000Z',expiresAt:'2026-12-10T03:20:00.000Z',
  expiryReviewRequired:true,globallyBlocksAdmission:true,
 });
 assert.deepEqual(result.vehicles[2].blindBoxHold,{
  holdId:'hold-drawn',reservationId:'reservation-drawn',orderId:'order-drawn',allocationId:'allocation-drawn',poolVersionId:'pool-1',stage:'DRAWN',
  startsAt:'2026-12-25T05:30:00.000Z',endsAt:'2027-01-25T05:30:00.000Z',expiresAt:null,expiryReviewRequired:false,globallyBlocksAdmission:true,
 });
 assert.ok(result.vehicles.every(row=>row.intervals.some(interval=>
  interval.status==='HELD'&&interval.startAt===blindBoxLockedAt.toISOString()&&interval.endAt===dayAt('2027-01-01'))));
 assert.equal(f.holdFilter.status,'HELD');
 assert.ok(f.vehicleFilter.OR.some((term:any)=>term.holdId?.in?.includes('hold-drawn')));
 assert.equal(JSON.stringify(result).includes('private-customer'),false);
});

test('annual inventory does not label a stale pointer or an unlinked allocation as blind-box workflow',async()=>{
 const oldHold=blindBoxSources('old','HELD');
 oldHold.vehicle.holdId='different-current-hold';
 const released=blindBoxSources('released','HELD');
 released.hold.status='RELEASED';
 const unlinked=blindBoxSources('dangling','READY');
 unlinked.allocation!.currentHoldId='different-allocation-hold';
 const unpromoted=blindBoxSources('invalid-state','DRAWN');
 unpromoted.reservation.status='CANCELLED';
 const f=blindBoxInventoryFixture([oldHold,released,unlinked,unpromoted]);
 const result=await f.read();
 assert.ok(result.vehicles.every(row=>row.blindBoxHold===undefined));
 assert.ok(result.vehicles[0].intervals.some(interval=>interval.status==='HELD'));
});

test('R4 first-car calendar uses its stock window and preserves the end of the purchased segment',async()=>{
 const source=blindBoxSources('r4','READY');
 source.reservation.ruleVersionId='BLIND_BOX_R4';
 source.reservation.endsAt=local('2027-03-25');
 source.allocation!.ruleVersionId='BLIND_BOX_R4';
 source.allocation!.endsAt=new Date(+source.allocation!.startsAt+720*3600000);
 const result=await blindBoxInventoryFixture([source]).read();
 const car=result.vehicles[0];
 assert.equal(car.blindBoxHold?.endsAt,source.allocation!.endsAt.toISOString());
 assert.equal(car.intervals.find(row=>row.status==='HELD')?.startAt,blindBoxStart.toISOString());
 assert.equal(source.reservation.endsAt.toISOString(),dayAt('2027-03-25'));
});

test('new draw orders label the correct booked leg outside the first supply window, never another customer or edition',async()=>{
 const hash='a'.repeat(64),ruleVersionId='BLIND_BOX_FLEX_30D_V1';
 for(const cycle of ['INITIAL','ROTATION','RECOVERY','RESUME'] as const){
  const item=blindBoxSources('case','CONFIRMED'),a=item.allocation!,r=item.reservation;
  Object.assign(r,{ruleVersionId,packageHash:hash,endsAt:new Date(+r.startsAt+720*3600000)});
  Object.assign(a,{ruleVersionId,endsAt:r.endsAt});
  const read=async()=>(await blindBoxInventoryFixture([item],[{id:'prior',reservation:r}]).read()).vehicles[0];
  if(cycle!=='INITIAL'){
   const common={custodyId:'prior',segmentReservationId:r.id,packageHash:hash,handoverLocation:'一号交接点',
    fallback:{id:item.vehicle.id,modelId:'model',agreementVersionId:'version',agreementHash:hash,lessorId:'owner',lessorName:'测试出租方'}};
   const proof=cycle==='RESUME'?{...common,kind:'R5_RESUME',approvalHash:hash,pauseHash:hash,receiptId:'evt',returnLocation:'二号交接点',
     receiver:'agent',segmentEndAt:+r.endsAt+90*86400000,scarce:false}:
    cycle==='ROTATION'?{...common,kind:'R4_ROTATION',vehicleId:'other'}:
    {...common,kind:'R4_DESIGNATION_RETURN',designationId:'design',checkoutId:'checkout',vehicleId:'other',priorAllocationId:'initial',
     priorModelKey:'A',offerHash:hash,transferHash:hash,originalHoldId:'held',mechanism:'ORIGINAL_MODEL',commandHash:hash,
     createdBy:'agent',preparedAfterReceipt:true};
   const sourceKey=cycle==='RESUME'?'resume:'+hash:cycle.toLowerCase()+':prior';
   Object.assign(a,{sourceKey,readinessSnapshot:proof,reservations:[],startsAt:r.endsAt,endsAt:new Date(+r.endsAt+720*3600000)});
   r.allocationId='initial';
  }
  const hold=(await read()).blindBoxHold;
  assert.equal(hold?.cycle,cycle);assert.equal(hold?.startsAt,a.startsAt.toISOString());
  assert.equal(hold?.endsAt,a.endsAt.toISOString());assert.equal(hold?.allocationId,a.id);
  if(cycle==='INITIAL')continue;
  r.customerId='other';
  assert.equal((await read()).blindBoxHold,undefined);
  r.customerId=a.customerId;r.ruleVersionId='BLIND_BOX_R4';
  assert.equal((await read()).blindBoxHold,undefined);
  r.ruleVersionId=ruleVersionId;
  Object.assign(r,{packageHash:'b'.repeat(64)});
  assert.equal((await read()).blindBoxHold,undefined);
 }
});

test('annual inventory shows the rotation reservation on its own VIN and the physical custody deadline on a separate VIN',async()=>{
 const replacement=blindBoxSources('new','CONFIRMED'),driven=blindBoxSources('original','HELD');
 driven.hold.status='RELEASED';
 driven.vehicle.status='IN_USE';
 const source=replacement.allocation!;
 Object.assign(replacement.reservation,{ruleVersionId:'BLIND_BOX_R4',packageHash:'a'.repeat(64),allocationId:'initial-allocation'});
 Object.assign(source,{sourceKey:'rotation:custody-original',ruleVersionId:'BLIND_BOX_R4',reservations:[],
  endsAt:new Date(+blindBoxStart+720*3600000),readinessSnapshot:{kind:'R4_ROTATION',custodyId:'custody-original',vehicleId:driven.vehicle.id,
   segmentReservationId:replacement.reservation.id,packageHash:'a'.repeat(64),handoverLocation:'一号交接点',
   fallback:{id:replacement.vehicle.id,modelId:'model',agreementVersionId:'version',agreementHash:'b'.repeat(64),
    lessorId:'owner',lessorName:'订阅出租方'}}});
 const delivered=local('2026-11-25'),due=local('2026-12-25');
 const assignment={vehicleId:driven.vehicle.id,orderId:source.orderId,changeId:null,startAt:delivered,endAt:null,status:'ACTIVE',
  blindBoxCustodies:[{deliveredAt:delivered,returnedAt:null,rotationDueAt:due,segmentEndAt:blindBoxEnd}]};
 const result=await blindBoxInventoryFixture([replacement,driven],[{id:'custody-original',reservation:replacement.reservation}],[assignment]).read();
 assert.equal(result.vehicles[0].blindBoxHold?.cycle,'ROTATION');
 assert.equal(result.vehicles[0].blindBoxHold?.allocationId,source.id);
 assert.equal(result.vehicles[0].intervals.find(i=>i.status==='BOOKED')?.startAt,blindBoxStart.toISOString());
 assert.equal(result.vehicles[1].intervals.find(i=>i.status==='IN_USE')?.endAt,due.toISOString());
});

function retainedCar(suffix:string,deliveredAt:Date,segmentEndAt:Date,returnedAt:Date|null=null){
 const source=blindBoxSources(suffix,'CONFIRMED');
 const scope={vehicleId:source.vehicle.id,orderId:source.reservation.orderId,customerId:source.reservation.customerId,custodyId:'custody-'+suffix};
 source.hold.status='CONSUMED';
 Object.assign(source.vehicle,{status:returnedAt?'PUBLISHED':'IN_USE',holdId:null,reservedOrderId:returnedAt?null:scope.orderId});
 const custody={id:scope.custodyId,customerId:scope.customerId,deliveredAt,returnedAt,rotationDueAt:new Date(+deliveredAt+720*3600000),segmentEndAt};
 const assignment={vehicleId:scope.vehicleId,orderId:scope.orderId,changeId:null,startAt:deliveredAt,endAt:returnedAt,
  status:returnedAt?'CLOSED':'ACTIVE',blindBoxCustodies:[custody]};
 const signed=(endsAt:Date)=>({...scope,status:'EFFECTIVE',archiveVersionId:'signed',endsAt});
 return {source,scope,assignment,signed};
}

test('annual R4 release uses the latest effective archived B04 for this custody, capped at the segment end',async()=>{
 const delivered=local('2026-11-15'),end=local('2026-12-25');
 const a=retainedCar('first',delivered,end),b=retainedCar('second',delivered,end);
 const actualEnd=new Date('2026-12-19T11:17:01+08:00');
 const f=blindBoxInventoryFixture([a.source,b.source],[],[a.assignment,b.assignment],[
  a.signed(actualEnd),a.signed(local('2026-12-17')),
  ...['OFFERED','AWAITING_SIGNATURE','REVIEW','CANCELLED'].map(status=>({...a.signed(end),status})),
  {...a.signed(end),archiveVersionId:null},
  ...Object.keys(a.scope).map(field=>({...a.signed(end),[field]:'other'})),
  b.signed(local('2026-12-26')),
 ]);
 const result=await f.read();
 for(const [i,until] of [actualEnd,end].entries()){
  const intervals=result.vehicles[i].intervals;
  assert.equal(intervals.find(row=>row.status==='IN_USE')?.endAt,until.toISOString());
  assert.equal(intervals.find(row=>row.status==='PROJECTED_FREE')?.startAt,until.toISOString());
 }
 assert.deepEqual(f.retentionFilters,[{status:'EFFECTIVE',archiveVersionId:{not:null},OR:[a.scope,b.scope]}]);
 assert.equal(JSON.stringify(result).includes('private-customer'),false);
});

test('only a signed and archived B04 can shift the projected free time away from the base deadline',async()=>{
 const end=local('2026-12-25');
 const car=retainedCar('pending',local('2026-11-15'),end);
 const due=car.assignment.blindBoxCustodies[0].rotationDueAt.toISOString();
 for(const change of [{status:'OFFERED'},{status:'AWAITING_SIGNATURE'},{status:'REVIEW'},{status:'CANCELLED'},{archiveVersionId:null}]){
  const result=await blindBoxInventoryFixture([car.source],[],[car.assignment],[{...car.signed(end),...change}]).read();
  const intervals=result.vehicles[0].intervals;
  assert.equal(intervals.find(row=>row.status==='IN_USE')?.endAt,due);
  assert.equal(intervals.find(row=>row.status==='PROJECTED_FREE')?.startAt,due);
 }
});

test('during a signed B04 through segment end inventory shares the operating deadline and does not reopen at hour 720',async()=>{
 const end=new Date('2026-12-25T09:31:00+08:00');
 const car=retainedCar('segment-end',local('2026-11-05'),end);
 const custody=car.assignment.blindBoxCustodies[0];
 assert.ok(custody.rotationDueAt<blindBoxNow&&blindBoxNow<end);
 const operations=custodyRotationView({...custody,noticeDueAt:local('2026-12-02')},end,null);
 assert.equal(operations.noticeDueAt,null);
 const result=await blindBoxInventoryFixture([car.source],[],[car.assignment],[car.signed(end)]).read();
 const intervals=result.vehicles[0].intervals;
 assert.equal(intervals.find(row=>row.status==='IN_USE')?.endAt,end.toISOString());
 assert.equal(intervals.find(row=>row.status==='PROJECTED_FREE')?.startAt,operations.rotationDueAt.toISOString());
 assert.equal(custody.rotationDueAt.toISOString(),dayAt('2026-12-05'));
});

test('actual return supersedes a future B04 end while an overdue unreturned vehicle stays occupied',async()=>{
 const received=local('2026-12-07'),end=local('2026-12-28');
 const a=retainedCar('early',local('2026-11-05'),end,received),b=retainedCar('overdue',local('2026-11-03'),end);
 a.assignment.endAt=local('2026-12-08');
 const f=blindBoxInventoryFixture([a.source,b.source],[],[a.assignment,b.assignment],[
  a.signed(end),b.signed(local('2026-12-09')),
 ]);
 const result=await f.read();
 assert.equal(result.vehicles[0].intervals.find(i=>i.status==='IN_USE')?.endAt,received.toISOString());
 assert.equal(result.vehicles[1].intervals.find(i=>i.status==='IN_USE')?.endAt,dayAt('2027-01-01'));
 assert.ok(result.vehicles.every(car=>car.intervals.every(i=>i.status!=='PROJECTED_FREE')));
 assert.deepEqual(f.retentionFilters[0].OR,[b.scope]);
});

test('staff annual inventory is backed by the dedicated test database and the live booking switch',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
  const {JourneyHarness}=await import('./seven-module-journey-fixtures');
  const {sceneSources}=await import('./luxury-scenario-fixture');
  const {shanghaiDay}=await import('../src/usage/rules');
  const h=new JourneyHarness();
  try{
   await h.start();
   const {vehicle}=await sceneSources(h);
   const year=Number(shanghaiDay(new Date()).slice(0,4));
   const result=await h.get('/admin/luxury/inventory?year='+year,h.maker);
   assert.equal(result.year,year);
   assert.equal(result.bookingEnabled,process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true');
   const entry=result.vehicles.find((row:any)=>row.vehicleId===vehicle.id);
   assert.ok(entry);
   assert.equal(entry.modelDefinitionId,vehicle.modelDefinitionId);
   assert.equal(entry.plateNumber,vehicle.plateNumber);
  }finally{await h.close();}
 });
