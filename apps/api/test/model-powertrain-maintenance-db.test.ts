import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {applyMaintenancePlan,buildMaintenancePlan,readMaintenanceInventory} from '../../../scripts/model-powertrain-maintenance.mjs';

test('approved one-time model maintenance is admin-only, atomic, idempotent and preserves historical assets and signed snapshots',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const target=new URL(process.env.TEST_DATABASE_URL||'http://invalid');assert(['127.0.0.1','localhost','[::1]'].includes(target.hostname)&&target.port==='55432'&&target.pathname==='/chundian_test');
 const suffix=randomUUID(),schema='model_powertrain_maint_'+suffix.replaceAll('-','');assert.match(schema,/^model_powertrain_maint_[a-f0-9]{32}$/);
 const control=new PrismaClient({datasourceUrl:target.toString()});target.searchParams.set('schema',schema);
 const db:any=new PrismaClient({datasourceUrl:target.toString()});db.serial=(fn:any)=>db.$transaction(fn,{isolationLevel:'Serializable',timeout:15000});let created=false;
 try{
  await control.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);created=true;
  const migrated=spawnSync(process.execPath,[require.resolve('prisma/build/index.js'),'migrate','deploy','--schema',resolve('prisma/schema.prisma')],{cwd:process.cwd(),env:{...process.env,DATABASE_URL:target.toString()},windowsHide:true,encoding:'utf8',timeout:120000});
  assert.equal(migrated.status,0,'Fresh isolated maintenance schema migrations must pass');
  const admin=await db.adminUser.create({data:{username:'power-admin-'+suffix,name:'合成管理员',role:'ADMIN',passwordHash:'synthetic-no-login'}}),operator=await db.adminUser.create({data:{username:'power-ops-'+suffix,name:'合成运营',role:'OPERATIONS',passwordHash:'synthetic-no-login'}});
  const ev=await db.modelDefinition.create({data:{brand:'蔚来',name:'合成纯电',powertrainType:null}}),fuel=await db.modelDefinition.create({data:{brand:'兰博基尼',name:'合成燃油',powertrainType:null}});
  const car=(modelDefinitionId:string|null,powertrainType:string|null,brand:string)=>({title:'仅本地合成车辆',brand,model:'合成',modelDefinitionId,powertrainType,year:2026,city:'上海',mileageKm:500,batteryHealthPercent:91});
  const a=await db.vehicle.create({data:car(ev.id,null,'蔚来')}),b=await db.vehicle.create({data:car(fuel.id,'PURE_ELECTRIC','兰博基尼')}),virtual=await db.vehicle.create({data:car(null,null,'虚拟验收')});
  const asset=await db.vehicleAssetProfile.create({data:{vehicleId:b.id,batteryOwnership:'BAAS',batteryCapacityKwh:'100',notes:'历史电池资料必须保留',createdBy:admin.id,updatedBy:admin.id}});
  const baas=await db.vehicleBaasContract.create({data:{vehicleId:b.id,contractNumber:'SYNTHETIC-'+suffix,provider:'合成历史服务商',termsHash:'a'.repeat(64),createdBy:admin.id,updatedBy:admin.id}});
  const customer=await db.customer.create({data:{mobile:'maintenance-'+suffix,name:'仅本地合成客户'}}),plan=await db.subscriptionPlan.create({data:{vehicleId:b.id,name:'合成历史产品',months:3,monthlyFeeAmount:3000000,mileagePerMonthKm:1500,excessMileagePriceAmount:1500,energyDescription:'合成',benefits:[],conditions:'仅本地测试'}});
  const application=await db.application.create({data:{customerId:customer.id,vehicleId:b.id,subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:suffix,requestHash:'b'.repeat(64)}});
  const order=await db.order.create({data:{applicationId:application.id,customerId:customer.id,vehicleId:b.id,confirmedMileageKm:500,finalPlanSnapshot:{powertrainType:'PURE_ELECTRIC',batteryOwnership:'BAAS',monthlyFeeAmount:3000000}}});
  const contract=await db.contract.create({data:{orderId:order.id,customerId:customer.id,documentHash:'c'.repeat(64),body:'仅本地合成已签快照，绝不用于真实交易',status:'SIGNED'}});
  const history=async()=>({asset:await db.vehicleAssetProfile.findUnique({where:{vehicleId:b.id}}),baas:await db.vehicleBaasContract.findUnique({where:{id:baas.id}}),order:await db.order.findUnique({where:{id:order.id}}),contract:await db.contract.findUnique({where:{id:contract.id}}),virtual:await db.vehicle.findUnique({where:{id:virtual.id}})});
  const beforeHistory=await history(),initial=buildMaintenancePlan(await readMaintenanceInventory(db));
  await assert.rejects(db.serial((tx:any)=>applyMaintenancePlan(tx,operator.id,initial)),/MAINTENANCE_ADMIN_REQUIRED/);assert.equal(await db.auditLog.count(),0);
  await db.vehicle.update({where:{id:a.id},data:{revision:{increment:1}}});
  const drifted=await readMaintenanceInventory(db);await assert.rejects(db.serial((tx:any)=>applyMaintenancePlan(tx,admin.id,initial)),/MAINTENANCE_SOURCE_CHANGED/);assert.deepEqual(await readMaintenanceInventory(db),drifted);assert.equal(await db.auditLog.count(),0);
  const approved=buildMaintenancePlan(drifted);let attempted=0;
  await assert.rejects(db.serial(async(tx:any)=>{
   const wrapped=new Proxy(tx,{get(object,key){if(key==='vehicle')return new Proxy(tx.vehicle,{get(delegate,method){if(method==='updateMany')return async(args:any)=>{if(++attempted===2)throw Error('INJECTED_AFTER_PARTIAL_WRITES');return delegate.updateMany(args);};return Reflect.get(delegate,method);}});return Reflect.get(object,key);}});
   return applyMaintenancePlan(wrapped,admin.id,approved);
  }),/INJECTED_AFTER_PARTIAL_WRITES/);
  assert.equal(attempted,2);assert.deepEqual(await readMaintenanceInventory(db),drifted);assert.equal(await db.auditLog.count(),0);assert.deepEqual(await history(),beforeHistory);
  const applied=await db.serial((tx:any)=>applyMaintenancePlan(tx,admin.id,approved));assert.equal(applied.status,'APPLIED');assert.equal(applied.models,2);assert.equal(applied.vehicles,2);assert.equal(applied.excluded,1);
  const after=await readMaintenanceInventory(db);assert.equal(after.models.find((m:any)=>m.id===ev.id).powertrainType,'PURE_ELECTRIC');assert.equal(after.models.find((m:any)=>m.id===fuel.id).powertrainType,'FUEL');
  assert(after.models.every((m:any)=>m.vehicles.every((v:any)=>v.powertrainType===m.powertrainType)));assert.deepEqual(await history(),beforeHistory);assert.equal((await db.vehicle.findUnique({where:{id:b.id}})).batteryHealthPercent,91);
  const auditCount=await db.auditLog.count(),replayed=await db.serial((tx:any)=>applyMaintenancePlan(tx,admin.id,approved));assert.equal(replayed.status,'ALREADY_APPLIED');assert.deepEqual(await readMaintenanceInventory(db),after);assert.equal(await db.auditLog.count(),auditCount);assert.deepEqual(await history(),beforeHistory);
  await db.adminUser.update({where:{id:admin.id},data:{active:false}});await assert.rejects(db.serial((tx:any)=>applyMaintenancePlan(tx,admin.id,approved)),/MAINTENANCE_ADMIN_REQUIRED/);assert.equal(await db.auditLog.count(),auditCount);
 }finally{await db.$disconnect();if(created)await control.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);await control.$disconnect();}
});
