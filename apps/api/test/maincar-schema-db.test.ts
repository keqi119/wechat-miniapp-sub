import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';

test('maincar provenance persists while invalid business kinds cannot enter stored applications', {skip:process.env.NODE_ENV!=='test'}, async()=>{
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL});
 try{
  const customer=await db.customer.create({data:{mobile:`schema-maincar-${randomUUID()}`}});
  const vehicle=await db.vehicle.create({data:{brand:'合成',model:'主驾',title:'合成数据库约束核验',year:2026,city:'上海',mileageKm:0}});
  const plan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'合成',months:3,monthlyFeeAmount:4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'合成',conditions:'仅本地',benefits:[]}});
  const application=await db.application.create({data:{customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'synthetic'}});
  await db.$executeRaw`UPDATE "Application" SET "businessKind"='LUXURY_MAINCAR', "originAppId"='wxc7275031f0e23983', "mainCarSnapshot"='{"schema":"LUXURY_MAINCAR_V1"}'::jsonb WHERE id=${application.id}`;
  const [stored]=await db.$queryRaw<Array<{businessKind:string;originAppId:string}>>`SELECT "businessKind","originAppId" FROM "Application" WHERE id=${application.id}`;
  assert.deepEqual(stored,{businessKind:'LUXURY_MAINCAR',originAppId:'wxc7275031f0e23983'});
  await assert.rejects(db.$executeRaw`UPDATE "Application" SET "businessKind"='ARBITRARY' WHERE id=${application.id}`);
  await assert.rejects(db.$executeRaw`UPDATE "Application" SET "businessKind"='STANDARD_SUBSCRIPTION' WHERE id=${application.id}`);
 }finally{await db.$disconnect();}
});
