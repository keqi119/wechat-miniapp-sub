import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {Db} from '../src/common/db';
import {projectRoot} from '../src/common/config';
import {quarterlyProduct,quarterlyPackage,quarterlyTemplate} from './usage-quarterly-fixtures';
import {snapshotUsagePolicy} from '../src/usage/policy';
import {initializeUsage} from '../src/usage/rules';
import {UsageService,reviewUsageReading} from '../src/usage/usage.service';
import {recordUsageReturn,readReturnView} from '../src/usage/returns';
import {boundaryAt} from '../src/vehicle-changes/assignments';
const guarded={skip:process.env.NODE_ENV!=='test'},code=(expected:string)=>(e:any)=>e.getResponse?.().error?.code===expected;
function isolatedDb(){const u=new URL(process.env.TEST_DATABASE_URL||'http://invalid');assert.ok(['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.port==='55432'&&u.pathname==='/chundian_test');assert.ok(existsSync(resolve(projectRoot,'.runtime/mvp-api-tests.lock')));return new Db({datasourceUrl:process.env.TEST_DATABASE_URL});}
async function fixture(db:Db){
 const key=randomUUID(),type='usage-policy-luxury-quarter-v1',max=await db.legalDocument.aggregate({where:{type},_max:{version:true}});
 await db.legalDocument.create({data:{type,version:(max._max.version??0)+1,title:'合成季度规则，禁止真实交易',content:quarterlyTemplate,status:'PUBLISHED',confirmedAt:new Date(),confirmedBy:'synthetic-reviewer'}});
 const policy=await db.serial(tx=>snapshotUsagePolicy(tx,quarterlyProduct,quarterlyPackage));
 const terms={startDate:'2024-01-31',firstDueDate:'2024-01-31',months:3,monthlyFeeAmount:2999900,depositAmount:6000000,mileagePerMonthKm:1500,excessMileagePriceAmount:175,luxuryPackageSnapshot:quarterlyPackage,usagePolicyVersion:policy.policyVersion,usagePolicy:policy};
 const customer=await db.customer.create({data:{mobile:'quarter-'+key,openId:key,name:'合成季度客户'}}),vehicle=await db.vehicle.create({data:{brand:'合成',model:'季度',title:'合成季度车',year:2024,city:'上海',mileageKm:100,status:'IN_USE'}});
 const plan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'合成季度载体',months:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:175,energyDescription:'自付',benefits:[],conditions:'合成',active:true}});
 const application=await db.application.create({data:{customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{},consents:[],requestHash:key,idempotencyKey:key,status:'FINAL_PLAN_CONFIRMED'}});
 const order=await db.order.create({data:{applicationId:application.id,customerId:customer.id,vehicleId:vehicle.id,confirmedMileageKm:100,status:'ACTIVE',finalPlanSnapshot:terms}});await db.vehicle.update({where:{id:vehicle.id},data:{reservedOrderId:order.id}});
 await db.serial(tx=>initializeUsage(tx,order,{actualAt:new Date('2024-01-31T08:00:00+08:00'),readingKm:100}));
 const account=await db.usageAccount.findUniqueOrThrow({where:{orderId:order.id},include:{periods:{orderBy:{sequence:'asc'}}}});let now=new Date('2024-02-29T04:00:00Z');const service=new UsageService(db,()=>now);
 return{db,customer,vehicle,order,account,service,setNow:(d:Date)=>now=d};
}
type F=Awaited<ReturnType<typeof fixture>>;
async function ready(f:F,index:number,readingKm:number){
 const period=await f.db.usagePeriod.findUniqueOrThrow({where:{id:f.account.periods[index].id}}),at=new Date(boundaryAt(period.effectiveEndDate).getTime()+8*3600000);f.setNow(at);
 const file=await f.db.storedFile.create({data:{customerId:f.customer.id,name:'synthetic.jpg',mimeType:'image/jpeg',size:8,sha256:randomUUID(),storagePath:'synthetic-no-file',purpose:'mileage'}});
 const reading=await f.service.submit(period.id,f.customer.id,{readingKm,recordedAt:at.toISOString(),fileIds:[file.id],idempotencyKey:randomUUID()});await f.db.serial(tx=>reviewUsageReading(tx,reading,{decision:'APPROVED',boundaryConfirmed:true,note:'合成月界审核'},'synthetic-reviewer'));
 return f.db.usagePeriod.findUniqueOrThrow({where:{id:period.id}});
}
test('isolated quarter: three monthly readings charge only500km once under concurrent retry',guarded,async()=>{
 const db=isolatedDb();try{const f=await fixture(db);for(let i=0;i<3;i++){
  const p=await ready(f,i,[2600,3600,5100][i]),command={revision:p.revision,idempotencyKey:randomUUID()};
  const results=await Promise.all([f.service.settle(p.id,command,'synthetic-finance'),f.service.settle(p.id,command,'synthetic-finance')]);assert.deepEqual(results[0],results[1]);assert.equal(results[0].excessAmount,0);assert.equal(results[0].billId,null);
  assert.equal(await db.bill.count({where:{orderId:f.order.id,type:'MILEAGE_EXCESS'}}),i===2?1:0);
 }
 const q=await db.usageQuarterSettlement.findUniqueOrThrow({where:{accountId_quarterSequence:{accountId:f.account.id,quarterSequence:1}}});assert.equal(q.usedKm,5000);assert.equal(q.baseUsedKm,4500);assert.equal(q.excessKm,500);assert.equal(q.excessAmount,87500);assert.equal((await db.bill.findUniqueOrThrow({where:{id:q.billId!}})).amount,87500);
 const view=await f.service.account(f.order.id,f.customer.id);assert.equal(view.quarterlyUsage?.settlement?.excessKm,500);await assert.rejects(f.service.account(f.order.id,'other-customer'),code('NOT_FOUND'));
 }finally{await db.$disconnect();}
});
test('isolated quarter: true vehicle segments accumulate across unrelated odometers',guarded,async()=>{
 const db=isolatedDb();try{const f=await fixture(db);await db.vehicle.update({where:{id:f.vehicle.id},data:{reservedOrderId:null,status:'UNPUBLISHED'}});const b=await db.vehicle.create({data:{brand:'合成',model:'换车',title:'合成换车',year:2024,city:'上海',mileageKm:30000,status:'IN_USE',reservedOrderId:f.order.id}});
 const swapAt=new Date('2024-02-15T08:00:00+08:00'),a=await db.vehicleAssignment.create({data:{orderId:f.order.id,customerId:f.customer.id,vehicleId:f.vehicle.id,startAt:new Date('2024-01-31T08:00:00+08:00'),startReadingKm:100,endAt:swapAt,endReadingKm:2100,status:'CLOSED'}}),next=await db.vehicleAssignment.create({data:{orderId:f.order.id,customerId:f.customer.id,vehicleId:b.id,startAt:swapAt,startReadingKm:30000}});
 await db.order.update({where:{id:f.order.id},data:{vehicleId:b.id,currentAssignmentId:next.id}});
 for(let i=0;i<3;i++){
  const p=f.account.periods[i],at=boundaryAt(p.endDate),segments=i===0?[[a.id,f.vehicle.id,a.startAt,swapAt,100,2100],[next.id,b.id,swapAt,at,30000,30500]]:[[next.id,b.id,boundaryAt(p.startDate),at,i===1?30500:31500,i===1?31500:33000]];
  for(const [assignmentId,vehicleId,startAt,endAt,startReadingKm,endReadingKm] of segments){const file=await db.storedFile.create({data:{customerId:f.customer.id,name:'segment.jpg',mimeType:'image/jpeg',size:8,sha256:randomUUID(),storagePath:'synthetic-no-file',purpose:'mileage'}}),reading=await db.mileage.create({data:{customerId:f.customer.id,orderId:f.order.id,periodId:p.id,assignmentId:String(assignmentId),readingKm:Number(endReadingKm),recordedAt:endAt as Date,fileIds:[file.id],idempotencyKey:randomUUID(),status:'APPROVED',reviewedBy:'synthetic-reviewer'}});await db.usageSegment.create({data:{periodId:p.id,assignmentId:String(assignmentId),vehicleId:String(vehicleId),startAt:startAt as Date,endAt:endAt as Date,startReadingKm:Number(startReadingKm),endReadingKm:Number(endReadingKm),readingId:reading.id,status:'READY'}});}
  const ready=await db.usagePeriod.update({where:{id:p.id},data:{status:'READY',endReadingKm:i===0?30500:i===1?31500:33000,revision:{increment:1}}});f.setNow(new Date(at.getTime()+8*3600000));await f.service.settle(p.id,{revision:ready.revision,idempotencyKey:randomUUID()},'synthetic-finance');
 }
 const q=await db.usageQuarterSettlement.findUniqueOrThrow({where:{accountId_quarterSequence:{accountId:f.account.id,quarterSequence:1}}});assert.equal(q.usedKm,5000);assert.equal(q.excessAmount,87500);assert.equal((q.sourceSnapshot as any).periods[0].segments.length,2);assert.equal((await db.bill.findUniqueOrThrow({where:{id:q.billId!}})).evidenceFileIds.length,4);
 }finally{await db.$disconnect();}
});
test('isolated quarter: actual early return precedes financial settlement and retains full4500',guarded,async()=>{
 const db=isolatedDb();try{const f=await fixture(db);await ready(f,0,2600);
 const record=await db.serial(tx=>recordUsageReturn(tx,f.order,{type:'RETURN',actualAt:new Date('2024-03-15T08:00:00+08:00'),readingKm:5100}));await db.order.update({where:{id:f.order.id},data:{status:'SETTLING'}});
 assert.equal((await db.usagePeriod.findUniqueOrThrow({where:{id:f.account.periods[0].id}})).status,'READY');assert.equal(await db.usageQuarterSettlement.count({where:{accountId:f.account.id}}),0);
 const pending=await readReturnView(db as any,record,true);assert.ok(pending.financialBlockers.includes('QUARTERLY_USAGE_REQUIRED'));
 await ready(f,1,5100);for(let i=0;i<2;i++){const p=await db.usagePeriod.findUniqueOrThrow({where:{id:f.account.periods[i].id}});await f.service.settle(p.id,{revision:p.revision,idempotencyKey:randomUUID()},'synthetic-finance');}
 const q=await db.usageQuarterSettlement.findUniqueOrThrow({where:{accountId_quarterSequence:{accountId:f.account.id,quarterSequence:1}}});assert.equal(q.usedKm,5000);assert.equal(q.baseUsedKm,4500);assert.equal(q.lastPeriodSequence,2);assert.equal(q.excessAmount,87500);assert.equal((await db.usagePeriod.findUniqueOrThrow({where:{id:f.account.periods[2].id}})).status,'CANCELLED');
 }finally{await db.$disconnect();}
});
