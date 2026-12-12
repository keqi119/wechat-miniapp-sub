import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordUsageReturn} from '../src/usage/returns';
import {quarterlyTerms} from './usage-quarterly-fixtures';
import {freezeUsagePricing} from '../src/usage/pricing';
import {periods} from '../src/usage/rules';
import * as returnRules from '../src/usage/returns';
async function fixture(settled=false){
 const terms=await quarterlyTerms(),order:any={id:'order',customerId:'customer',contractMode:'ESIGN',finalPlanSnapshot:terms},account:any={id:'account',orderId:'order',customerId:'customer',policyVersion:'LUXURY_QUARTER_V1',pricingSnapshot:freezeUsagePricing(terms),startedOn:new Date('2024-01-31'),returnedOn:null};
 const rows:any[]=periods('2024-01-31',3).map((p,i)=>({...p,id:'p'+i,accountId:'account',orderId:'order',status:settled?'SETTLED':'OPEN',endReadingKm:settled?100+i*100:null,revision:0,pricingSnapshot:account.pricingSnapshot}));const changes:any[]=[];
 const tx:any={order:{update:async()=>order},usageAccount:{findUnique:async()=>account,update:async({data}:any)=>{Object.assign(account,data);return account;}},usagePeriod:{findMany:async()=>rows,update:async({where,data}:any)=>{changes.push(where.id);Object.assign(rows.find(p=>p.id===where.id),data);},updateMany:async()=>({count:0})},usageSegment:{count:async()=>0},swapCreditPurchase:{findMany:async()=>[],count:async()=>0},swapCredit:{count:async()=>0},returnSettlement:{create:async({data}:any)=>data}};
 return{tx,order,account,rows,changes};
}
test('physical return does not demand earlier monthly settlement',async()=>{
 const f=await fixture();const r=await recordUsageReturn(f.tx,f.order,{type:'RETURN',actualAt:new Date('2024-03-15T08:00:00+08:00'),readingKm:300});assert.equal(r.orderId,'order');assert.equal(f.account.returnedOn.toISOString().slice(0,10),'2024-03-15');assert.equal(f.rows[0].status,'OPEN');
});
test('final-boundary return after quarter invoicing preserves settled monthly facts',async()=>{
 const f=await fixture(true),r=await recordUsageReturn(f.tx,f.order,{type:'RETURN',actualAt:new Date('2024-04-30T08:00:00+08:00'),readingKm:300});assert.equal(r.status,'PENDING_PAYMENT');assert.equal(f.changes.length,0);assert.equal(f.rows[2].status,'SETTLED');
});
test('final-boundary return cannot rewrite frozen quarter odometer evidence',async()=>{
 const f=await fixture(true);await assert.rejects(recordUsageReturn(f.tx,f.order,{type:'RETURN',actualAt:new Date('2024-04-30T08:00:00+08:00'),readingKm:301}));assert.equal(f.changes.length,0);
});
test('late electronic custody retains settled quarter using verified effective end, with no changed odometer',async()=>{
 const f=await fixture(true),helper=(returnRules as any).canRetainSettledQuarterPeriod;
 assert.equal(typeof helper,'function');
 const actualDate=new Date('2024-05-01'),effectiveDate=new Date('2024-04-30');
 assert.equal(helper(f.account,f.rows[2],actualDate,effectiveDate,300),true);
 assert.equal(helper(f.account,f.rows[2],actualDate,effectiveDate,301),false);
 assert.equal(helper(f.account,f.rows[2],actualDate,actualDate,300),false);
 assert.equal(helper({...f.account,policyVersion:'USAGE_V2'},f.rows[2],actualDate,effectiveDate,300),false);
 assert.equal(helper(f.account,f.rows[2],new Date('2024-04-29'),effectiveDate,300),false);
});
test('real ELECTRONIC return path clamps late custody and closes assignment without rewriting invoiced quarter',async()=>{
 // Substitute only the already-verified contract pin. Exercise real receipt matching,
 // electronicReturnPeriod selection, return rules and closeAssignment without e-sign providers.
 const pinPath=require.resolve('../src/orders/termination-source'),periodPath=require.resolve('../src/usage/electronic-return-period'),returnPath=require.resolve('../src/usage/returns');
 const originals=[pinPath,periodPath,returnPath].map(path=>[path,require.cache[path]] as const);
 try{
  const f=await fixture(true),actualAt=new Date('2024-05-01T08:00:00+08:00');Object.assign(f.order,{contractMode:'ELECTRONIC',currentAssignmentId:'assignment'});
  const assignment:any={id:'assignment',orderId:'order',vehicleId:'car',status:'ACTIVE'},handover={id:'return',type:'RETURN',actualAt,readingKm:300,vehicleId:'car',assignmentId:'assignment'};
  const segments=f.rows.map(p=>({id:'s-'+p.id,assignmentId:'assignment',startAt:new Date(p.startDate.toISOString().slice(0,10)+'T00:00:00+08:00'),endAt:new Date(p.endDate.toISOString().slice(0,10)+'T00:00:00+08:00'),endReadingKm:p.endReadingKm,status:'FROZEN',frozenHash:'original-'+p.id,period:p})),original=JSON.stringify(f.rows),segmentSource=JSON.stringify(segments);let receipt:any={receivedAt:actualAt,readingKm:300,evidenceFileIds:[]},closed=0;
  Object.assign(f.tx,{vehicleReceiptEvent:{findFirst:async()=>receipt},vehicleAssignment:{findUniqueOrThrow:async()=>assignment,update:async({data}:any)=>{closed++;Object.assign(assignment,data);return assignment;}},vehicle:{update:async()=>({})},bill:new Proxy({},{get(){throw Error('Physical return cannot change quarter charges');}})});
  f.tx.usageSegment.findMany=async()=>segments;f.tx.order.update=async()=>f.order;
  require.cache[pinPath]={...require.cache[pinPath],exports:{terminationSource:async()=>({pin:{periods:f.rows.map(p=>({sequence:p.sequence,stageKind:'INITIAL',startDate:p.startDate.toISOString().slice(0,10),endDate:p.endDate.toISOString().slice(0,10)}))}})}} as any;
  delete require.cache[periodPath];delete require.cache[returnPath];const actualReturn=require('../src/usage/returns').recordUsageReturn;
  receipt=null;await assert.rejects(actualReturn(f.tx,f.order,handover),(e:any)=>e.getResponse?.().error?.code==='RETURN_CUSTODY_REQUIRED');
  receipt={receivedAt:actualAt,readingKm:301,evidenceFileIds:[]};await assert.rejects(actualReturn(f.tx,f.order,{...handover,readingKm:301}),(e:any)=>e.getResponse?.().error?.code==='RETURN_PERIOD_CONFLICT');assert.equal(closed,0);
  receipt={receivedAt:actualAt,readingKm:300,evidenceFileIds:[]};const result=await actualReturn(f.tx,f.order,handover);
  assert.equal(result.status,'PENDING_PAYMENT');assert.equal(result.returnedOn.toISOString().slice(0,10),'2024-05-01');assert.equal(assignment.status,'CLOSED');assert.equal(assignment.endAt.getTime(),actualAt.getTime());assert.equal(closed,1);assert.equal(JSON.stringify(f.rows),original);assert.equal(JSON.stringify(segments),segmentSource);
 }finally{for(const [path,cached] of originals)if(cached)require.cache[path]=cached;else delete require.cache[path];}
});
