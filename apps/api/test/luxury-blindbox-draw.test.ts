import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {HttpException} from '@nestjs/common';
import {buildCandidateSnapshot, selectVehicle, type PoolModel, type StockVehicle} from '../src/luxury-blindbox/candidates';
import {
 confirmAllocation, drawAllocation, publicCandidates, type Allocation, type DrawReceipt, type DrawStore, type DrawCommand,
} from '../src/luxury-blindbox/draw';

const now=new Date('2026-12-10T01:00:00Z');
const startsAt=new Date('2026-12-16T01:00:00Z');
const endsAt=new Date('2027-01-16T01:00:00Z');
const models:PoolModel[]=[
 {key:'urus',label:'Urus',years:[{modelId:'m18',year:2018},{modelId:'m21',year:2021},{modelId:'m22',year:2022}]},
 {key:'488',label:'488 Spider',years:[{modelId:'m488',year:2018}]},
 {key:'roma',label:'Roma',years:[{modelId:'mRoma',year:2020}]},
 {key:'sto',label:'STO',years:[{modelId:'mSto',year:2021}]},
];
const vehicle=(id:string,modelId:string):StockVehicle=>({
 id,modelId,agreementVersionId:'partner-v1',agreementHash:'agreement-proof',lessorId:'lessor-1',lessorName:'实际出租方',
});
const urus18=vehicle('u18','m18'), urus21=vehicle('u21','m21'), urus22=vehicle('u22','m22');
const stock=[urus18,urus21,urus22,vehicle('488-a','m488'),vehicle('488-b','m488'),vehicle('roma-a','mRoma'),vehicle('sto-a','mSto')];
const apiError=(code:string)=>(error:unknown)=>error instanceof HttpException&&
 (error.getResponse() as {error?:{code?:string}}).error?.code===code;

test('model probabilities are independent of years and VINs while disclosure tracks year coverage',()=>{
 const first=buildCandidateSnapshot(models,stock,now);
 assert.deepEqual(first.items.map(row=>[row.key,row.probability]),[
  ['488',{numerator:1,denominator:4}],['roma',{numerator:1,denominator:4}],
  ['sto',{numerator:1,denominator:4}],['urus',{numerator:1,denominator:4}],
 ]);
 assert.deepEqual(first.items.find(row=>row.key==='urus')?.years,[2018,2021,2022]);
 assert.notEqual(buildCandidateSnapshot(models,stock.filter(car=>car!==urus21),now).fingerprint,first.fingerprint);
 const replaced=stock.filter(car=>car!==urus21).concat(vehicle('another-VIN','m21'));
 assert.equal(buildCandidateSnapshot(models,replaced,now).fingerprint,first.fingerprint);
 assert.deepEqual(buildCandidateSnapshot(models,stock,now,'urus').items.map(row=>row.key),['488','roma','sto']);
 assert.deepEqual(buildCandidateSnapshot(models,[urus18],now).items[0]?.probability,{numerator:1,denominator:1});
});

test('randomness first selects a model and then a real VIN within it',()=>{
 const ranges:number[]=[];
 const choices=[3,1];
 const selected=selectVehicle(buildCandidateSnapshot(models,stock,now),size=>{ranges.push(size);return choices.shift()!;});
 assert.deepEqual(ranges,[4,3]);
 assert.equal(selected.modelKey,'urus');
 assert.equal(selected.modelYear,2021);
 assert.equal(selected.vehicleId,'u21');
});

