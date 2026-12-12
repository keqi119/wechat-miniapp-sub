import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AdminController} from '../src/operations/admin';

const request={admin:{id:'operator',role:'OPERATIONS',authVersion:0}};
const base={id:'vehicle-1',revision:4,status:'DRAFT',brand:'原品牌',model:'原车型',title:'合成车辆',vin:'LNDTEST0000000001',year:2025,city:'上海',mileageKm:12000,batteryHealthPercent:92,modelDefinitionId:null,reservedOrderId:null,holdId:null,description:'原介绍',conditionDisclosure:'原披露',mediaFileIds:[]};
const models=[{id:'urus',powertrainType:'FUEL',brand:'兰博基尼',name:'Urus',modelYear:2026},{id:'es8',powertrainType:'PURE_ELECTRIC',brand:'蔚来',name:'ES8',modelYear:2026}];
function memoryVehicle(initial:Record<string,any>|null){
 let row=initial?structuredClone(initial):null;
 const writes:Record<string,any>[]=[],audits:Record<string,any>[]=[],commands=new Map<string,any>();
 const tx:any={
  vehicle:{
   findUnique:async()=>row?structuredClone(row):null,
   update:async({where,data}:any)=>{assert.equal(where.id,row?.id);writes.push(structuredClone(data));const {revision,...fields}=data;row={...row,...fields,revision:row!.revision+revision.increment};return structuredClone(row);},
   create:async({data}:any)=>{writes.push(structuredClone(data));row={id:'new-vehicle',revision:0,status:'DRAFT',...data};return structuredClone(row);},
  },
  modelDefinition:{findUnique:async({where}:any)=>models.find(model=>model.id===where.id)||null},
  adminUser:{findUnique:async()=>({...request.admin,active:true})},
  $queryRaw:async()=>[],$executeRaw:async()=>0,
  storedFile:{count:async()=>0},productVersion:{findMany:async()=>[]},
  auditLog:{create:async({data}:any)=>{audits.push(data);return data;}},
  archiveCommand:{findUnique:async({where}:any)=>commands.get(JSON.stringify(where.actorId_resourceId_action_key)),create:async({data}:any)=>{const {actorId,resourceId,action,key}=data;commands.set(JSON.stringify({actorId,resourceId,action,key}),data);return data;}},
 };
 return{controller:new AdminController({serial:async(operation:any)=>operation(tx)} as any),writes,audits,read:()=>structuredClone(row)};
}
const createInput={vin:base.vin,title:'合成车辆',year:2026,city:'上海',mileageKm:1000,revision:0,idempotencyKey:'create-powertrain'};
const patchInput={revision:4,idempotencyKey:'patch-powertrain'};
const errorCode=(code:string)=>(error:any)=>error.getResponse?.().error?.code===code;

