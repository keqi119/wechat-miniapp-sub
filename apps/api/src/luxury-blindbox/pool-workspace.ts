import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {managedPool,archiveChoices,allTemplates,resolveManagedPool} from './managed-pool';
import {buildBlindBoxLaunchReview} from './launch';
import {blindBoxPackageConfiguration,packageFees,type BlindBoxPackageConfiguration as Config,
 type BlindBoxPackageKey as Key,type BlindBoxPackageSources as Sources} from './package-policy';
import {readBlindBoxWindowStock} from './stock-window';
import {flexRule} from './flex-policy';

type Tx=Prisma.TransactionClient;
export const oppositeKey=(key:Key)=>key==='PERFORMANCE'?'BUSINESS':'PERFORMANCE';
export function configuredIds(c:Config){
 return [...new Set([...c.poolMappings.map(r=>r.modelId),...c.designatedModelIds,
  ...(c.poolRows??[]).flatMap(r=>r.modelId?[r.modelId]:[])])];
}
export function verifyPoolDraft(config:Config,models:Sources['models'],previous?:Config){
 ensure(!previous?.poolRows||config.poolRows,409,'DRAW_POOL_VERSION','车池已改为自选，请刷新后再保存，勿用首发清单覆盖');
 if(!config.poolRows)return;
 const invalid=resolveManagedPool(config.poolRows,models).blockers.find(b=>b.code==='POOL_MAPPING_INVALID');
 ensure(!invalid,409,'POOL_MAPPING_INVALID',invalid?.message??'请核对车型与年款');
}
export async function poolInventory(tx:Tx,key:Key,c:Config,sources:Sources,at:Date){
 const rows=managedPool(key,c,sources.models);
 const choices=archiveChoices(sources.models);
 const registered=new Map<string,number>(),available=new Map<string,number>();
 for(const v of sources.vehicles)if(v.modelDefinitionId)registered.set(v.modelDefinitionId,(registered.get(v.modelDefinitionId)??0)+1);
 const endsAt=new Date(at.getTime()+30*24*3600000);
 // Full coverage and original-file checks are required only for linked model years.
 // Never scan other catalogue vehicles or mark unsaved additions as available.
 const linked=new Map(rows.map(row=>[row.modelId,row.year]));
 const published=sources.vehicles.filter(v=>v.catalogPublished&&v.status==='PUBLISHED'&&linked.has(v.modelDefinitionId));
 const bindings=published.length?await tx.partnerAgreementVehicle.findMany({
  where:{vehicleId:{in:published.map(v=>v.id)},releasedAt:null},select:{vehicleId:true},
 }):[];
 const bound=new Set(bindings.map(b=>b.vehicleId));
 const eligibleModels=new Set(published.filter(v=>bound.has(v.id)).map(v=>v.modelDefinitionId));
 const eligible=choices.filter(m=>eligibleModels.has(m.modelId)&&linked.get(m.modelId)===m.year);
 const stock=eligible.length?await readBlindBoxWindowStock(tx,{
  startsAt:at,endsAt,scope:[{years:eligible.map(({modelId,year})=>({modelId,year}))}],
 },at,{requireInsurance:true}):[];
 for(const v of stock)available.set(v.modelId,(available.get(v.modelId)??0)+1);
 const targetKey=oppositeKey(key);
 const other=await tx.luxuryBlindBoxPackageVersion.findFirst({where:{packageKey:targetKey},orderBy:{version:'desc'}});
 const otherDraft=other?.status==='DRAFT'&&blindBoxPackageConfiguration.safeParse(other.configuration);
 const listed=new Set(rows.filter(r=>r.random).flatMap(r=>r.modelId?[r.modelId]:[]));
 return {rows,checkedAt:at.toISOString(),through:endsAt.toISOString(),
  randomAvailable:stock.filter(v=>listed.has(v.modelId)).length,
  choices:choices.map(v=>({...v,registered:registered.get(v.modelId)??0,available:linked.get(v.modelId)===v.year||!registered.get(v.modelId)?available.get(v.modelId)??0:null})),
  templates:allTemplates(sources.models),
  otherDraft:other&&otherDraft&&otherDraft.success&&otherDraft.data.ruleVersionId===flexRule?
   {key:targetKey,id:other.id,revision:other.revision,name:otherDraft.data.name}:null};
}

// The template remains a starting point. Operational totals follow the newest draft, then the active edition.
export async function packageOverview(tx:Tx){
 const [models,versions]=await Promise.all([
  tx.modelDefinition.findMany({where:{modelYear:{not:null}},select:{id:true,brand:true,name:true,modelYear:true}}),
  tx.luxuryBlindBoxPackageVersion.findMany({where:{status:{in:['DRAFT','PUBLISHED','SUSPENDED']}},orderBy:{version:'desc'},
   select:{packageKey:true,configuration:true,version:true,revision:true,status:true}}),
 ]);
 const templates=allTemplates(models),options=new Map(archiveChoices(models).map(m=>[m.modelId,m]));
 return buildBlindBoxLaunchReview(models).map(pkg=>{
  const v=versions.find(v=>v.packageKey===pkg.key);
  if(!v)return pkg;
  const c=blindBoxPackageConfiguration.parse(v.configuration);
  const entries=managedPool(pkg.key,c,models);
  return {...pkg,name:c.name,...packageFees(c.monthlyFen),kilometersPerMonth:c.kilometersPerMonth,edition:v.version,editionRevision:v.revision,editionState:v.status,
   models:entries.map((row,index)=>{
    const chosen=row.modelId?options.get(row.modelId):undefined;
    const preset=templates.find(t=>t.reference===row.reference);
    return {reference:row.reference??27+index,brand:chosen?.brand??preset?.brand??'',
     label:chosen?.name??preset?.label??'档案待核对',year:row.year,scarce:chosen?.scarce??preset?.scarce??false,
     random:row.random,designated:row.designated,linked:!!chosen&&chosen.year===row.year,
     candidateModelIds:chosen?[chosen.modelId]:preset?.candidateModelIds??[]};
   })};
 });
}