function fixture(){
 const allocation:Allocation={
  id:'allocation',orderId:'order',poolVersionId:'pool-v1',ruleVersionId:'rules-v1',customerId:'customer',appId:'app',
  scope:models,status:'READY',revision:0,startsAt,endsAt,current:null,redrawCount:0,
 };
 const state={allocation,stock:[...stock],points:1,held:{} as Record<string,string>,draws:[] as DrawReceipt[],failClaim:false,failAfterSpend:false,ready:true,events:[] as string[],redemptions:[] as unknown[]};
 let committed:Promise<unknown>=Promise.resolve();
 const transaction=<T>(operation:(store:DrawStore)=>Promise<T>)=>{
  const run=committed.then(()=>applyTransaction(operation));
  committed=run.catch(()=>undefined);
  return run;
 };
 function applyTransaction<T>(operation:(store:DrawStore)=>Promise<T>){
  const draft:typeof state=structuredClone(state);
  const store:DrawStore={
   lockAllocation:async()=>{draft.events.push('order');return draft.allocation;},
   verifyReady:async()=>{if(!draft.ready)throw new Error('signature or payment not verified');},
   findDraw:async(_,key)=>draft.draws.find(item=>item.idempotencyKey===key)??null,
   eligibleStock:async()=>{draft.events.push('stock');return draft.stock;},
   lockPoints:async()=>{draft.events.push('points');return draft.points;},
   lockVehicles:async()=>{draft.events.push('vehicles');},
   claimHold:async(_,candidate)=>{if(draft.failClaim)throw new Error('stock write conflict'); const holdId='hold-'+candidate.vehicleId;draft.held[holdId]=candidate.vehicleId;return holdId;},
   releaseHold:async(_,held)=>{delete draft.held[held.holdId];},
   spendPoint:async(allocation,drawId)=>{
    draft.points--;
    draft.redemptions.push({customerId:allocation?.customerId,orderId:allocation?.orderId,allocationId:allocation?.id,drawId});
   },
   persistDraw:async(_,receipt,current)=>{
    if(draft.failAfterSpend)throw new Error('could not record draw');
    draft.draws.push(receipt);Object.assign(draft.allocation,{status:'DRAWN',current,revision:receipt.revision,redrawCount:receipt.round==='REDRAW'?1:0});
   },
   confirm:async()=>{draft.allocation.status='CONFIRMED';draft.allocation.revision++;},
  };
  return operation(store).then(result=>{Object.assign(state,draft);return result;});
 }
 const owner={customerId:'customer',appId:'app'};
 async function candidates(round:'FIRST'|'REDRAW'){return transaction(store=>publicCandidates(store,owner,allocation.id,round,now));}
 function draw(command:DrawCommand,index=0){return transaction(store=>drawAllocation(store,owner,allocation.id,command,now,size=>Math.min(index,size-1)));}
 return {state,transaction,candidates,draw,owner};
}

test('initial draw is free, retries replay and redraw replaces stock with one point in lock order',async()=>{
 const {state,candidates,draw}=fixture();
 const first=await candidates('FIRST');
 const command={round:'FIRST' as const,revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'first-request'};
 const picked=await draw(command,3);
 assert.equal(picked.modelKey,'urus');
 assert.equal(picked.lessorName,'实际出租方');
 assert.equal(picked.pointsSpent,0);
 assert.equal(state.points,1);
 assert.deepEqual(await draw(command),picked);
 assert.equal(state.draws.length,1);
 const next=await candidates('REDRAW');
 assert.ok(next.items.every(model=>model.key!=='urus'));
 const redraw={round:'REDRAW' as const,revision:next.revision,candidateFingerprint:next.fingerprint,idempotencyKey:'second-request'};
 const repicked=await draw(redraw);
 assert.notEqual(repicked.modelKey,picked.modelKey);
 assert.equal(state.points,0);
 assert.deepEqual(state.redemptions,[{customerId:'customer',orderId:'order',allocationId:'allocation',drawId:repicked.id}]);
 assert.deepEqual(state.held,{'hold-488-a':'488-a'});
 assert.deepEqual(state.events.slice(-4),['order','points','vehicles','stock']);
 assert.deepEqual(await draw(redraw),repicked);
 assert.equal(state.draws.length,2);
 await assert.rejects(draw({...redraw,revision:repicked.revision,idempotencyKey:'other-device'}),apiError('BLIND_BOX_REDRAW_NOT_OPEN'));
});

