import test from 'node:test';
import assert from 'node:assert/strict';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {holdLuxuryFirstVehicle} from '../src/luxury/holds';
test('合成主驾申请、三方签署归档及待支付账单',{skip:process.env.NODE_ENV!=='test'},mainCarJourney);
test('主驾事务只消费本申请预留；失败回滚订单、车辆和预留', {skip:process.env.NODE_ENV!=='test'},async()=>{
 const {consumeMainCarHold}=await import('../src/luxury-maincar/lifecycle-hold');
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL});
 try{
 const customer=await db.customer.create({data:{mobile:'hold-'+randomUUID()}});
 const vehicle=await db.vehicle.create({data:{brand:'合成',model:'GT',title:'GT',year:2025,city:'上海',mileageKm:2,status:'PUBLISHED'}});
 const plan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'GT',months:3,monthlyFeeAmount:4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,energyDescription:'合成',conditions:'本地',benefits:[]}});
 const app=await db.application.create({data:{businessKind:'LUXURY_MAINCAR',mainCarSnapshot:{schema:'LUXURY_MAINCAR_V1'},originAppId:'wxc7275031f0e23983',customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'synthetic'}});
 const hold=await db.serial(tx=>holdLuxuryFirstVehicle(tx,app));
 const create=(tx:any)=>tx.order.create({data:{applicationId:app.id,customerId:customer.id,vehicleId:vehicle.id,confirmedMileageKm:2,finalPlanSnapshot:{mainCarSnapshot:app.mainCarSnapshot},businessKind:app.businessKind,originAppId:app.originAppId}});
 await assert.rejects(db.serial(async tx=>{const order=await create(tx);await consumeMainCarHold(tx,{...app,id:'other'},order.id);}));
 await assert.rejects(db.serial(async tx=>{const order=await create(tx);await consumeMainCarHold(tx,app,order.id);throw new Error('模拟后续失败');}),/模拟后续失败/);
 assert.equal(await db.order.count({where:{applicationId:app.id}}),0);assert.equal((await db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,hold.id);
 const order=await db.serial(async tx=>{const order=await create(tx);await consumeMainCarHold(tx,app,order.id);return order;});
 assert.equal((await db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'CONSUMED');
 assert.equal((await db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).reservedOrderId,order.id);
 }finally{await db.$disconnect();}
});
