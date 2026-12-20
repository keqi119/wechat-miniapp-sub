import {HttpException} from '@nestjs/common';
import {Prisma,type LuxuryBlindBoxPackageVersion} from '@prisma/client';
import {z} from 'zod';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {allowed} from '../auth/role-policy';
import {audit,key,hash} from '../common/data';
import {modelCommand} from '../vehicles/model-command';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import {managedPool,managedConfig,transferPoolEntry} from './managed-pool';
import {configuredIds,oppositeKey,poolInventory,verifyPoolDraft} from './pool-workspace';
import {releaseByType} from './draw-release';
import {flexRule} from './flex-policy';
import {latestDrawPublication} from './sales-version';
import {currentDrawNotice} from './draw-notice';
import {drawDraftSelection,drawEntryGates} from './package-readiness';
import {blindBoxTemplateTypes} from './package-documents';
import {
 approvedBlindBoxDocument,assertBlindBoxDraftReferences,blindBoxDesignatedOptions,blindBoxDocumentRoles,
 blindBoxLaunchPackage,blindBoxLaunchPackages,blindBoxPackageConfiguration,
 blindBoxPoolOptions,buildBlindBoxPackagePublication,defaultBlindBoxPackageConfiguration,packageFees,
 parseBlindBoxPackageSnapshot,type BlindBoxPackageConfiguration,type BlindBoxPackageKey,type BlindBoxPackageSources,
} from './package-policy';

type Tx=Prisma.TransactionClient;
const sourceId=z.string().trim().min(1).max(128);
const revision=z.number().int().nonnegative();
const command=z.object({idempotencyKey:key,revision}).strict();
const newDraftInput=command.extend({baseVersionId:sourceId.nullable(),ruleVersionId:z.literal(flexRule).optional(),configuration:blindBoxPackageConfiguration.optional()});
const editDraftInput=command.extend({configuration:blindBoxPackageConfiguration});
const documentTypes=blindBoxTemplateTypes;
const currentLuxuryPricing={
 businessKind:'LUXURY_MAINCAR',status:'PUBLISHED',publishedBy:{not:null},publishedAt:{not:null},
} satisfies Prisma.ProductVersionWhereInput;