test('stale disclosure, failed lock and no remaining models leave original stock and points intact',async()=>{
 const {state,candidates,draw}=fixture();
 const first=await candidates('FIRST');
 const picked=await draw({round:'FIRST',revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'first-request'},3);
 const next=await candidates('REDRAW');
 state.stock=state.stock.filter(car=>car.id!=='sto-a');
 await assert.rejects(draw({round:'REDRAW',revision:picked.revision,candidateFingerprint:next.fingerprint,idempotencyKey:'second-request'}),apiError('BLIND_BOX_CANDIDATES_CHANGED'));
 const correction=await candidates('REDRAW');
 state.failClaim=true;
 await assert.rejects(draw({round:'REDRAW',revision:picked.revision,candidateFingerprint:correction.fingerprint,idempotencyKey:'second-request'}),/stock write conflict/);
 state.failClaim=false;
 state.failAfterSpend=true;
 await assert.rejects(draw({round:'REDRAW',revision:picked.revision,candidateFingerprint:correction.fingerprint,idempotencyKey:'second-request'}),/could not record draw/);
 state.failAfterSpend=false;
 state.stock=[urus18,urus21,urus22];
 const empty=await candidates('REDRAW');
 assert.deepEqual(empty.items,[]);
 await assert.rejects(draw({round:'REDRAW',revision:picked.revision,candidateFingerprint:empty.fingerprint,idempotencyKey:'second-request'}),apiError('BLIND_BOX_NO_STOCK'));
 assert.deepEqual(state.held,{'hold-u22':'u22'});
 assert.equal(state.points,1);
 assert.equal(state.draws.length,1);
});

test('unverified contract or payment leaves initial allocation and holds untouched',async()=>{
 const {state,candidates,draw}=fixture();
 const first=await candidates('FIRST');
 state.ready=false;
 await assert.rejects(candidates('FIRST'),/signature or payment not verified/);
 await assert.rejects(draw({round:'FIRST',revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'first-request'}),/signature or payment not verified/);
 assert.deepEqual(state.held,{});
 assert.equal(state.draws.length,0);
});

test('simultaneous same-ID retries replay; a separate device cannot take a second redraw or point',async()=>{
 const {state,candidates,draw}=fixture();
 state.points=2;
 const first=await candidates('FIRST');
 await draw({round:'FIRST',revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'first-request'},3);
 const next=await candidates('REDRAW');
 const command={round:'REDRAW' as const,revision:next.revision,candidateFingerprint:next.fingerprint,idempotencyKey:'redraw-request'};
 const [primary,retry,other]=await Promise.allSettled([draw(command),draw(command),draw({...command,idempotencyKey:'other-device'})]);
 assert.equal(primary.status,'fulfilled');
 assert.deepEqual(retry,primary);
 assert.equal(other.status,'rejected');
 if(other.status==='rejected')assert.ok(apiError('BLIND_BOX_REDRAW_NOT_OPEN')(other.reason));
 assert.equal(state.draws.length,2);
 assert.equal(state.points,1);
 assert.equal(Object.keys(state.held).length,1);
});

test('confirmation closes redraw; another user or AppID cannot read or confirm allocation',async()=>{
 const {state,candidates,draw,transaction,owner}=fixture();
 const first=await candidates('FIRST');
 const picked=await draw({round:'FIRST',revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'first-request'});
 await assert.rejects(transaction(store=>publicCandidates(store,{...owner,appId:'foreign'},'allocation','REDRAW',now)),apiError('NOT_FOUND'));
 await assert.rejects(transaction(store=>confirmAllocation(store,{...owner,customerId:'foreign'},'allocation',picked.revision)),apiError('NOT_FOUND'));
 await transaction(store=>confirmAllocation(store,owner,'allocation',picked.revision));
 assert.equal(state.allocation.status,'CONFIRMED');
 await assert.rejects(candidates('REDRAW'),apiError('BLIND_BOX_ALREADY_CONFIRMED'));
});

