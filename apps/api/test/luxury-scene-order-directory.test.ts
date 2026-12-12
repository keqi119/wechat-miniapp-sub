import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readAdminOrders} from '../src/orders/admin-query';
test('已授权订单目录从永久订单来源返回业务与应用，不从商品或客户推断',async()=>{
 const actor={id:'staff',role:'OPERATIONS' as const};
 const selected:string[]=[];
 const tx={adminUser:{findUnique:async()=>({...actor,active:true})},orderChange:{findMany:async()=>[]},$queryRaw:async(q:{sql:string})=>{
 selected.push(q.sql);
 return q.sql.includes('COUNT(')||q.sql.includes('count(')?[{total:1}]:[{id:'order',revision:3,status:'ACTIVE',vehicleId:'car',businessKind:'LUXURY_MAINCAR',originAppId:'origin',finalPlanSnapshot:{businessKind:'OTHER'}}];
 }};
 const result=await readAdminOrders(tx as never,actor,{status:'ACTIVE'});
 assert.match(selected[0],/o\."businessKind"/);assert.match(selected[0],/o\."originAppId"/);
 assert.equal(result.items[0].businessKind,'LUXURY_MAINCAR');assert.equal(result.items[0].originAppId,'origin');
 assert.equal(result.items[0].vehicle?.id,'car');
});
