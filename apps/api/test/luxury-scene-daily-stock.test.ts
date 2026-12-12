import test from 'node:test';
import assert from 'node:assert/strict';
import {sceneInventoryRange,projectSceneInventory,readSceneOccupancy} from '../src/luxury-scenarios/inventory';
import {frozenSchedulingSource,parseLiveSchedulingSource,parseSchedulingSource,schedulingType,validateSchedulingContent} from '../src/luxury-scenarios/scheduling-policy';
import {luxuryCommercialRevision} from '../src/luxury-maincar/segmented-policy';

const approved=new Date('2026-12-01T12:00:00+08:00');
const calendar={fromDate:'2026-12-01',throughDate:'2027-12-31',workingDates:[],closedDates:[],holidayDates:[],holidaySource:{title:'国家放假通知',url:'https://www.gov.cn/notice'}};
const doc=(content:unknown)=>({id:'calendar',type:schedulingType,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:approved,publishedAt:approved,version:3,content:JSON.stringify(content)});
const source={segmentedPolicy:{commercialRevision:luxuryCommercialRevision,scarceVehicle:true}};

test('approved global calendar uses scarce classification from the target model, independent of a per-offer map',()=>{
 const global=doc({schema:'LUXURY_SCENE_SCHEDULING_V3',calendar});
 assert.equal(validateSchedulingContent(global.content).schema,'LUXURY_SCENE_SCHEDULING_V3');
 assert.equal(parseLiveSchedulingSource(global,{...source,offerVersionId:'new-offer'},source).scarce,true);
 const historical=doc({schema:'LUXURY_SCENE_SCHEDULING_V2',scarcityByOfferVersion:{known:false},calendar});
 assert.equal(parseSchedulingSource(historical,'known',source).scarce,false);
 assert.equal(parseLiveSchedulingSource(historical,{...source,offerVersionId:'known'},source).scarce,true);
 assert.throws(()=>parseLiveSchedulingSource({...global,status:'DRAFT'},{...source,offerVersionId:'new-offer'},source));
});

test('a retired global calendar preserves the exact price-based scheduling proof',async()=>{
 const global=doc({schema:'LUXURY_SCENE_SCHEDULING_V3',calendar});
 const offer={...source,offerVersionId:'scene',snapshotHash:'frozen-price'};
 const scheduling=parseLiveSchedulingSource(global,offer,source);
 const quote={sceneOfferVersionId:offer.offerVersionId,sceneSnapshotHash:offer.snapshotHash,scheduling};
 const db={legalDocument:{findUnique:async()=>({...global,status:'RETIRED'})}};
 assert.deepEqual(await frozenSchedulingSource(db,source,quote,offer),scheduling);
 await assert.rejects(frozenSchedulingSource(db,source,quote,{...offer,snapshotHash:'altered'}));
});

test('daily availability is recalculated from eligible cars, open assignments and operational intervals',()=>{
 const now=new Date('2026-12-06T09:00:00+08:00');
 const range=sceneInventoryRange(now,'2026-12-06','2026-12-09');
 const eligible=[
  {vehicleId:'open',validFrom:null,validUntil:'2026-12-08'},
  {vehicleId:'other',validFrom:'2026-12-07',validUntil:null},
  {vehicleId:'held',validFrom:null,validUntil:null},
 ];
 const blocked=[
  {vehicleId:'open',start:new Date('2026-12-07T00:00:00+08:00'),end:new Date('2026-12-08T00:00:00+08:00')},
  {vehicleId:'other',start:new Date('2026-12-08T13:00:00+08:00'),end:new Date('2026-12-09T00:00:00+08:00')},
  {vehicleId:'held',start:range.start,end:range.end},
 ];
 const booking={earliest:range.start,latestEnd:range.end};
 const result=projectSceneInventory(range,eligible,blocked,booking);
 assert.deepEqual(result.days.map(row=>[row.date,row.availableVehicleCount]),[['2026-12-06',1],['2026-12-07',1],['2026-12-08',1],['2026-12-09',1]]);
 assert.equal(result.earliestAvailableDate,'2026-12-06');
 assert.equal(result.earliestBookableDate,null);
 assert.equal(projectSceneInventory(range,eligible,blocked.filter(row=>row.vehicleId!=='other'),booking).earliestBookableDate,'2026-12-07');
 assert.equal(sceneInventoryRange(now).throughDate,'2027-01-04');
 assert.throws(()=>sceneInventoryRange(now,'2026-12-05','2026-12-06'));
 assert.throws(()=>sceneInventoryRange(now,'2026-12-06','2027-03-06'));
 assert.equal(JSON.stringify(result).includes('vehicleId'),false);
});

test('known end of a confirmed physical hold produces forecast days without offering a new booking',()=>{
 const now=new Date('2026-12-06T09:00:00+08:00');
 const range=sceneInventoryRange(now,'2026-12-06','2026-12-10');
 const forecastEnd=new Date('2026-12-08T00:00:00+08:00');
 const car={vehicleId:'in-use',validFrom:null,validUntil:null};
 const result=projectSceneInventory(range,[car],[{vehicleId:car.vehicleId,start:range.start,end:range.end,planned:{start:range.start,end:forecastEnd}}],{earliest:range.start,latestEnd:range.end});
 assert.deepEqual(result.days.map(row=>[row.availableVehicleCount,row.plannedAvailableVehicleCount]),[[0,0],[0,0],[0,1],[0,1],[0,1]]);
 assert.equal(result.earliestBookableDate,null);
});

test('occupancy combines staff-dated maintenance, order segments and live holds, excluding only this booking’s allowed hold',async()=>{
 const start=new Date('2026-12-07T09:00:00+08:00'),end=new Date('2026-12-12T09:00:00+08:00');
 const statements:Record<string,any>={};
 const tx={luxuryServiceSegment:{findMany:async (q:any)=>{statements.segment=q;return [{vehicleId:'order',startDate:new Date('2026-12-07'),endDate:new Date('2026-12-11')}];}},
 orderServiceStage:{findMany:async()=>[]},vehicleHold:{findMany:async(q:any)=>{statements.hold=q;return [{vehicleId:'held'}];}},
 assetWorkOrder:{findMany:async(q:any)=>{statements.manual=q;return [{vehicleId:'manual',status:'PENDING',scheduledAt:new Date('2026-12-08T17:00:00+08:00')},{vehicleId:'repair',status:'IN_PROGRESS',scheduledAt:null}];}}} as any;
 const rows=await readSceneOccupancy(tx,['order','held','manual','repair'],start,end,['own']);
 assert.deepEqual(rows.map(row=>[row.vehicleId,row.start.toISOString(),row.end.toISOString()]),[
  ['held',start.toISOString(),end.toISOString()],
  ['order','2026-12-06T16:00:00.000Z','2026-12-10T16:00:00.000Z'],
  ['manual','2026-12-07T16:00:00.000Z','2026-12-08T16:00:00.000Z'],
  ['repair',start.toISOString(),end.toISOString()],
 ]);
 assert.deepEqual(statements.hold.where.id,{notIn:['own']});
 assert.deepEqual(statements.hold.where.status,'HELD');
 assert.ok(statements.segment.where.status.in.includes('CONFIRMED'));
 assert.ok(statements.manual.where.OR.some((entry:any)=>entry.status==='PENDING'));
});
