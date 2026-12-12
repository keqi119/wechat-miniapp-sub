import test from 'node:test';
import assert from 'node:assert/strict';
import {LuxuryController} from '../src/luxury/controller';

function fixture(role='OPERATIONS') {
 const staff={id:'staff',role,authVersion:1,active:true};
 const tx:any={adminUser:{findUnique:async()=>staff},adminSession:{findUnique:async()=>({id:'session',adminId:'staff',authVersion:1,expiresAt:new Date(Date.now()+60000)})},legalDocument:{findFirst:async()=>null}};
 return {tx,request:{admin:staff,session:{id:'session'}},controller:new LuxuryController({serial:async(fn:any)=>fn(tx)} as any) as any};
}
test('operators can inspect missing luxury legal prerequisites without a false order-ready result',async()=>{
 const f=fixture();assert.equal(typeof f.controller.implementationReadiness,'function');
 const result=await f.controller.implementationReadiness(f.request);
 assert.equal(result.canCreateOrders,false);assert.equal(result.contractTemplate.templateReady,false);assert.equal(result.quarterlyPolicy.published,false);
 assert.ok(result.blockers.some((b:any)=>b.code==='LUXURY_CONTRACT_PIPELINE_PENDING'));
 assert.ok(!JSON.stringify(result).includes('secret'));
});
test('readiness remains an operations resource and does not hide infrastructure failures',async()=>{
 const denied=fixture('FINANCE');assert.equal(typeof denied.controller.implementationReadiness,'function');
 await assert.rejects(denied.controller.implementationReadiness(denied.request),(e:any)=>e.getResponse?.().error?.code==='FORBIDDEN');
 const f=fixture();f.tx.legalDocument.findFirst=async()=>{throw Error('database unavailable');};
 await assert.rejects(f.controller.implementationReadiness(f.request),/database unavailable/);
});
