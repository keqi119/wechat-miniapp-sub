import test from 'node:test';
import assert from 'node:assert/strict';
import {scanMonthlyRent} from '../src/billing/monthly-rent-scan';
test('month scan only includes active monthly main-car orders, isolates failures and honors stop',async()=>{
 const visited:string[]=[],at=new Date();
 const db:any={order:{findMany:async({where}:any)=>{
  assert.deepEqual(where.finalPlanSnapshot,{path:['mainCarSnapshot','billingPolicy'],equals:'MAINCAR_30D_PREPAID_V1'});
  assert.equal(where.businessKind,'LUXURY_MAINCAR');assert.equal(where.status,'ACTIVE');
  return [{id:'a'},{id:'b'}];
 }},serial:async(fn:any)=>fn({})};
 const result=await scanMonthlyRent(db,at,()=>false,async(_tx,row,when)=>{
  assert.equal(when,at);visited.push(row.id);
  if(row.id==='a')throw Error('one order needs review');
  return true;
 });
 assert.deepEqual(visited,['a','b']);assert.deepEqual(result,{created:1,failed:1});
 assert.deepEqual(await scanMonthlyRent(db,at,()=>true),{created:0,failed:0});
});
