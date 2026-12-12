import test from 'node:test';
import assert from 'node:assert/strict';
import {luxuryAppId} from '../src/business-scope/policy';
import {HttpException} from '@nestjs/common';

test('eligible choices retain older active order, validate delivery, and scope every candidate',async()=>{
 const paths=['../src/luxury-scenarios/service','../src/luxury-scenarios/source-readiness','../src/business-scope/repository'];
 const [service,source,repository]=paths.map(p=>require.resolve(p));
 const original=[service,source,repository].map(p=>[p,require.cache[p]] as const);
 const base={customerId:'c',businessKind:'LUXURY_MAINCAR',originAppId:luxuryAppId,status:'ACTIVE',revision:7,serviceAnchor:new Date(),currentAssignmentId:'active'};
 const rows=[{...base,id:'B',status:'AWAITING_SIGNATURE'},{...base,id:'foreign-c',customerId:'other'},{...base,id:'foreign-app',originAppId:'other'},{...base,id:'undelivered'},{...base,id:'A'}];
 const scope={customerId:'c',businessKinds:['LUXURY_MAINCAR'],appId:luxuryAppId},sources:string[]=[];
 try{
  require.cache[source]={exports:{...require(source),liveTerms:async(_:any,row:any)=>{
   sources.push(row.id);if(row.id==='undelivered')throw new HttpException('missing actual delivery',409);
   return {main:{title:'同车型'},serviceEndAt:new Date(Date.now()+864000000),assignment:{id:'active'}};
  }}} as NodeModule;
  require.cache[repository]={exports:{...require(repository),requireOrderScope:async(_:any,s:any,id:string)=>rows.find(r=>r.id===id&&r.customerId===s.customerId)}} as NodeModule;
  delete require.cache[service];const {listSceneOrders}=require(service);
  const tx={order:{findMany:async({where}:any)=>{
   assert.deepEqual([where.customerId,where.originAppId,where.businessKind,where.status],['c',luxuryAppId,'LUXURY_MAINCAR','ACTIVE']);
   return rows.filter(r=>r.customerId===where.customerId&&r.originAppId===where.originAppId&&r.status===where.status);
  }}};
  const list=()=>listSceneOrders(tx,scope);
  assert.deepEqual((await list()).items.map((r:any)=>r.id),['A']);assert.deepEqual(sources,['undelivered','A']);
  rows[0].status='ACTIVE';assert.deepEqual((await list()).items.map((r:any)=>r.id),['B','A']);
  await assert.rejects(listSceneOrders(tx,{customerId:'c',appId:'old',businessKinds:['STANDARD_SUBSCRIPTION']}),(e:any)=>e.getStatus()===404);
 }finally{for(const [p,cached] of original)if(cached)require.cache[p]=cached;else delete require.cache[p];}
});
