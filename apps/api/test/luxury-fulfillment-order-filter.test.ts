import test from 'node:test';
import assert from 'node:assert/strict';
import {LuxuryFinanceController} from '../src/luxury-scenarios/finance-controller';
import {luxuryAppId} from '../src/business-scope/policy';

test('fulfillment case queue scopes records and total before pagination',async()=>{
 const req={admin:{id:'admin',role:'FINANCE'},session:{id:'session'}};
 const rows=[
  {id:'other',orderId:'order-b',kind:'LUXURY_MAINCAR',origin:luxuryAppId},
  {id:'wrong-source',orderId:'order-a',kind:'LUXURY_MAINCAR',origin:'another-app'},
  {id:'matching-1',orderId:'order-a',kind:'LUXURY_MAINCAR',origin:luxuryAppId},
  {id:'matching-2',orderId:'order-a',kind:'LUXURY_MAINCAR',origin:luxuryAppId},
 ];
 const match=(where:any)=>rows.filter(row=>(!where.orderId||row.orderId===where.orderId)&&row.kind===where.booking?.order?.businessKind&&row.origin===where.booking?.order?.originAppId);
 const tx={
  adminUser:{findUnique:async()=>({id:'admin',active:true,role:'FINANCE',authVersion:1})},
  adminSession:{findUnique:async()=>({adminId:'admin',authVersion:1,expiresAt:new Date(Date.now()+60_000)})},
  luxuryFulfillmentCase:{
   findMany:async({where,skip,take}:any)=>match(where).slice(skip,skip+take).map(row=>({id:row.id,orderId:row.orderId,settlements:[]})),
   count:async({where}:any)=>match(where).length,
  },
 };
 const controller=new LuxuryFinanceController({serial:(fn:any)=>fn(tx)} as any);
 const scoped=await controller.queue(req,{orderId:'order-a',page:'2',pageSize:'1'});
 assert.deepEqual(scoped,{page:2,pageSize:1,total:2,items:[{caseId:'matching-2',orderId:'order-a',latestSettlement:null}]});
 const unscoped=await controller.queue(req,{page:'1',pageSize:'1'});
 assert.equal(unscoped.total,3);
 assert.equal(unscoped.items[0].caseId,'other');
 assert.throws(()=>controller.queue(req,{orderId:'  '}));
});
