import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quarterlyTerms} from './usage-quarterly-fixtures';
import {freezeUsagePricing} from '../src/usage/pricing';
import {periods} from '../src/usage/rules';
import {UsageService} from '../src/usage/usage.service';
import {quarterlyUsageView} from '../src/usage/quarterly';

const code=(expected:string)=>(e:any)=>e.getResponse?.().error?.code===expected;
async function fixture(){
 const terms=await quarterlyTerms(),pricing=freezeUsagePricing(terms),order:any={id:'order',customerId:'customer',vehicleId:'car',status:'ACTIVE',confirmedMileageKm:100,finalPlanSnapshot:terms};
 const account:any={id:'account',orderId:'order',customerId:'customer',policyVersion:'LUXURY_QUARTER_V1',pricingSnapshot:pricing,order,returnedOn:null,packStatus:'ACTIVE'};
 const rows:any[]=periods('2024-01-31',3).map((p,i)=>({...p,id:'p'+(i+1),orderId:'order',accountId:'account',revision:2,status:'READY',startReadingKm:i?null:100,endReadingKm:[2600,3600,5100][i],readingId:'r'+i,pricingSnapshot:pricing,account}));
 let now=new Date('2024-02-29T04:00:00Z');const bills:any[]=[],settlements:any[]=[],audits:any[]=[];
 const matches=(p:any,w:any)=> (!w.accountId||p.accountId===w.accountId)&&(!w.id||p.id===w.id)&&(!w.sequence?.lt||p.sequence<w.sequence.lt)&&(!w.status?.notIn||!w.status.notIn.includes(p.status))&&(!w.status?.not||p.status!==w.status.not);
 const tx:any={order:{update:async()=>order},usageAccount:{findUnique:async()=>account,update:async()=>account},
 usagePeriod:{findUnique:async({where}:any)=>rows.find(p=>p.id===where.id),findMany:async({where}:any)=>rows.filter(p=>matches(p,where)),findFirst:async({where}:any)=>rows.filter(p=>matches(p,where)).at(-1),count:async({where}:any)=>rows.filter(p=>matches(p,where)).length,update:async({where,data}:any)=>{const p=rows.find(p=>p.id===where.id),{revision,...rest}=data;Object.assign(p,rest);if(revision)p.revision+=revision.increment;return p;}},
 vehicleReceiptEvent:{findFirst:async()=>null},orderChange:{findFirst:async()=>null},vehicleAssignment:{count:async()=>1},usageSegment:{findMany:async()=>[]},mileagePurchase:{count:async()=>0,findMany:async()=>[]},payment:{count:async()=>0},
 mileage:{findUniqueOrThrow:async({where}:any)=>({fileIds:['evidence-'+where.id]})},bill:{create:async({data}:any)=>{const b={id:'bill'+bills.length,...data};bills.push(b);return b;}},
 vehicle:{findUniqueOrThrow:async()=>({id:'car',reservedOrderId:'order',status:'IN_USE',mileageKm:100}),update:async()=>({})},auditLog:{create:async({data}:any)=>{audits.push(data);return data;}},
 usageQuarterSettlement:{findUnique:async()=>settlements[0]??null,create:async({data}:any)=>{const r={id:'quarter',...data};settlements.push(r);return r;}},returnSettlement:{updateMany:async()=>({count:1})}
 };
 return{tx,rows,account,order,bills,settlements,audits,service:new UsageService({serial:async(fn:any)=>fn(tx)} as any,()=>now),setNow:(s:string)=>now=new Date(s)};
}
test('2500+1000+1500 invoices only500 excess at quarter end, never at month boundaries',async()=>{
 const f=await fixture();for(let i=0;i<3;i++){
  f.setNow(['2024-02-29T04:00:00Z','2024-03-31T04:00:00Z','2024-04-30T04:00:00Z'][i]);const r=await f.service.settle(f.rows[i].id,{revision:2,idempotencyKey:'settle-'+i},'finance');assert.equal(r.excessAmount,0);assert.equal(r.billId,null);assert.equal(r.isReadingOnly,true);if(i<2){assert.equal(f.bills.length,0);assert.equal(f.settlements.length,0);}
 }
 assert.equal(f.bills.length,1);assert.equal(f.bills[0].amount,87500);assert.match(f.bills[0].description,/季度/);assert.equal(f.settlements[0].usedKm,5000);assert.equal(f.settlements[0].excessKm,500);assert.equal(f.settlements[0].sourceSnapshot.periods.length,3);assert.deepEqual(f.bills[0].evidenceFileIds,['evidence-r0','evidence-r1','evidence-r2']);
 await f.service.settle('p3',{revision:2,idempotencyKey:'settle-2'},'finance');assert.equal(f.bills.length,1);await assert.rejects(f.service.settle('p3',{revision:2,idempotencyKey:'another-key'},'finance'),code('IDEMPOTENCY_CONFLICT'));
});
test('actual early return keeps full4500 and cancels future months without monthly fees',async()=>{
 const f=await fixture();f.account.returnedOn=new Date('2024-02-15');f.order.status='SETTLING';f.rows[0].effectiveEndDate=f.account.returnedOn;f.rows[0].endReadingKm=5100;f.rows[1].status=f.rows[2].status='CANCELLED';f.setNow('2024-02-15T08:00:00Z');
 await f.service.settle('p1',{revision:2,idempotencyKey:'early-return'},'finance');assert.equal(f.settlements[0].baseUsedKm,4500);assert.equal(f.settlements[0].excessAmount,87500);assert.equal(f.settlements[0].lastPeriodSequence,1);assert.equal(f.rows[0].excessAmount,0);
});
test('missing prior readings and incompatible active packs block quarterly charge',async()=>{
 const missing=await fixture();missing.setNow('2024-04-30T04:00:00Z');await assert.rejects(missing.service.settle('p3',{revision:2,idempotencyKey:'missing-prior'},'finance'),code('MISSING_PRIOR_READING'));assert.equal(missing.bills.length,0);
 const pack=await fixture();pack.tx.mileagePurchase.count=async({where}:any)=>where.status==='REFUND_PENDING'?0:1;await assert.rejects(pack.service.settle('p1',{revision:2,idempotencyKey:'unsupported-pack'},'finance'),code('QUARTERLY_PACK_UNSUPPORTED'));assert.equal(pack.bills.length,0);
});
test('zero-use quarterly return creates immutable zero settlement and no bill',async()=>{
 const f=await fixture();f.account.returnedOn=new Date('2024-01-31');f.order.status='SETTLING';f.rows[0].effectiveEndDate=f.account.returnedOn;f.rows[0].endReadingKm=100;f.rows[1].status=f.rows[2].status='CANCELLED';await f.service.settle('p1',{revision:2,idempotencyKey:'zero-return'},'finance');assert.equal(f.settlements[0].usedKm,0);assert.equal(f.settlements[0].billId,null);assert.equal(f.bills.length,0);
});
test('quarter projection rejects changed scalar amounts even when stored JSON hash is intact',async()=>{
 const f=await fixture();for(let i=0;i<3;i++){f.setNow(['2024-02-29T04:00:00Z','2024-03-31T04:00:00Z','2024-04-30T04:00:00Z'][i]);await f.service.settle(f.rows[i].id,{revision:2,idempotencyKey:'view-'+i},'finance');}
 f.settlements[0].excessAmount=1;await assert.rejects(quarterlyUsageView(f.tx,f.order,f.account,f.rows,f.account.pricingSnapshot),code('QUARTERLY_SOURCE_CHANGED'));
});