test('R4 rotation may disclose candidates before receipt but can only draw after receipt of the current arrangement, even if late',async()=>{
 const {state,candidates,draw}=fixture();
 state.allocation.ruleVersionId='BLIND_BOX_R4';
 state.allocation.revision=2;
 state.allocation.rotation={custodyId:'current-custody',vehicleId:'u18'};
 const first=await candidates('FIRST');
 const command={round:'FIRST' as const,revision:first.revision,candidateFingerprint:first.fingerprint,idempotencyKey:'rotation-receipt'};
 for(const notice of [undefined,{revision:1,receivedAt:now.toISOString(),timely:true},
  {revision:2,receivedAt:new Date(+now+1).toISOString(),timely:true}]){
  state.allocation.rotation={custodyId:'current-custody',vehicleId:'u18',notice};
  await assert.rejects(draw(command),apiError('BLIND_BOX_ROTATION_NOTICE_REQUIRED'));
  assert.equal(state.draws.length,0);
 }
 state.allocation.rotation.notice={revision:2,receivedAt:now.toISOString(),timely:true,candidateFingerprint:'f'.repeat(64)};
 await assert.rejects(draw(command),apiError('BLIND_BOX_ROTATION_NOTICE_REQUIRED'));
 assert.equal(state.draws.length,0);
 state.allocation.rotation.notice={revision:2,receivedAt:now.toISOString(),timely:false,candidateFingerprint:first.fingerprint};
 const picked=await draw(command);
 assert.equal(picked.pointsSpent,0);
 assert.deepEqual(await draw(command),picked);
 const next=await candidates('REDRAW');
 assert.equal((await draw({round:'REDRAW',revision:next.revision,candidateFingerprint:next.fingerprint,idempotencyKey:'redraw-after-receipt'})).pointsSpent,1);
});

test('rotation excludes the occupied VIN from both rounds, with a separate model exclusion only on paid redraw',async()=>{
 const {state,candidates,draw}=fixture();
 state.allocation.rotation={custodyId:'current-custody',vehicleId:'u18'};
 const sameYear=vehicle('u18-B','m18');
 state.stock=[urus18,sameYear,urus22,vehicle('old-488','m488')];
 const first=await candidates('FIRST');
 assert.deepEqual(first.items.map(item=>item.key),['488','urus']);
 const request={round:'FIRST' as const,revision:0,candidateFingerprint:first.fingerprint,idempotencyKey:'rotation-first'};
 const receipt=await draw(request,1);
 assert.equal(receipt.pointsSpent,0);
 const group=state.draws[0].candidateSnapshot.items.find(item=>item.key==='urus')!;
 assert.deepEqual(group.vehicles.map(item=>item.vehicleId),['u18-B','u22']);
 const redraw=await candidates('REDRAW');
 assert.deepEqual(redraw.items.map(item=>item.key),['488']);
 const second=await draw({round:'REDRAW',revision:1,candidateFingerprint:redraw.fingerprint,idempotencyKey:'rotation-redraw'});
 assert.equal(second.pointsSpent,1);
 assert.equal(state.draws[1].vehicleId,'old-488');
 assert.equal(state.allocation.rotation?.vehicleId,'u18');
});

test('current VIN alone is never a genuine rotation candidate',async()=>{
 const {state,candidates,draw}=fixture();
 state.allocation.rotation={custodyId:'custody-A',vehicleId:'u18'};
 state.stock=[urus18];
 const fresh=await candidates('FIRST');
 assert.deepEqual(fresh.items,[]);
 await assert.rejects(draw({round:'FIRST',revision:0,candidateFingerprint:fresh.fingerprint,idempotencyKey:'no-other-vin'}),
  apiError('BLIND_BOX_NO_STOCK'));
 assert.equal(state.draws.length,0);
 assert.equal(state.points,1);
});