test('creating non-electric vehicles omits battery health while pure electric keeps it',async()=>{
 for(const [powertrainType,batteryHealthPercent] of [['FUEL',undefined],['RANGE_EXTENDED',undefined],['PURE_ELECTRIC',87]] as const){
  const db=memoryVehicle(null);
  const result=await db.controller.create('vehicles',{...createInput,brand:'品牌',model:'车型',powertrainType,...(batteryHealthPercent===undefined?{}:{batteryHealthPercent})},request);
  assert.equal(result.powertrainType,powertrainType);assert.equal(result.batteryHealthPercent,batteryHealthPercent);
  assert.equal(db.audits[0].data.batteryHealthPercent,batteryHealthPercent);
 }
});
test('changing powertrain preserves old health and rejects non-electric health edits',async()=>{
 for(const powertrainType of ['FUEL','RANGE_EXTENDED']){
  const changed=memoryVehicle({...base,powertrainType:'PURE_ELECTRIC'});
  const first=await changed.controller.patch('vehicles',base.id,{...patchInput,powertrainType},request);
  assert.equal(first.batteryHealthPercent,92);assert.equal(first.powertrainType,powertrainType);
  const existing=memoryVehicle({...base,powertrainType,batteryHealthPercent:null});
  await assert.rejects(existing.controller.patch('vehicles',base.id,{...patchInput,batteryHealthPercent:99},request),errorCode('BATTERY_NOT_APPLICABLE'));
  assert.equal(existing.read()?.batteryHealthPercent,null);
 }
});
test('unknown historical powertrain retains legacy health behavior and unrelated partial fields',async()=>{
 const db=memoryVehicle({...base,powertrainType:null});
 const result=await db.controller.patch('vehicles',base.id,{...patchInput,title:'新的标题'},request);
 assert.equal(result.batteryHealthPercent,92);assert.equal(result.powertrainType,null);
 assert.deepEqual(db.writes,[{title:'新的标题',revision:{increment:1}}]);
 const created=memoryVehicle(null);
 await assert.rejects(created.controller.create('vehicles',{...createInput,brand:'原品牌',model:'原车型',batteryHealthPercent:95},request),errorCode('BATTERY_NOT_APPLICABLE'));
 assert.equal(created.writes.length,0);
});
test('switching back to pure electric permits a supplied valid health and powertrain values stay constrained',async()=>{
 const db=memoryVehicle({...base,powertrainType:'FUEL',batteryHealthPercent:null});
 const result=await db.controller.patch('vehicles',base.id,{...patchInput,powertrainType:'PURE_ELECTRIC',batteryHealthPercent:96},request);
 assert.equal(result.batteryHealthPercent,96);
 for(const fields of [{powertrainType:'DIESEL'},{powertrainType:'PURE_ELECTRIC',batteryHealthPercent:101}]){
  const invalid=memoryVehicle(base);
  await assert.rejects(invalid.controller.patch('vehicles',base.id,{...patchInput,...fields},request),(error:any)=>error.name==='ZodError');
  assert.equal(invalid.writes.length,0);
 }
});
test('model selection supplies canonical brand and name for create without manual text',async()=>{
 const db=memoryVehicle(null);
 const result=await db.controller.create('vehicles',{...createInput,modelDefinitionId:'urus',powertrainType:'FUEL'},request);
 assert.equal(result.brand,'兰博基尼');assert.equal(result.model,'Urus');assert.equal(result.modelDefinitionId,'urus');
});
test('explicit model selection overrides mismatching manual text without substituting registration year',async()=>{
 const db=memoryVehicle(base);
 const result=await db.controller.patch('vehicles',base.id,{...patchInput,modelDefinitionId:'es8',brand:'错误品牌',model:'错误车型'},request);
 assert.equal(result.brand,'蔚来');assert.equal(result.model,'ES8');assert.equal(result.year,2025);
 assert.equal(db.audits[0].data.brand,'蔚来');assert.equal(db.audits[0].data.model,'ES8');
});
test('saving an unchanged model binding preserves historical brand and model instead of refreshing from the current directory',async()=>{
 const db=memoryVehicle({...base,modelDefinitionId:'es8',brand:'历史品牌名',model:'历史车型名'});
 const result=await db.controller.patch('vehicles',base.id,{...patchInput,modelDefinitionId:'es8',brand:'历史品牌名',model:'历史车型名',title:'仅修改车辆标题'},request);
 assert.equal(result.brand,'历史品牌名');assert.equal(result.model,'历史车型名');assert.equal(result.title,'仅修改车辆标题');
});
test('missing selected models reject before writes and unbound creation still requires brand and model',async()=>{
 const missing=memoryVehicle(base);
 await assert.rejects(missing.controller.patch('vehicles',base.id,{...patchInput,modelDefinitionId:'missing'},request),errorCode('MODEL_DEFINITION_NOT_FOUND'));
 assert.equal(missing.writes.length,0);
 for(const partial of [{},{brand:'品牌'},{model:'车型'}]){
  const invalid=memoryVehicle(null);
  await assert.rejects(invalid.controller.create('vehicles',{...createInput,...partial},request));
  assert.equal(invalid.writes.length,0);
 }
});
test('model synchronization and powertrain changes retain version, VIN and reservation guards',async()=>{
 const old=process.env.MVP_V2_ENABLED;process.env.MVP_V2_ENABLED='true';
 try{
  const version=memoryVehicle(base);
  await assert.rejects(version.controller.patch('vehicles',base.id,{...patchInput,revision:3,modelDefinitionId:'urus'},request),errorCode('REVISION_CONFLICT'));
  assert.equal(version.writes.length,0);
  const vin=memoryVehicle(base);
  await assert.rejects(vin.controller.patch('vehicles',base.id,{...patchInput,vin:'LNDTEST0000000002',modelDefinitionId:'urus'},request),errorCode('VIN_IMMUTABLE'));
  assert.equal(vin.writes.length,0);
  const reserved=memoryVehicle({...base,reservedOrderId:'order-1'});
  await assert.rejects(reserved.controller.patch('vehicles',base.id,{...patchInput,powertrainType:'FUEL'},request),errorCode('VEHICLE_RESERVED'));
  assert.equal(reserved.writes.length,0);
 }finally{if(old===undefined)delete process.env.MVP_V2_ENABLED;else process.env.MVP_V2_ENABLED=old;}
});
