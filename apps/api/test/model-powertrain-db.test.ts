import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JourneyHarness,command} from './seven-module-journey-fixtures';

test('model and vehicle HTTP writes inherit powertrain with concurrency guards while non-electric battery writes stay blocked',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();try{
  await h.start();const suffix=h.prefix,modelPath='/admin/model-definitions';
  await h.reject(modelPath,{brand:'合成品牌',name:suffix,...command()},h.maker,'VALIDATION');
  const model=await h.post(modelPath,{brand:'合成品牌',name:suffix,powertrainType:'FUEL',...command()}),path=modelPath+'/'+model.id;
  const createCar=async(label:string,modelDefinitionId=model.id)=>h.post('/admin/vehicles',{modelDefinitionId,title:'合成动力车辆'+label,vin:'L'+randomUUID().replaceAll('-','').slice(0,16).toUpperCase(),year:2026,city:'上海',mileageKm:1200,...command()});
  const a=await createCar('A'),b=await createCar('B');assert.equal(a.powertrainType,'FUEL');assert.equal(a.brand,'合成品牌');assert.equal(a.model,suffix);
  const vehiclePath='/admin/vehicles/'+a.id,assetPath='/admin/vehicle-assets/'+a.id;
  await h.db.vehicle.update({where:{id:a.id},data:{batteryHealthPercent:93}});
  await h.db.vehicleAssetProfile.create({data:{vehicleId:a.id,revision:1,batteryOwnership:'BAAS',batteryCapacityKwh:'100',notes:'合成历史电池档案',createdBy:h.maker.id,updatedBy:h.maker.id}});
  await h.reject(assetPath,{...command(1),vehicleRevision:a.revision,batteryOwnership:'OWNED'},h.maker,'BATTERY_NOT_APPLICABLE','PATCH');
  await h.reject(assetPath,{...command(1),vehicleRevision:a.revision,batteryCapacityKwh:null},h.maker,'BATTERY_NOT_APPLICABLE','PATCH');
  await h.reject(vehiclePath,{...command(a.revision),powertrainType:'PURE_ELECTRIC'},h.maker,'MODEL_POWERTRAIN_CONFLICT','PATCH');
  await h.reject(vehiclePath,{...command(a.revision),batteryHealthPercent:99},h.maker,'BATTERY_NOT_APPLICABLE','PATCH');
  await h.reject('/admin/baas-contracts',{...command(),vehicleId:a.id,vehicleRevision:a.revision,assetRevision:1,contractNumber:'synthetic-'+suffix},h.maker,'BATTERY_NOT_APPLICABLE');
  const asset=await h.post(assetPath,{...command(1),vehicleRevision:a.revision,notes:'普通资料更新'},h.maker,'PATCH');assert.equal(asset.vehicle.powertrainType,'FUEL');assert.equal(asset.batteryOwnership,'BAAS');assert.equal(asset.batteryCapacityKwh,'100');
  const beforeB=await h.db.vehicle.findUniqueOrThrow({where:{id:b.id}}),body={...command(model.revision),powertrainType:'RANGE_EXTENDED'};
  const repeated=await Promise.all([h.raw(path,body,h.maker,'PATCH'),h.raw(path,body,h.maker,'PATCH')]);assert(repeated.every(r=>r.status===200));assert.deepEqual(repeated[0].data,repeated[1].data);
  const changed=repeated[0].data,afterA=await h.db.vehicle.findUniqueOrThrow({where:{id:a.id}}),afterB=await h.db.vehicle.findUniqueOrThrow({where:{id:b.id}});
  assert.equal(afterA.powertrainType,'RANGE_EXTENDED');assert.equal(afterB.powertrainType,'RANGE_EXTENDED');assert.equal(afterA.revision,a.revision+1);assert.equal(afterB.revision,beforeB.revision+1);assert.equal(afterA.batteryHealthPercent,93);
  assert.equal(await h.db.auditLog.count({where:{action:'SYNC_MODEL_POWERTRAIN',resourceId:{in:[a.id,b.id]}}}),2);
  await h.reject(path,{...command(model.revision),powertrainType:'PURE_ELECTRIC'},h.maker,'REVISION_CONFLICT','PATCH');
  await h.reject(path,{...command(changed.revision),powertrainType:'PURE_ELECTRIC'},h.finance,'FORBIDDEN','PATCH');
  const read=await h.get(vehiclePath),selected=await h.get('/admin/vehicles?'+new URLSearchParams({view:'product-selection',modelDefinitionId:model.id}));assert.equal(read.powertrainType,'RANGE_EXTENDED');assert(selected.items.every((v:any)=>v.powertrainType==='RANGE_EXTENDED'));
  const ready=await h.get(vehiclePath+'/publish-readiness');assert.equal(ready.powertrainType,'RANGE_EXTENDED');assert.equal(ready.checks.length,6);assert.equal(ready.checks.find((c:any)=>c.key==='BAAS').required,false);assert(ready.checks[0].messages.every((s:string)=>!s.includes('电池')));
  const unknown=await h.db.modelDefinition.create({data:{brand:'合成未知',name:suffix,powertrainType:null}}),unknownCar=await createCar('未知',unknown.id);
  await h.db.vehicle.update({where:{id:unknownCar.id},data:{powertrainType:'PURE_ELECTRIC'}});
  const unknownRead=await h.get('/admin/vehicles/'+unknownCar.id);assert.equal(unknownRead.powertrainType,null);
  const unknownReady=await h.get('/admin/vehicles/'+unknownCar.id+'/publish-readiness');assert.equal(unknownReady.powertrainType,null);assert(unknownReady.checks[0].messages.some((s:string)=>s.includes('动力')));assert.equal(unknownReady.checks.find((c:any)=>c.key==='BAAS').required,false);
  const concurrent=await Promise.all([h.raw(path,{...command(changed.revision),powertrainType:'PURE_ELECTRIC'},h.maker,'PATCH'),h.raw(path,{...command(changed.revision),powertrainType:'FUEL'},h.maker,'PATCH')]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  const finalModel=await h.db.modelDefinition.findUniqueOrThrow({where:{id:model.id}}),finalVehicles=await h.db.vehicle.findMany({where:{modelDefinitionId:model.id}});assert(finalVehicles.every(v=>v.powertrainType===finalModel.powertrainType));
  const raceType=finalModel.powertrainType==='FUEL'?'RANGE_EXTENDED':'FUEL',editingVehicle=finalVehicles.find(v=>v.id===a.id)!;
  const titleRace=await Promise.all([h.raw(path,{...command(finalModel.revision),powertrainType:raceType},h.maker,'PATCH'),h.raw(vehiclePath,{...command(editingVehicle.revision),title:'合成并发标题编辑'},h.maker,'PATCH')]);
  for(const result of titleRace){assert([200,409].includes(result.status),JSON.stringify(result));if(result.status===409)assert(['REVISION_CONFLICT','MODEL_POWERTRAIN_CONFLICT'].includes(result.data.error.code));}
  const afterTitleModel=await h.db.modelDefinition.findUniqueOrThrow({where:{id:model.id}}),afterTitleCars=await h.db.vehicle.findMany({where:{modelDefinitionId:model.id}});assert(afterTitleCars.every(v=>v.powertrainType===afterTitleModel.powertrainType));
  const otherModel=await h.post(modelPath,{brand:'合成品牌',name:suffix+'-目标车型',powertrainType:'PURE_ELECTRIC',...command()}),moving=afterTitleCars.find(v=>v.id===a.id)!;
  const bindingRace=await Promise.all([h.raw(path,{...command(afterTitleModel.revision),powertrainType:afterTitleModel.powertrainType==='FUEL'?'RANGE_EXTENDED':'FUEL'},h.maker,'PATCH'),h.raw(vehiclePath,{...command(moving.revision),modelDefinitionId:otherModel.id},h.maker,'PATCH')]);
  for(const result of bindingRace){assert([200,409].includes(result.status),JSON.stringify(result));if(result.status===409)assert(['REVISION_CONFLICT','MODEL_POWERTRAIN_CONFLICT'].includes(result.data.error.code));}
  const boundCars=await h.db.vehicle.findMany({where:{id:{in:[a.id,b.id]}},include:{modelDefinition:true}});assert(boundCars.every(v=>v.powertrainType===v.modelDefinition?.powertrainType));
  assert.equal(h.externalCalls,0);assert.equal(h.identityCalls,0);assert.equal(h.esignCalls,0);assert.equal(h.payment.providerCalls,0);
 }finally{await h.close();}
});
