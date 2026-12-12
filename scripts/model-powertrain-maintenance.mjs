import {createHash} from 'node:crypto';

// One-time, user-approved maintenance. This is deliberately not a runtime brand classifier.
const brands=new Set(['蔚来','极氪','兰博基尼','法拉利','劳斯莱斯','宾利']);
const types=new Set([null,'FUEL','RANGE_EXTENDED','PURE_ELECTRIC']);
const require=(ok,code)=>{if(!ok)throw Error(code);};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const json=v=>JSON.stringify(canonical(v));
const digest=v=>createHash('sha256').update(json(v)).digest('hex');
function source(input){
 require(input&&Array.isArray(input.models)&&Array.isArray(input.unboundVehicles),'INVENTORY_SHAPE');
 const modelIds=new Set(),vehicleIds=new Set();
 const item=(v,ids)=>{require(v&&typeof v.id==='string'&&/^[A-Za-z0-9_-]+$/.test(v.id)&&!ids.has(v.id)&&Number.isSafeInteger(v.revision)&&v.revision>=0&&types.has(v.powertrainType),'INVENTORY_ID_OR_REVISION');ids.add(v.id);};
 const models=input.models.map(m=>{item(m,modelIds);require(brands.has(m.brand)&&typeof m.name==='string'&&m.name.trim()&&Array.isArray(m.vehicles)&&(m.modelYear===null||Number.isSafeInteger(m.modelYear)),'UNAPPROVED_MODEL');const vehicles=m.vehicles.map(v=>{item(v,vehicleIds);return{id:v.id,revision:v.revision,powertrainType:v.powertrainType};}).sort((a,b)=>a.id.localeCompare(b.id));return{id:m.id,brand:m.brand,name:m.name,modelYear:m.modelYear,revision:m.revision,powertrainType:m.powertrainType,vehicles};}).sort((a,b)=>a.id.localeCompare(b.id));
 const unboundVehicles=input.unboundVehicles.map(v=>{item(v,vehicleIds);require(v.modelDefinitionId===null&&typeof v.brand==='string','UNBOUND_VEHICLE_INVALID');return{id:v.id,modelDefinitionId:null,brand:v.brand,revision:v.revision,powertrainType:v.powertrainType};}).sort((a,b)=>a.id.localeCompare(b.id));
 require(input.counts?.models===modelIds.size&&input.counts?.vehicles===vehicleIds.size,'INVENTORY_COUNTS');
 return{models,unboundVehicles,counts:{models:modelIds.size,vehicles:vehicleIds.size}};
}
export function buildMaintenancePlan(input){
 const before=source(input),models=before.models.map(m=>({id:m.id,revision:m.revision,before:m.powertrainType,powertrainType:['蔚来','极氪'].includes(m.brand)?'PURE_ELECTRIC':'FUEL'}));
 const vehicles=before.models.flatMap(m=>m.vehicles.map(v=>({id:v.id,modelDefinitionId:m.id,revision:v.revision,before:v.powertrainType,powertrainType:models.find(x=>x.id===m.id).powertrainType}))).sort((a,b)=>a.id.localeCompare(b.id));
 const value={schema:'MODEL_POWERTRAIN_MAINTENANCE_20261203',authorization:'USER_CONFIRMED_20261203',source:before,sourceHash:digest(before),models,vehicles,excludedIds:before.unboundVehicles.map(v=>v.id)};
 return{...value,hash:digest(value)};
}
export function validateMaintenancePlan(plan){const rebuilt=buildMaintenancePlan(plan?.source);require(json(rebuilt)===json(plan),'PLAN_CHANGED');return rebuilt;}
export function assertMaintenanceSource(plan,current){validateMaintenancePlan(plan);require(digest(source(current))===plan.sourceHash,'MAINTENANCE_SOURCE_CHANGED');return true;}

export async function readMaintenanceInventory(tx){
 const models=await tx.modelDefinition.findMany({orderBy:{id:'asc'}});
 const vehicles=await tx.vehicle.findMany({select:{id:true,modelDefinitionId:true,brand:true,powertrainType:true,revision:true},orderBy:{id:'asc'}});
 return{models:models.map(m=>({id:m.id,brand:m.brand,name:m.name,modelYear:m.modelYear,revision:m.revision,powertrainType:m.powertrainType??null,vehicles:vehicles.filter(v=>v.modelDefinitionId===m.id).map(v=>({id:v.id,powertrainType:v.powertrainType,revision:v.revision}))})),unboundVehicles:vehicles.filter(v=>!v.modelDefinitionId),counts:{models:models.length,vehicles:vehicles.length}};
}

