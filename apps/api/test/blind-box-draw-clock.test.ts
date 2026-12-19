import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Prisma} from '@prisma/client';
import {blindBoxDrawStore,retryDrawClockConflict} from '../src/luxury-blindbox/store';
import type {Allocation,DrawReceipt} from '../src/luxury-blindbox/draw';
import {drawRules} from '../src/luxury-blindbox/draw-release';

function exercise(ruleVersionId:string,displayedMs:number|null,round:'FIRST'|'REDRAW'='FIRST'){
 const writes:string[]=[];
 const tx={
  auditLog:{findFirst:async({where}:any)=>{
   assert.deepEqual(where,{action:'BLIND_BOX_DRAW_DISCLOSED',actorType:'CUSTOMER',actorId:'customer',resourceId:'allocation',
    resourceType:'luxury-blind-box-allocations',data:{path:['fingerprint'],equals:'same-round'}});
   return displayedMs===null?null:{createdAt:new Date(displayedMs)};
  }},
  luxuryBlindBoxAllocation:{updateMany:async()=>{writes.push('move');return {count:1};}},
  luxuryBlindBoxDraw:{create:async({data}:any)=>{
   assert.ok(!('createdAt' in data),'the database records the actual draw timestamp');
   writes.push('draw');return {createdAt:new Date(1000)};
  }},
 } as unknown as Prisma.TransactionClient;
 const persist=()=>blindBoxDrawStore(tx).persistDraw(
  {id:'allocation',customerId:'customer',ruleVersionId} as Allocation,
  {round,candidateSnapshot:{fingerprint:'same-round'}} as DrawReceipt,
  {vehicleId:'car',holdId:'hold',modelKey:'model'});
 return {writes,persist};
}
const hasCode=(code:string)=>(e:any)=>e.getStatus?.()===409&&e.getResponse().error?.code===code;
for(const rule of drawRules){
 test(rule+' refuses a backwards database timestamp inside the draw transaction',async()=>{
  for(const round of ['FIRST','REDRAW'] as const){
   const conflict=exercise(rule,1535,round);
   await assert.rejects(conflict.persist,hasCode('BLIND_BOX_DRAW_TIME_CONFLICT'));
   assert.deepEqual(conflict.writes,['move','draw']);
  }
 });
 test(rule+' accepts equal or earlier disclosure, but never a missing one',async()=>{
  for(const ms of [1000,999])await exercise(rule,ms).persist();
  const missing=exercise(rule,null);
  await assert.rejects(missing.persist,hasCode('BLIND_BOX_DRAW_DISCLOSURE_REQUIRED'));
  assert.deepEqual(missing.writes,[]);
 });
}
test('only a rolled back clock conflict retries, and only once',async()=>{
 let runs=0;
 await retryDrawClockConflict(()=>exercise(drawRules[0],++runs===1?1535:999).persist());
 assert.equal(runs,2);
 runs=0;
 await assert.rejects(retryDrawClockConflict(()=>{runs++;return exercise(drawRules[0],1535).persist();}),hasCode('BLIND_BOX_DRAW_TIME_CONFLICT'));
 assert.equal(runs,2);
 runs=0;
 await assert.rejects(retryDrawClockConflict(()=>{runs++;return exercise(drawRules[0],null).persist();}),hasCode('BLIND_BOX_DRAW_DISCLOSURE_REQUIRED'));
 assert.equal(runs,1);
});