// An older imported version may have the issued snapshot but no editable
// configuration. Reconstruct the read-only view only after verifying that snapshot.
function recordedConfiguration(row:LuxuryBlindBoxPackageVersion){
 const config=blindBoxPackageConfiguration.safeParse(row.configuration);
 if(config.success)return config.data;
 ensure(row.status==='RETIRED',409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','当前订阅包配置不完整，请先核对版本来源');
 const frozen=parseBlindBoxPackageSnapshot(row.snapshot);
 ensure(frozen.snapshotHash===row.snapshotHash&&row.packageKey===frozen.packageKey&&row.version===frozen.version,
  409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','历史订阅包与原发布快照不一致');
 return blindBoxPackageConfiguration.parse({
  ...(frozen.ruleVersionId===flexRule?{ruleVersionId:flexRule}:{}),
  name:frozen.name,monthlyFen:frozen.monthlyFen,kilometersPerMonth:frozen.kilometersPerMonth,
  poolMappings:frozen.poolMappings.map(({reference,modelId})=>({reference,modelId})),
  designatedModelIds:frozen.designatedScope.map(item=>item.modelId),
  documents:Object.fromEntries(Object.entries(frozen.documents).map(([role,item])=>[role,item.id])),
 });
}

function summary(row:LuxuryBlindBoxPackageVersion|null,template?:readonly {reference:number}[]){
 if(!row)return null;
 const config=recordedConfiguration(row);
 return {
  id:row.id,packageKey:row.packageKey,version:row.version,revision:row.revision,status:row.status,name:config.name,
  ...(template&&row.status==='DRAFT'?{selection:drawDraftSelection(config,template)}:{}),
  ...packageFees(config.monthlyFen),kilometersPerMonth:config.kilometersPerMonth,
  createdAt:row.createdAt.toISOString(),updatedAt:row.updatedAt.toISOString(),
  publishedAt:row.publishedAt?.toISOString()??null,retiredAt:row.retiredAt?.toISOString()??null,snapshotHash:row.snapshotHash,
 };
}
function versionDto(row:LuxuryBlindBoxPackageVersion){
 return {...summary(row)!,configuration:recordedConfiguration(row),snapshot:row.snapshot};
}

export async function listBlindBoxPackages(tx:Tx){
 const active=await tx.luxuryBlindBoxPackageVersion.findMany({
  where:{packageKey:{in:blindBoxLaunchPackages().map(row=>row.key)},status:{in:['DRAFT','PUBLISHED','SUSPENDED']}},orderBy:{version:'desc'},
 });
 return {gates:drawEntryGates(),items:blindBoxLaunchPackages().map(launch=>{
  const items=active.filter(row=>row.packageKey===launch.key);
  const draft=summary(items.find(row=>row.status==='DRAFT')??null,launch.models);
  const head=items.find(row=>row.status!=='DRAFT');
  const published=head?.status==='PUBLISHED'?summary(head):null;
  const suspended=head?.status==='SUSPENDED'?summary(head):null;
  return {key:launch.key,name:published?.name??draft?.name??suspended?.name??launch.name,launch,draft,published,suspended};
 })};
}

async function readSources(tx:Tx,config:BlindBoxPackageConfiguration,includeOptions=false):Promise<BlindBoxPackageSources>{
 const modelIds=configuredIds(config);
 const models=await tx.modelDefinition.findMany({
  where:includeOptions?{OR:[{modelYear:{not:null}},{id:{in:modelIds}}]}:{id:{in:modelIds}},
  select:{
   id:true,name:true,brand:true,modelYear:true,
   luxuryPricingProduct:{select:{versions:{where:currentLuxuryPricing,select:{id:true},take:1}}},
  },
  orderBy:[{brand:'asc'},{name:'asc'},{modelYear:'asc'},{id:'asc'}],
 });
 const documentIds=Object.values(config.documents);
 const [vehicles,documents]=await Promise.all([
  includeOptions&&models.length?tx.vehicle.findMany({
   where:{virtualAcceptanceScopeId:null,modelDefinitionId:{in:models.map(m=>m.id)}},
   select:{id:true,modelDefinitionId:true,status:true,catalogPublished:true},
   orderBy:{id:'asc'},
  }):[],
  tx.legalDocument.findMany({
   where:{OR:[{id:{in:documentIds}},...(includeOptions?[{type:{in:documentTypes},status:'PUBLISHED' as const}]:[])]},
   orderBy:[{version:'desc'},{id:'asc'}],
  }),
 ]);
 return {
  models:models.map(({luxuryPricingProduct,...model})=>({...model,luxuryPricingApproved:!!luxuryPricingProduct?.versions.length})),
  vehicles,documents,
 };
}

export async function readBlindBoxPackage(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,versionId?:string){
 const launch=blindBoxLaunchPackage(packageKey);
 const rows=await tx.luxuryBlindBoxPackageVersion.findMany({where:{packageKey},orderBy:{version:'desc'}});
 const selected=versionId?rows.find(row=>row.id===versionId):rows[0];
 ensure(!versionId||selected,404,'NOT_FOUND','盲盒包版本不存在');
 const selectedVersion=selected?versionDto(selected):null;
 const config=selectedVersion?.configuration??defaultBlindBoxPackageConfiguration(packageKey);
 const sources=await readSources(tx,config,true);
 const now=new Date();
 const blockers=buildBlindBoxPackagePublication(packageKey,selected?.version??1,config,sources,now).blockers;
 if(config.ruleVersionId===flexRule){
  try{await currentDrawNotice(tx);}
  catch(error){
   if(!(error instanceof HttpException)||error.getStatus()!==409)throw error;
   blockers.push({code:'DRAW_NOTICE_REQUIRED',message:'请核对并启用 N01 随机抽卡订阅申请须知'});
  }
 }
 const canPublish=selected?.status==='DRAFT'&&selected===rows[0]&&blockers.length===0&&
  allowed(actor.role,'luxury',true)&&allowed(actor.role,'goods',true);
 const pool=config.ruleVersionId===flexRule?await poolInventory(tx,packageKey,config,sources,now):undefined;
 const coverage=config.poolRows?.flatMap((row,i)=>row.modelId&&row.random?[{modelId:row.modelId,reference:row.reference??27+i}]:[])??config.poolMappings;
 const stockCoverage=coverage.map(mapping=>{
  const attached=sources.vehicles.filter(vehicle=>vehicle.modelDefinitionId===mapping.modelId);
  return {
   reference:mapping.reference,modelId:mapping.modelId,registeredVehicleCount:attached.length,
   catalogVehicleCount:attached.filter(vehicle=>vehicle.catalogPublished&&['PUBLISHED','RESERVED','IN_USE'].includes(vehicle.status)).length,
  };
 });
 return {
  salesVersionId:rows.find(row=>row.publishedAt!==null)?.id??null,
  key:packageKey,name:config.name,launch,...(pool?{pool}:{}),selectedVersion,versions:rows.map(row=>summary(row)!),
  modelOptions:blindBoxPoolOptions(packageKey,sources),designatedOptions:blindBoxDesignatedOptions(sources),stockCoverage,
  documentOptions:Object.fromEntries(blindBoxDocumentRoles.map(role=>[role,sources.documents.flatMap(doc=>{
   const ref=approvedBlindBoxDocument(doc,role,now);
   const release=releaseByType(role,doc.type);
   return ref&&release&&(release.rule===flexRule)===(config.ruleVersionId===flexRule)&&release.matches(role,doc)?[{...ref,title:doc.title}]:[];
  })])),
  publishChecks:{canPublish,blockers},
 };
}

async function lockPackage(tx:Tx,packageKey:BlindBoxPackageKey){
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`luxury-blind-box-package:${packageKey}`}))`;
}
function latest(tx:Tx,packageKey:BlindBoxPackageKey){
 return tx.luxuryBlindBoxPackageVersion.findFirst({where:{packageKey},orderBy:{version:'desc'}});
}
function requireLatestDraft(
 row:LuxuryBlindBoxPackageVersion|null,versionId:string,expectedRevision:number,
):asserts row is LuxuryBlindBoxPackageVersion{
 ensure(row?.id===versionId&&row.status==='DRAFT'&&row.revision===expectedRevision,
  409,'REVISION_CONFLICT','请刷新后操作最新草稿版本');
}

export async function createBlindBoxPackageDraft(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,raw:unknown){
 const input=newDraftInput.parse(raw);
 await lockPackage(tx,packageKey);
 return archiveCommand(tx,actor,`blind-box-package:${packageKey}`,'CREATE_DRAFT',input,async()=>{
  const previous=await latest(tx,packageKey);
  ensure(input.baseVersionId===(previous?.id??null)&&input.revision===(previous?.revision??0)&&
   (!previous||['PUBLISHED','SUSPENDED','RETIRED'].includes(previous.status)),409,'REVISION_CONFLICT','请刷新并从最新版本办理');
  if(previous?.status==='RETIRED'){
   const live=await tx.luxuryBlindBoxPackageVersion.findFirst({where:{packageKey,status:{in:['DRAFT','PUBLISHED']}}});
   ensure(!live,409,'REVISION_CONFLICT','请先核对尚在使用的订阅包版本');
  }
  const before=previous&&previous.status!=='RETIRED'?recordedConfiguration(previous):undefined;
  const source=input.configuration??before??defaultBlindBoxPackageConfiguration(packageKey);
  ensure(!input.ruleVersionId||!input.configuration||input.configuration.ruleVersionId===input.ruleVersionId,400,'DRAW_EDITION','请核对订阅包规则版本');
  const configuration=input.ruleVersionId===flexRule&&source.ruleVersionId!==flexRule
   ?{...source,ruleVersionId:flexRule,documents:{}}:source;
  assertBlindBoxDraftReferences(packageKey,configuration);
  if(configuration.poolRows||before){
   verifyPoolDraft(configuration,configuration.poolRows?(await readSources(tx,configuration)).models:[],before);
  }
  const row=await tx.luxuryBlindBoxPackageVersion.create({
   data:{packageKey,version:(previous?.version??0)+1,configuration,createdBy:actor.id},
  });
  await audit(tx,actor.id,'CREATE_DRAFT','luxury-blind-box-packages',row.id,{packageKey,version:row.version});
  return versionDto(row);
 }) as Promise<ReturnType<typeof versionDto>>;
}

export async function editBlindBoxPackageDraft(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,versionId:string,raw:unknown){
 const input=editDraftInput.parse(raw);
 assertBlindBoxDraftReferences(packageKey,input.configuration);
 await lockPackage(tx,packageKey);
 return archiveCommand(tx,actor,`blind-box-package:${packageKey}:${versionId}`,'EDIT_DRAFT',input,async()=>{
  const row=await latest(tx,packageKey);
  requireLatestDraft(row,versionId,input.revision);
  const before=recordedConfiguration(row);
  ensure(before.ruleVersionId!==flexRule||input.configuration.ruleVersionId===flexRule,409,'DRAW_EDITION','不能降级已保存的订阅包规则');
  verifyPoolDraft(input.configuration,input.configuration.poolRows?(await readSources(tx,input.configuration)).models:[],before);
  const saved=await tx.luxuryBlindBoxPackageVersion.update({
   where:{id:row.id,revision:input.revision,status:'DRAFT'},data:{configuration:input.configuration,revision:{increment:1}},
  });
  await audit(tx,actor.id,'EDIT_DRAFT','luxury-blind-box-packages',saved.id,{packageKey,version:saved.version,revision:saved.revision});
  return versionDto(saved);
 }) as Promise<ReturnType<typeof versionDto>>;
}

const transferInput=command.extend({targetVersionId:sourceId,targetRevision:revision,modelId:sourceId,keepDesignated:z.boolean()});
export async function transferPoolModel(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,versionId:string,raw:unknown){
 const input=transferInput.parse(raw);
 const targetKey=oppositeKey(packageKey);
 // Both directions lock in the same order. The command, both edits and both audit records commit together.
 await lockPackage(tx,'BUSINESS');
 await lockPackage(tx,'PERFORMANCE');
 return archiveCommand(tx,actor,'blind-box-package:'+packageKey+':'+versionId,'TRANSFER_POOL',input,async()=>{
  const source=await latest(tx,packageKey),target=await latest(tx,targetKey);
  requireLatestDraft(source,versionId,input.revision);
  requireLatestDraft(target,input.targetVersionId,input.targetRevision);
  const before=recordedConfiguration(source),other=recordedConfiguration(target);
  ensure(before.ruleVersionId===flexRule&&other.ruleVersionId===flexRule,409,'DRAW_EDITION','仅可在两份新版草稿间移动车型');
  const ids=[...new Set([...configuredIds(before),...configuredIds(other)])].sort();
  if(ids.length)await tx.$queryRaw(Prisma.sql`SELECT id FROM "ModelDefinition" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`);
  const models=await tx.modelDefinition.findMany({where:{id:{in:ids}},select:{id:true,name:true,brand:true,modelYear:true}});
  const from=managedPool(packageKey,before,models),to=managedPool(targetKey,other,models);
  const selected=from.find(r=>r.modelId===input.modelId);
  ensure(selected,409,'DRAW_POOL_MOVED','所选车型已发生变化，请刷新车池');
  const moved=transferPoolEntry(from,to,selected,input.keepDesignated);
  const save=async(row:LuxuryBlindBoxPackageVersion,configuration:BlindBoxPackageConfiguration)=>{
   verifyPoolDraft(configuration,models);
   const saved=await tx.luxuryBlindBoxPackageVersion.update({
    where:{id:row.id,revision:row.revision,status:'DRAFT'},data:{configuration,revision:{increment:1}},
   });
   await audit(tx,actor.id,'TRANSFER_POOL','luxury-blind-box-packages',row.id,{
    modelId:input.modelId,from:source.id,to:target.id,revision:saved.revision,keepDesignated:input.keepDesignated,
   });
   return saved;
  };
  const result=await save(source,managedConfig(before,moved.source));
  await save(target,managedConfig(other,moved.target));
  return versionDto(result);
 }) as Promise<ReturnType<typeof versionDto>>;
}

const archiveBatch=command.extend({
 confirmed:z.literal(true),
 entries:z.array(z.object({
  reference:z.number().int().min(1).max(26),year:z.number().int(),brand:sourceId,name:sourceId,modelId:sourceId.nullable(),
 }).strict()).min(1).max(26),
}).strict();

// A reviewed row may bind an unambiguous model or create the precise missing year.
// Inventory, individual cars and existing model definitions are never written here.
export async function completePoolArchives(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,versionId:string,raw:unknown){
 const input=archiveBatch.parse(raw);
 await requireCurrentStaff(tx,actor,'model-definitions',true);
 await lockPackage(tx,packageKey);
 return archiveCommand(tx,actor,'blind-box-package:'+packageKey+':'+versionId,'POOL_ARCHIVES',input,async()=>{
  const row=await latest(tx,packageKey);
  requireLatestDraft(row,versionId,input.revision);
  const config=blindBoxPackageConfiguration.parse(row.configuration);
  ensure(config.ruleVersionId===flexRule,409,'DRAW_EDITION','仅新版本草稿可补齐车池档案');
  const sources=await readSources(tx,config,true);
  const options=blindBoxPoolOptions(packageKey,sources);
  const mappings=new Map(config.poolMappings.map(x=>[x.reference,x.modelId]));
  const created:string[]=[];
  for(const entry of input.entries){
   const {reference,brand,name,year,modelId}=entry;
   const spec=blindBoxLaunchPackage(packageKey).models.find(x=>x.reference===reference);
   const matches=options.find(x=>x.reference===reference)?.options;
   const pending=!config.poolRows||config.poolRows.some(r=>r.reference===reference&&r.year===year&&r.modelId===null);
   ensure(pending&&spec&&spec.brand===brand&&spec.label===name&&spec.year===year&&!mappings.has(reference)&&
    matches&&(modelId===null?matches.length===0:matches.length===1&&matches[0].modelId===modelId),
    409,'DRAW_ARCHIVE_CHANGED','车型或年款已变化，请刷新车池后逐项核对');
   if(modelId){mappings.set(reference,modelId);continue;}
   const data={brand,name,modelYear:year,powertrainType:'FUEL' as const};
   const child={...data,revision:0,idempotencyKey:hash([versionId,reference,input.idempotencyKey])};
   const model=await modelCommand(tx,actor,undefined,'CREATE',child,async()=>{
    const result=await tx.modelDefinition.create({data});
    await audit(tx,actor.id,'CREATE','model-definitions',result.id,{changes:data,modelYearBefore:null,modelYearAfter:year,revision:result.revision,versionId,reference});
    return result;
   });
   created.push(model.id);mappings.set(reference,model.id);
  }
  const configuration=config.poolRows?
   managedConfig(config,config.poolRows.map(r=>r.reference&&mappings.has(r.reference)?{...r,modelId:mappings.get(r.reference)!}:r)):
   blindBoxPackageConfiguration.parse({...config,poolMappings:[...mappings].map(([reference,modelId])=>({reference,modelId})).sort((a,b)=>a.reference-b.reference)});
  if(configuration.poolRows)verifyPoolDraft(configuration,(await readSources(tx,configuration)).models);
  assertBlindBoxDraftReferences(packageKey,configuration);
  const saved=await tx.luxuryBlindBoxPackageVersion.update({
   where:{id:row.id,revision:input.revision,status:'DRAFT'},data:{configuration,revision:{increment:1}},
  });
  await audit(tx,actor.id,'POOL_ARCHIVES','luxury-blind-box-packages',row.id,{packageKey,created,version:row.version,revision:saved.revision,links:configuration.poolRows??configuration.poolMappings});
  return versionDto(saved);
 }) as Promise<ReturnType<typeof versionDto>>;
}

async function lockPublicationSources(tx:Tx,config:BlindBoxPackageConfiguration){
 const documents=[...new Set(Object.values(config.documents))].sort();
 if(documents.length)await tx.$queryRaw(Prisma.sql`SELECT id FROM "LegalDocument" WHERE id IN (${Prisma.join(documents)}) ORDER BY id FOR SHARE`);
 const models=configuredIds(config).sort();
 if(models.length)await tx.$queryRaw(Prisma.sql`SELECT id FROM "ModelDefinition" WHERE id IN (${Prisma.join(models)}) ORDER BY id FOR SHARE`);
}

export async function publishBlindBoxPackage(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,versionId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'goods',true);
 const input=command.parse(raw);
 await lockPackage(tx,packageKey);
 return archiveCommand(tx,actor,`blind-box-package:${packageKey}:${versionId}`,'PUBLISH',input,async()=>{
  const row=await latest(tx,packageKey);
  requireLatestDraft(row,versionId,input.revision);
  const config=blindBoxPackageConfiguration.parse(row.configuration);
  await lockPublicationSources(tx,config);
  if(config.ruleVersionId===flexRule)await currentDrawNotice(tx);
  const now=new Date();
  const {snapshot,blockers}=buildBlindBoxPackagePublication(packageKey,row.version,config,await readSources(tx,config),now);
  if(!snapshot)throw new HttpException({error:{code:'BLIND_BOX_PACKAGE_PUBLISH_BLOCKED',message:'请先处理盲盒包的发布阻断项',blockers}},409);
  // Publishing moves only the customer-facing selection. Previous versions keep their explicit status.
  const saved=await tx.luxuryBlindBoxPackageVersion.update({
   where:{id:row.id,revision:input.revision,status:'DRAFT'},
   data:{snapshot,snapshotHash:snapshot.snapshotHash,status:'PUBLISHED',revision:{increment:1},publishedBy:actor.id,publishedAt:now},
  });
  await audit(tx,actor.id,'PUBLISH','luxury-blind-box-packages',saved.id,{packageKey,version:saved.version,snapshotHash:snapshot.snapshotHash});
  return versionDto(saved);
 }) as Promise<ReturnType<typeof versionDto>>;
}

const availabilityCommand=command.extend({
 reason:z.string().trim().min(1).max(300).refine(v=>!v.includes('\0')),
 salesVersionId:sourceId,confirmed:z.literal(true),
});

export async function setPackageAvailability(tx:Tx,actor:StaffActor,packageKey:BlindBoxPackageKey,
 versionId:string,action:'SUSPEND'|'RESUME',raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 await requireCurrentStaff(tx,actor,'goods',true);
 const input=availabilityCommand.parse(raw);
 await lockPackage(tx,packageKey);
 return archiveCommand(tx,actor,`blind-box-package:${packageKey}:${versionId}`,action,input,async()=>{
  const head=await latestDrawPublication(tx,packageKey);
  const row=await tx.luxuryBlindBoxPackageVersion.findFirst({where:{id:versionId,packageKey}});
  const resume=action==='RESUME';
  ensure(head&&head.id===input.salesVersionId&&row&&row.revision===input.revision&&row.status===(resume?'SUSPENDED':'PUBLISHED'),
   409,'REVISION_CONFLICT','套餐的启用状态或对客版本已变化，请刷新核对');
  if(resume)await verifiedPublication(tx,row);
  const status=resume?'PUBLISHED':'SUSPENDED';
  const saved=await tx.luxuryBlindBoxPackageVersion.update({
   where:{id:row.id,revision:input.revision,status:row.status},data:{status,revision:{increment:1}},
  });
  await audit(tx,actor.id,action,'luxury-blind-box-packages',row.id,{
   packageKey,version:row.version,revision:saved.revision,previousStatus:row.status,status,
   salesVersionId:head.id,snapshotHash:row.snapshotHash,reason:input.reason,
  });
  return versionDto(saved);
 }) as Promise<ReturnType<typeof versionDto>>;
}

// Validate an exact enabled source without implicitly replacing it with a newer one.
export async function readPublishedBlindBoxPackage(tx:Tx,versionId:string){
 const row=await tx.luxuryBlindBoxPackageVersion.findFirst({
  where:{id:versionId,status:'PUBLISHED',publishedAt:{lte:new Date()},publishedBy:{not:null}},
 });
 ensure(row,409,'BLIND_BOX_PACKAGE_UNAVAILABLE','该盲盒包版本暂不可预订');
 return verifiedPublication(tx,row);
}

async function verifiedPublication(tx:Tx,row:LuxuryBlindBoxPackageVersion){
 ensure(row.publishedAt&&row.publishedAt<=new Date()&&row.publishedBy&&!row.retiredAt,409,'BLIND_BOX_PACKAGE_UNAVAILABLE');
 const snapshot=parseBlindBoxPackageSnapshot(row.snapshot);
 ensure(row.snapshotHash===snapshot.snapshotHash&&row.packageKey===snapshot.packageKey&&row.version===snapshot.version,
  409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','盲盒包版本与冻结来源不一致');
 if(snapshot.ruleVersionId===flexRule)await currentDrawNotice(tx);
 const sourceDocuments=await tx.legalDocument.findMany({where:{id:{in:Object.values(snapshot.documents).map(doc=>doc.id)}}});
 const now=new Date();
 ensure(blindBoxDocumentRoles.filter(role=>snapshot.documents[role]).every(role=>{
  const frozen=snapshot.documents[role]!;
  const current=approvedBlindBoxDocument(sourceDocuments.find(document=>document.id===frozen.id),role,now);
  return current?.version===frozen.version&&current.contentHash===frozen.contentHash;
 }),409,'BLIND_BOX_PACKAGE_UNAVAILABLE','盲盒包文书版本已变化，请联系运营核对');
 return {id:row.id,...snapshot};
}
