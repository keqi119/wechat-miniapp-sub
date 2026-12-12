import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AdminController} from '../src/operations/admin';
import {normalizeVehicleDetails} from '../src/vehicles/powertrain';

const actor={id:'model-operator',role:'OPERATIONS',authVersion:1};
const request={admin:actor};
const command=(revision=0,key='model-powertrain')=>({revision,idempotencyKey:key});
const code=(value:string)=>(error:any)=>error.getResponse?.().error?.code===value;
const clone=(value:any)=>structuredClone(value);
function fixture(){
 const models:any[]=[{id:'fuel',revision:2,brand:'合成品牌',name:'燃油车型',modelYear:2026,powertrainType:'FUEL',description:'原车型说明',bodyType:'SUV'},
  {id:'ev',revision:1,brand:'合成品牌',name:'纯电车型',modelYear:2025,powertrainType:'PURE_ELECTRIC'},
  {id:'unknown',revision:3,brand:'未核定品牌',name:'未核定车型',modelYear:null,powertrainType:null}];
 const vehicles:any[]=[{id:'v1',modelDefinitionId:'fuel',powertrainType:'PURE_ELECTRIC',revision:5,batteryHealthPercent:92,status:'IN_USE',reservedOrderId:'signed-order'},
  {id:'v2',modelDefinitionId:'fuel',powertrainType:'FUEL',revision:6,batteryHealthPercent:88,status:'DRAFT'},
  {id:'virtual',modelDefinitionId:null,powertrainType:null,revision:1,status:'DRAFT'}];
 const histories={contractSnapshot:{powertrainType:'PURE_ELECTRIC',batteryHealthPercent:92},batteryAsset:{vehicleId:'v1',batteryOwnership:'BAAS',batteryCapacityKwh:'100'},baasBill:{vehicleId:'v1',amount:120000,status:'PAID'}};
 const audits:any[]=[],commands=new Map<string,any>(),staff={...actor,active:true},locks:string[]=[];
 const matches=(row:any,where:any)=>Object.entries(where??{}).every(([key,value]:[string,any])=>value&&typeof value==='object'?'in'in value?value.in.includes(row[key]):'not'in value?row[key]!==value.not:row[key]===value:row[key]===value);
 const delegate=(rows:any[])=>({findUnique:async({where}:any)=>clone(rows.find(row=>matches(row,where))??null),findMany:async({where,orderBy}:any={})=>clone(rows.filter(row=>matches(row,where)).sort((a,b)=>orderBy?a.id.localeCompare(b.id):0)),count:async({where}:any={})=>rows.filter(row=>matches(row,where)).length,
  create:async({data}:any)=>{const row={id:'new-model',revision:0,modelYear:null,powertrainType:null,...clone(data)};rows.push(row);return clone(row);},
  update:async({where,data}:any)=>{const row=rows.find(row=>matches(row,where));assert(row);for(const [key,value]of Object.entries(data))row[key]=key==='revision'&&typeof value==='object'?row.revision+(value as any).increment:clone(value);return clone(row);},
  updateMany:async({where,data}:any)=>{let count=0;for(const row of rows.filter(row=>matches(row,where))){for(const [key,value]of Object.entries(data))row[key]=key==='revision'&&typeof value==='object'?row.revision+(value as any).increment:clone(value);count++;}return{count};}});
 const tx:any={modelDefinition:delegate(models),vehicle:delegate(vehicles),adminUser:{findUnique:async()=>clone(staff)},
  auditLog:{create:async({data}:any)=>{audits.push(clone(data));return data;}},
  archiveCommand:{findUnique:async({where}:any)=>commands.get(JSON.stringify(where.actorId_resourceId_action_key)),create:async({data}:any)=>{const{actorId,resourceId,action,key}=data;commands.set(JSON.stringify({actorId,resourceId,action,key}),clone(data));return data;}},
  $queryRaw:async(strings:TemplateStringsArray,...values:any[])=>{locks.push(strings.join('?')+' '+values.join(','));return[];},$executeRaw:async()=>0};
 const controller=new AdminController({serial:async(fn:any)=>fn(tx),...tx}as any);
 return{tx,controller,models,vehicles,histories,audits,staff,locks};
}