/** Caller must supply one serializable transaction. No invoices, assets, contracts or battery facts are changed. */
export async function applyMaintenancePlan(tx,actorId,plan){
 validateMaintenancePlan(plan);
 const actor=await tx.adminUser.findUnique({where:{id:actorId}});require(actor?.active&&actor.role==='ADMIN','MAINTENANCE_ADMIN_REQUIRED');
 await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext('model-powertrain-maintenance-20261203'))");
 await tx.$queryRawUnsafe('SELECT id FROM "ModelDefinition" ORDER BY id FOR UPDATE');
 await tx.$queryRawUnsafe('SELECT id FROM "Vehicle" ORDER BY id FOR UPDATE');
 const batchId='model-powertrain-'+plan.hash.slice(0,40),prior=await tx.auditLog.findUnique({where:{id:batchId}});
 if(prior){
  require(prior.data?.planHash===plan.hash,'MAINTENANCE_RECEIPT_CHANGED');
  const now=await readMaintenanceInventory(tx),models=new Map(now.models.map(m=>[m.id,m])),vehicles=new Map(now.models.flatMap(m=>m.vehicles.map(v=>[v.id,{...v,modelDefinitionId:m.id}])));
  require(plan.models.every(m=>models.get(m.id)?.powertrainType===m.powertrainType)&&plan.vehicles.every(v=>vehicles.get(v.id)?.powertrainType===v.powertrainType&&vehicles.get(v.id)?.modelDefinitionId===v.modelDefinitionId),'MAINTENANCE_RESULT_CHANGED');
  return{status:'ALREADY_APPLIED',planHash:plan.hash,...prior.data.counts};
 }
 const current=await readMaintenanceInventory(tx);assertMaintenanceSource(plan,current);
 let changedModels=0,changedVehicles=0;
 for(const m of plan.models){
  if(m.before===m.powertrainType)continue;
  const result=await tx.modelDefinition.updateMany({where:{id:m.id,revision:m.revision,powertrainType:m.before},data:{powertrainType:m.powertrainType,revision:{increment:1}}});require(result.count===1,'MAINTENANCE_MODEL_CONFLICT');changedModels++;
  await tx.auditLog.create({data:{actorType:'ADMIN',actorId,action:'MODEL_POWERTRAIN_MAINTENANCE',resourceType:'model-definitions',resourceId:m.id,data:{planHash:plan.hash,authorization:plan.authorization,before:m.before,after:m.powertrainType,revisionBefore:m.revision,revisionAfter:m.revision+1}}});
 }
 for(const v of plan.vehicles){
  if(v.before===v.powertrainType)continue;
  const result=await tx.vehicle.updateMany({where:{id:v.id,modelDefinitionId:v.modelDefinitionId,revision:v.revision,powertrainType:v.before},data:{powertrainType:v.powertrainType,revision:{increment:1}}});require(result.count===1,'MAINTENANCE_VEHICLE_CONFLICT');changedVehicles++;
  await tx.auditLog.create({data:{actorType:'ADMIN',actorId,action:'MODEL_POWERTRAIN_MAINTENANCE',resourceType:'vehicles',resourceId:v.id,data:{planHash:plan.hash,authorization:plan.authorization,modelDefinitionId:v.modelDefinitionId,before:v.before,after:v.powertrainType,revisionBefore:v.revision,revisionAfter:v.revision+1}}});
 }
 const after=await readMaintenanceInventory(tx),expected=structuredClone(current);
 for(const m of expected.models){const target=plan.models.find(x=>x.id===m.id);if(m.powertrainType!==target.powertrainType){m.powertrainType=target.powertrainType;m.revision++;}for(const v of m.vehicles){const target=plan.vehicles.find(x=>x.id===v.id);if(v.powertrainType!==target.powertrainType){v.powertrainType=target.powertrainType;v.revision++;}}}
 require(json(source(after))===json(source(expected)),'MAINTENANCE_POSTCONDITION');
 const counts={models:plan.models.length,vehicles:plan.vehicles.length,changedModels,changedVehicles,excluded:plan.excludedIds.length};
 await tx.auditLog.create({data:{id:batchId,actorType:'ADMIN',actorId,action:'MODEL_POWERTRAIN_MAINTENANCE_COMPLETED',resourceType:'model-powertrain-maintenance',resourceId:plan.hash,data:{planHash:plan.hash,sourceHash:plan.sourceHash,authorization:plan.authorization,counts}}});
 return{status:'APPLIED',planHash:plan.hash,...counts};
}