test('model create requires an explicit powertrain without inferring a value from the brand',async()=>{
 for(const brand of ['蔚来','极氪','兰博基尼']){
  const f=fixture();await assert.rejects(f.controller.create('model-definitions',{brand,name:'新车型',...command()},request),(e:any)=>e.name==='ZodError');assert.equal(f.models.length,3);
 }
 for(const value of [null,'HYBRID','']){const f=fixture();await assert.rejects(f.controller.create('model-definitions',{brand:'合成',name:'新车型',powertrainType:value,...command()},request),(e:any)=>e.name==='ZodError');}
});
test('all three explicit model powertrains are accepted, versioned and replayed idempotently',async()=>{
 for(const powertrainType of ['FUEL','RANGE_EXTENDED','PURE_ELECTRIC']){
  const f=fixture(),body={brand:'任意品牌',name:'新车型',powertrainType,...command()};
  const created=await f.controller.create('model-definitions',body,request);assert.equal(created.powertrainType,powertrainType);
  assert.deepEqual(await f.controller.create('model-definitions',body,request),created);assert.equal(f.models.length,4);assert.equal(f.audits.length,1);
 }
});
test('choosing a model inherits its powertrain as well as canonical brand and name',async()=>{
 const f=fixture(),data=await normalizeVehicleDetails(f.tx,null,{modelDefinitionId:'fuel',brand:'错误',model:'错误'});
 assert.equal(data.powertrainType,'FUEL');assert.equal(data.brand,'合成品牌');assert.equal(data.model,'燃油车型');assert.equal(Object.hasOwn(data,'batteryHealthPercent'),false);
});
test('an unchanged model binding remains authoritative over stale vehicle powertrain, including unknown',async()=>{
 const f=fixture();
 for(const [modelDefinitionId,powertrainType]of [['fuel','FUEL'],['unknown',null]]as const){
  const data=await normalizeVehicleDetails(f.tx,{modelDefinitionId,powertrainType:'PURE_ELECTRIC',batteryHealthPercent:92},{title:'仅更新标题'});
  assert.equal(data.powertrainType,powertrainType);assert.equal(Object.hasOwn(data,'batteryHealthPercent'),false,'historical health is not erased');
 }
});
test('a client cannot override a linked model powertrain or bypass non-electric battery editing rules',async()=>{
 const f=fixture();
 await assert.rejects(normalizeVehicleDetails(f.tx,null,{modelDefinitionId:'fuel',powertrainType:'PURE_ELECTRIC'}),code('MODEL_POWERTRAIN_CONFLICT'));
 for(const modelDefinitionId of ['fuel','unknown'])await assert.rejects(normalizeVehicleDetails(f.tx,null,{modelDefinitionId,batteryHealthPercent:88}),code('BATTERY_NOT_APPLICABLE'));
 await assert.rejects(normalizeVehicleDetails(f.tx,{modelDefinitionId:'fuel',powertrainType:'FUEL',batteryHealthPercent:92},{batteryHealthPercent:null}),code('BATTERY_NOT_APPLICABLE'));
 const pure=await normalizeVehicleDetails(f.tx,null,{modelDefinitionId:'ev',batteryHealthPercent:96});assert.equal(pure.powertrainType,'PURE_ELECTRIC');assert.equal(pure.batteryHealthPercent,96);
});
test('unbound historical vehicles keep registered powertrain, and removing a model does not inherit its old value',async()=>{
 const f=fixture();
 const legacy=await normalizeVehicleDetails(f.tx,{modelDefinitionId:null,powertrainType:'FUEL',batteryHealthPercent:92},{title:'更新标题'});assert.deepEqual(legacy,{title:'更新标题'});
 const unbound=await normalizeVehicleDetails(f.tx,{modelDefinitionId:'ev',powertrainType:'PURE_ELECTRIC',batteryHealthPercent:92},{modelDefinitionId:null});assert.equal(unbound.powertrainType,null);assert.equal(Object.hasOwn(unbound,'batteryHealthPercent'),false);
});
test('model powertrain changes synchronize all bound vehicles atomically with revisions and audits while preserving history',async()=>{
 const f=fixture(),historyBefore=clone(f.histories),oldHealth=f.vehicles.map(v=>v.batteryHealthPercent),virtualBefore=clone(f.vehicles[2]);
 const body={powertrainType:'RANGE_EXTENDED',...command(2,'change-model-powertrain')};
 const changed=await f.controller.patch('model-definitions','fuel',body,request);assert.equal(changed.revision,3);assert.equal(changed.powertrainType,'RANGE_EXTENDED');
 assert.deepEqual(f.vehicles.slice(0,2).map(v=>[v.powertrainType,v.revision]),[['RANGE_EXTENDED',6],['RANGE_EXTENDED',7]]);
 assert.deepEqual(f.vehicles.map(v=>v.batteryHealthPercent),oldHealth);assert.deepEqual(f.vehicles[2],virtualBefore);assert.deepEqual(f.histories,historyBefore);
 assert.equal(f.audits.filter(a=>a.action==='SYNC_MODEL_POWERTRAIN').length,2);const before=clone(f.vehicles),auditCount=f.audits.length;
 assert.deepEqual(await f.controller.patch('model-definitions','fuel',body,request),changed);assert.deepEqual(f.vehicles,before);assert.equal(f.audits.length,auditCount);
 await assert.rejects(f.controller.patch('model-definitions','fuel',{powertrainType:'FUEL',...command(2,'stale-model')},request),code('REVISION_CONFLICT'));
 f.staff.active=false;await assert.rejects(f.controller.patch('model-definitions','fuel',body,request),code('STAFF_SESSION_CHANGED'));assert.deepEqual(f.vehicles,before);
});
test('ordinary model edits preserve a missing powertrain and do not churn vehicle revisions',async()=>{
 const f=fixture(),before=clone(f.vehicles);const changed=await f.controller.patch('model-definitions','unknown',{description:'补充车型说明',...command(3)},request);
 assert.equal(changed.powertrainType,null);assert.deepEqual(f.vehicles,before);
});
