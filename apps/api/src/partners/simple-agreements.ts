import type {Prisma} from '@prisma/client';
import {HttpException} from '@nestjs/common';
import {assertLegacyReplacement,readSignedWindow} from './luxury-periods';
import {readLuxuryTerms,vehicleTermFor,type TermRange} from './luxury-terms';
import {canonicalHash} from '../customers/types';
import {changeIdentityMaterials} from '../owner-signing/identity-materials';
import {readPartnerEnterpriseVerifications} from './enterprise-verification';
import {enterpriseContractProfileInput} from '../contract-terms/types';
import {ensure} from '../common/errors';
import {z} from 'zod';
import {audit,hash} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {requireSimplePartnerOperator} from './simple-access';
import type {PartnerActor} from './types';
import {readableFileName} from '../files/filename';
import {assertNotAssetFiles} from '../files/asset-files';
import {electronicCooperationMode,electronicCooperationMissingFields,saveElectronicCooperationDraft,requireElectronicCooperationProof} from '../electronic-documents/cooperation';
import {agreementFileIds,simpleCooperationFileWhere} from '../electronic-documents/simple-cooperation-files';
import {endPartnerCooperation} from './cooperation-exit';
import {assertCooperationVehicleRelease} from './cooperation-binding';

export type SimpleAgreementRange={startDate:string;endDate:string};
export type SimpleAgreementSnapshot={mode:'SIMPLE_AGREEMENT';ownerId:string;agreementId:string;agreementVersionId:string;versionId:string;contentHash:string;title:string;partnerRateBps:number;vehicleId:string;modelId:string|null;modelName:string;plateNumber:string;validFrom:string|null;validUntil:string|null};
const validFile=(file:any)=>!!file?.adminId&&!file.customerId&&['contract','evidence','offline-archive'].includes(file.purpose)&&['application/pdf','image/png','image/jpeg'].includes(file.mimeType)&&/^[a-f0-9]{64}$/.test(file.sha256||'');
const id=z.string().trim().min(1).max(128),command={revision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(128)};
const optionalText=(max:number)=>z.string().trim().max(max).optional().default('');
export const simplePartnerProfileInput=z.object({contractProfile:enterpriseContractProfileInput.optional(),name:z.string().trim().min(1).max(200),subjectType:z.enum(['ENTERPRISE','INDIVIDUAL']).default('ENTERPRISE'),creditCode:z.union([z.string().regex(/^[A-Z0-9]{18}$/),z.literal(''),z.null()]).optional().transform(value=>value||null),address:optionalText(300),contactPhone:z.string().trim().refine(v=>!v||/^[+\d ()-]{5,30}$/.test(v),'联系电话格式不正确').optional().default(''),ordinaryContactPhone:optionalText(30)}).strict().refine(value=>value.subjectType!=='INDIVIDUAL'||value.creditCode===null,'个人主体不能填写企业信用代码');
export const simpleAgreementInput=z.object({...command,agreementId:id.optional(),status:z.enum(['ACTIVE','DRAFT']),title:optionalText(200),referenceNumber:optionalText(100),fileIds:z.array(id).max(30).default([]),vehicleIds:z.array(id).max(500).default([]),partnerRateBps:z.number().int().min(0).max(10000).nullable().optional(),validFrom:z.iso.date().nullable().optional(),validUntil:z.iso.date().nullable().optional(),notes:optionalText(2000),replacements:z.array(z.object({vehicleId:id,agreementId:id,revision:z.number().int().nonnegative()}).strict()).max(500).default([])}).strict().refine(value=>!value.validFrom||!value.validUntil||value.validUntil>=value.validFrom,'协议结束日期不得早于开始日期').refine(value=>new Set(value.fileIds).size===value.fileIds.length&&new Set(value.vehicleIds).size===value.vehicleIds.length&&new Set(value.replacements.map(r=>r.vehicleId)).size===value.replacements.length,'文件、车辆或替换确认不能重复');
export function simpleAgreementMissingFields(version:any):string[]{if(version?.executionMode==='ELECTRONIC')return electronicCooperationMissingFields(version);return[...(!version?.fileIds?.length?['fileIds']:[]),...(version?.partnerRateBps===undefined||version?.partnerRateBps===null?['partnerRateBps']:[]),...(!version?.vehicleIds?.length?['vehicleIds']:[])];}

async function commandRun(tx:any,actor:PartnerActor,ownerId:string,action:string,input:any,operation:()=>Promise<any>){
 await requireSimplePartnerOperator(tx,actor);
 const lockKey=`simple-partner:${actor.id}:${ownerId}:${action}:${input.idempotencyKey}`;
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
 const result=await archiveCommand(tx,actor,`simple-partner:${ownerId}`,action,input,operation);
 await assertNotAssetFiles(tx,[...new Set<string>((result.versions||[]).flatMap((v:any)=>v.fileIds||[]))]);return result;
}
async function ownerRecord(tx:any,ownerId:string,lock=false){
 if(lock)await tx.$queryRaw`SELECT id FROM "VehicleOwner" WHERE id = ${ownerId} FOR UPDATE`;
 const owner=await tx.vehicleOwner.findUnique({where:{id:ownerId}});ensure(owner,404,'NOT_FOUND','合作商不存在');return owner;
}
async function agreementDto(tx:any,agreement:any){
 // displayTitle is presentation only; title/contentHash retain the exact immutable version facts.
 const storedVersions=await tx.partnerAgreementVersion.findMany({
  where:{agreementId:agreement.id,ownerId:agreement.ownerId},orderBy:{version:'desc'},
  include:{electronicTask:{select:{status:true}},sealGrants:{select:{id:true},take:1}},
 });
 const versions=storedVersions.map(({electronicTask,sealGrants,...version}:any)=>({
  ...version,fileIds:agreementFileIds(version),displayTitle:readableFileName(version.title),signingTaskStatus:electronicTask?.status??null,
  allowedActions:{discard:isDiscardableDraft(agreement,version)&&!electronicTask&&!sealGrants?.length},
 }));
 const currentVersion=versions.find((version:any)=>version.status!=='VOID'&&version.id===agreement.currentVersionId)||null;
 // Discarding the latest draft cannot restore a superseded draft or its proposed vehicles.
 const latestVersion=versions[0]?.status==='VOID'?currentVersion:versions[0]??null;
 const ids=[...new Set(versions.flatMap((row:any)=>row.fileIds))];
 await assertNotAssetFiles(tx,ids as string[]);
 const files=await tx.storedFile.findMany({where:{id:{in:ids}},select:{id:true,name:true,mimeType:true,size:true}});
 const discarded=agreement.status==='DRAFT'&&versions[0]?.status==='VOID'&&!latestVersion&&storedVersions.every((version:any)=>
  ['DRAFT','VOID'].includes(version.status)&&!version.electronicTask&&!version.sealGrants?.length,
 );
 return{...agreement,currentVersion,latestVersion,versions,discarded,files:files.map((file:any)=>({...file,name:readableFileName(file.name)})),missingFields:latestVersion?simpleAgreementMissingFields(latestVersion):[]};
}
function isDiscardableDraft(agreement:{status:string;currentVersionId:string|null},version:{id:string;executionMode:string;status:string}){
 return ['ELECTRONIC','OFFLINE'].includes(version.executionMode)&&version.status==='DRAFT'&&
  (agreement.status==='DRAFT'||agreement.currentVersionId!==version.id);
}
async function registrationFiles(tx:any,actor:PartnerActor,ownerId:string,ids:string[]){
 if(!ids.length)return[];
 const files=await tx.storedFile.findMany({where:{id:{in:ids}}});
 ensure(files.length===ids.length&&files.every(validFile),409,'SIMPLE_AGREEMENT_FILES','协议文件缺失或格式不受支持');
 for(const file of files){
  const references=await tx.partnerAgreementVersion.findMany({where:simpleCooperationFileWhere(file.id),select:{ownerId:true}});
  ensure(references.every((row:any)=>row.ownerId===ownerId)&&((file.adminId===actor.id)||references.some((row:any)=>row.ownerId===ownerId)),403,'SIMPLE_AGREEMENT_FILE_SCOPE','请使用本人上传或本合作商已有的协议文件');
  if(file.purpose==='offline-archive')ensure(await tx.archiveFile.count({where:{fileId:file.id,version:{archive:{ownerId,kind:'OWNER_COOPERATION'}}}}),403,'SIMPLE_AGREEMENT_FILE_SCOPE','历史协议文件须属于本合作商');
 }
 await assertNotAssetFiles(tx,ids);
 return files;
}

/** Call only after the caller has established its admin role or portal company scope. */
export async function readSimpleAgreementFile(tx:any,ownerId:string,agreementId:string,fileId:string){
 const agreement=await tx.partnerAgreement.findFirst({where:{id:agreementId,ownerId}});
 ensure(agreement&&await tx.partnerAgreementVersion.count({where:{agreementId,ownerId,...simpleCooperationFileWhere(fileId)}}),404,'NOT_FOUND','协议文件不存在');
 const file=await tx.storedFile.findUnique({where:{id:fileId}});ensure(file&&validFile(file),404,'NOT_FOUND','协议文件不存在');await assertNotAssetFiles(tx,[fileId]);return file;
}

/** Administrative source registration only; drafts never become effective portal or revenue bindings. */
async function pendingPartnerVehicles(tx:any,owner:any,effectiveVehicleIds:Set<string>){
 if(owner.status==='SUSPENDED')return[];
 const agreements=await tx.partnerAgreement.findMany({where:{ownerId:owner.id,status:'DRAFT'},orderBy:{id:'asc'}}),pending=new Map<string,any>();
 for(const agreement of agreements){
  if(agreement.ownerId!==owner.id||agreement.status!=='DRAFT')continue;
  const [version]=await tx.partnerAgreementVersion.findMany({where:{agreementId:agreement.id},orderBy:{version:'desc'},take:1});
  if(!version||version.ownerId!==owner.id||version.agreementId!==agreement.id||version.status!=='DRAFT')continue;
  for(const vehicleId of new Set<string>(version.vehicleIds||[])){
   if(effectiveVehicleIds.has(vehicleId))continue;
   const row=pending.get(vehicleId)||{ownerId:owner.id,vehicleId,active:false,status:'DRAFT',agreements:[]};
   row.agreements.push({id:agreement.id,versionId:version.id,version:version.version,title:readableFileName(version.title)});pending.set(vehicleId,row);
  }
 }
 const rows=await Promise.all([...pending.values()].map(async row=>({...row,vehicle:await tx.vehicle.findUnique({where:{id:row.vehicleId},select:{id:true,title:true,model:true,brand:true,plateNumber:true,vin:true,status:true}})})));
 return rows.filter(row=>row.vehicle?.id===row.vehicleId).sort((a,b)=>a.vehicleId.localeCompare(b.vehicleId));
}

// A read-only cache, local to one list operation and its transaction. Keep
// currentAgreement as the single authority for status, coverage and proof.
type Listing={binding:any;agreement:any;version:any;vehicle:any;owner:any;fileIds:Set<string>;proof:(version:any)=>Promise<any>};
async function listSummary(tx:any,owners:any[]){
 const byId=(items:any[])=>new Map<string,any>(items.map(v=>[v.id,v]));
 const ids=owners.map(o=>o.id),byOwner=byId(owners);
 const [bindings,agreements]=await Promise.all([
  tx.partnerAgreementVehicle.findMany({where:{ownerId:{in:ids}}}),
  tx.partnerAgreement.findMany({where:{ownerId:{in:ids},status:{in:['ACTIVE','DRAFT']}}}),
 ]);
 const byAgreement=byId(agreements);
 const [versions,drafts]=await Promise.all([
  tx.partnerAgreementVersion.findMany({where:{id:{in:[...new Set(bindings.map((b:any)=>b.agreementVersionId))]}}}),
  tx.partnerAgreementVersion.findMany({where:{agreementId:{in:agreements.filter((a:any)=>a.status==='DRAFT').map((a:any)=>a.id)}},
   orderBy:{version:'desc'},select:{agreementId:true,ownerId:true,status:true,vehicleIds:true,version:true}}),
 ]);
 const latest=new Map<string,any>(),byVersion=byId(versions);
 for(const row of drafts)if(!latest.has(row.agreementId))latest.set(row.agreementId,row);
 const vehicleIds=new Set<string>([...bindings.map((b:any)=>b.vehicleId),...[...latest.values()].flatMap(v=>v.vehicleIds)]);
 const idsOnPaper=[...new Set<string>(versions.filter((v:any)=>v.executionMode!=='ELECTRONIC').flatMap((v:any)=>v.fileIds||[]))];
 const [vehicles,files]=await Promise.all([
  tx.vehicle.findMany({where:{id:{in:[...vehicleIds]}},select:{id:true,plateNumber:true,vin:true,year:true,brand:true,model:true,title:true,modelDefinitionId:true}}),
  idsOnPaper.length?tx.storedFile.findMany({where:{id:{in:idsOnPaper}},select:{id:true,adminId:true,customerId:true,purpose:true,mimeType:true,sha256:true}}):[],
 ]);
 const byVehicle=byId(vehicles),fileIds=new Set<string>(files.filter(validFile).map((f:any)=>f.id));
 const proofs=new Map<string,Promise<any>>();
 const proof=(version:any)=>{
  if(!proofs.has(version.id))proofs.set(version.id,requireElectronicCooperationProof(tx,version));
  return proofs.get(version.id)!;
 };
 const summary=new Map(owners.map(o=>[o.id,{active:new Set<string>(),pending:new Set<string>(),agreements:new Set<string>()}]));
 const checkedFiles=new Set<string>(),now=new Date(),range={startsAt:now,endsAt:new Date(+now+1)};
 for(const binding of bindings){
  const {vehicleId,ownerId,agreementId,agreementVersionId}=binding;
  const owner=byOwner.get(ownerId),version=byVersion.get(agreementVersionId);
  const source=await currentAgreement(tx,vehicleId,true,range,
   {binding,owner,agreement:byAgreement.get(agreementId),version,vehicle:byVehicle.get(vehicleId),fileIds,proof});
  if(!source)continue;
  if(version.executionMode!=='ELECTRONIC')for(const id of version.fileIds)checkedFiles.add(id);
  summary.get(ownerId)!.active.add(vehicleId);summary.get(ownerId)!.agreements.add(agreementId);
 }
 // All five private-file checks run for the union before any results leave this read.
 await assertNotAssetFiles(tx,[...checkedFiles]);
 for(const [agreementId,v] of latest){
  const owner=byOwner.get(v.ownerId),agreement=byAgreement.get(agreementId);
  if(!owner||owner.status==='SUSPENDED'||agreement?.status!=='DRAFT'||v.status!=='DRAFT'||agreement.ownerId!==owner.id)continue;
  const stats=summary.get(owner.id)!;
  for(const id of v.vehicleIds)if(byVehicle.has(id)&&!stats.active.has(id))stats.pending.add(id);
 }
 return summary;
}

export class SimpleAgreementService{
 async list(tx:any,actor:PartnerActor){
  await requireSimplePartnerOperator(tx,actor);const owners=await tx.vehicleOwner.findMany({orderBy:{createdAt:'desc'},take:500});
  const verifications=await readPartnerEnterpriseVerifications(tx,owners);
  const summaries=await listSummary(tx,owners);
  return owners.map((owner:any)=>{
   const counts=summaries.get(owner.id)!;
   return{...owner,enterpriseVerification:verifications.get(owner.id),agreementCount:counts.agreements.size,
    vehicleCount:counts.active.size,pendingVehicleCount:counts.pending.size};
  });
 }
 async detail(tx:any,actor:PartnerActor,ownerId:string){
  await requireSimplePartnerOperator(tx,actor);const owner=await ownerRecord(tx,ownerId),agreements=await this.agreements(tx,actor,ownerId),bindings=await tx.partnerAgreementVehicle.findMany({where:{ownerId}});
  const vehicles=await Promise.all(bindings.map(async(binding:any)=>{
   const [vehicle,snapshot]=await Promise.all([tx.vehicle.findUnique({where:{id:binding.vehicleId},include:{modelDefinition:true}}),readLuxuryAgreementSnapshot(tx,binding.vehicleId)]);
   const active=snapshot?.ownerId===ownerId&&snapshot.agreementId===binding.agreementId&&snapshot.agreementVersionId===binding.agreementVersionId;
   return{...binding,vehicle,active,...(active&&snapshot.luxuryTerm?{luxuryTerm:snapshot.luxuryTerm}:{})};
  }));
  const assignments=await tx.partnerAgreementVehicle.findMany();
  // Only current linkage metadata is needed for the replacement check. An
  // unbounded series of 3N queries could exhaust the transaction before save.
  const ids=(key:string)=>Array.from(new Set<string>(assignments.map((b:any)=>b[key])));
  const indexed=(rows:any[])=>new Map(rows.map(r=>[r.id,r] as const));
  const [currentById,versionById,ownerById]=await Promise.all([
   tx.partnerAgreement.findMany({where:{id:{in:ids('agreementId')}},select:{id:true,status:true,currentVersionId:true,ownerId:true}}).then(indexed),
   tx.partnerAgreementVersion.findMany({where:{id:{in:ids('agreementVersionId')}},select:{id:true,title:true,status:true,agreementId:true,ownerId:true,vehicleIds:true}}).then(indexed),
   tx.vehicleOwner.findMany({where:{id:{in:ids('ownerId')}},select:{id:true,name:true}}).then(indexed),
  ]);
  const vehicleAssignments=assignments.map((binding:any)=>{
   const current=currentById.get(binding.agreementId),version=versionById.get(binding.agreementVersionId);
   const matches=current?.ownerId===binding.ownerId&&version?.ownerId===binding.ownerId&&version?.agreementId===binding.agreementId;
   return{vehicleId:binding.vehicleId,ownerId:binding.ownerId,ownerName:ownerById.get(binding.ownerId)?.name||'',
    agreementId:binding.agreementId,agreementTitle:readableFileName(matches?version.title||'':''),revision:binding.revision,
    active:!binding.releasedAt&&matches&&current.status==='ACTIVE'&&current.currentVersionId===version.id&&
     version.status==='ACTIVE'&&version.vehicleIds.includes(binding.vehicleId)};
  });
  const simpleVehicles=new Set(assignments.map((binding:any)=>binding.vehicleId)),legacy=await tx.ownerVehicle.findMany({where:{status:'APPROVED',reviewedBy:{not:null},reviewedAt:{not:null}},include:{owner:true}});
  for(const binding of legacy)if(!simpleVehicles.has(binding.vehicleId)&&binding.owner?.status!=='SUSPENDED')vehicleAssignments.push({vehicleId:binding.vehicleId,ownerId:binding.ownerId,ownerName:binding.owner?.name||'',agreementId:`legacy:${binding.id}`,agreementTitle:'历史有效合作关系',revision:binding.revision,active:true});
  const effective=vehicles.filter(vehicle=>vehicle.active);
  const pendingVehicles=await pendingPartnerVehicles(tx,owner,new Set<string>(effective.map(vehicle=>vehicle.vehicleId)));
  const verifications=await readPartnerEnterpriseVerifications(tx,[owner]);
  return{...owner,authorizationScopeVersion:Number(process.env.OWNER_AUTHORIZATION_SCOPE_VERSION||1),enterpriseVerification:verifications.get(owner.id),agreements,vehicles,vehicleAssignments,pendingVehicles,pendingVehicleCount:pendingVehicles.length,agreementCount:new Set(effective.map(vehicle=>vehicle.agreementId)).size,vehicleCount:effective.length,allowedActions:{electronicCooperation:electronicCooperationMode(),editProfile:true,saveAgreement:owner.status!=='SUSPENDED',manageCompanyAdmin:true}};
 }
 async create(tx:any,actor:PartnerActor,raw:unknown){
  const input=z.object({profile:simplePartnerProfileInput,idempotencyKey:command.idempotencyKey}).strict().parse(raw);
  return commandRun(tx,actor,'NEW','CREATE',input,async()=>{const owner=await tx.vehicleOwner.create({data:{...input.profile,cooperationMode:'SIMPLE',createdBy:actor.id}});await audit(tx,actor.id,'PARTNER_SIMPLE_CREATED','partners',owner.id);return owner;});
 }
 async update(tx:any,actor:PartnerActor,ownerId:string,raw:unknown){
  const input=z.object({...command,profile:simplePartnerProfileInput}).strict().parse(raw);
  return commandRun(tx,actor,ownerId,'PROFILE',input,async()=>{const owner=await ownerRecord(tx,ownerId,true);ensure(owner.revision===input.revision,409,'REVISION_CONFLICT','合作商资料已变化');ensure(owner.subjectType===input.profile.subjectType,409,'PARTNER_SUBJECT_IMMUTABLE','主体类型不能原位修改');await changeIdentityMaterials(tx,actor.id,ownerId,input.profile);const result=await tx.vehicleOwner.update({where:{id:ownerId},data:{...input.profile,revision:{increment:1}}});await audit(tx,actor.id,'PARTNER_SIMPLE_PROFILE','partners',ownerId,{revision:result.revision});return result;});
 }
 async agreements(tx:any,actor:PartnerActor,ownerId:string){
  await requireSimplePartnerOperator(tx,actor);await ownerRecord(tx,ownerId);
  const rows=await tx.partnerAgreement.findMany({where:{ownerId},orderBy:{createdAt:'desc'}});
  const agreements=await Promise.all(rows.map((row:any)=>agreementDto(tx,row)));
  return agreements.filter(row=>!row.discarded);
 }
 async save(tx:any,actor:PartnerActor,ownerId:string,raw:unknown){
  if(electronicCooperationMode()){const result=await saveElectronicCooperationDraft(tx,actor,ownerId,raw);return agreementDto(tx,result.agreement);}
  const input=simpleAgreementInput.parse(raw);
  return commandRun(tx,actor,ownerId,`SAVE:${input.agreementId||'new'}`,input,async()=>{
   // Every registration writer takes vehicle locks in the same order before the owner lock.
   for(const vehicleId of [...input.vehicleIds].sort())await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
   const owner=await ownerRecord(tx,ownerId,true);ensure(owner.status!=='SUSPENDED',409,'PARTNER_SUSPENDED','合作商已停用');
   let agreement=input.agreementId?await tx.partnerAgreement.findUnique({where:{id:input.agreementId}}):null;
   ensure(!input.agreementId||agreement?.ownerId===ownerId,404,'NOT_FOUND','合作协议不存在');
   ensure((agreement?.revision||0)===input.revision,409,'REVISION_CONFLICT','合作协议已更新，请刷新');
   const missingFields=simpleAgreementMissingFields(input);ensure(input.status==='DRAFT'||missingFields.length===0,409,'SIMPLE_AGREEMENT_INCOMPLETE','有效协议须有协议文件、明确分润比例和关联车辆');
   const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());ensure(input.status==='DRAFT'||!input.validUntil||input.validUntil>=today,409,'SIMPLE_AGREEMENT_EXPIRED','已过期协议不能登记为当前有效协议');
   const files=await registrationFiles(tx,actor,ownerId,input.fileIds);
   for(const vehicleId of input.vehicleIds){
    ensure(await tx.vehicle.findUnique({where:{id:vehicleId}}),404,'NOT_FOUND','关联车辆不存在');
    if(input.status!=='ACTIVE')continue;
    const binding=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId}}),replacement=input.replacements.find(row=>row.vehicleId===vehicleId);
    const legacy=!binding?await tx.ownerVehicle.findUnique({where:{vehicleId},include:{owner:true}}):null;
    if(agreement)await assertCooperationVehicleRelease(tx,agreement.id,vehicleId,binding,replacement||(binding?.releasedAt?binding:undefined));
    if(replacement)ensure(binding?binding.agreementId===replacement.agreementId&&binding.revision===replacement.revision:legacy&&`legacy:${legacy.id}`===replacement.agreementId&&legacy.revision===replacement.revision,409,'REVISION_CONFLICT','车辆协议关系已变化，请重新确认替换');
    if(legacy?.status==='APPROVED'&&legacy.reviewedBy&&legacy.reviewedAt&&legacy.owner?.status!=='SUSPENDED')ensure(replacement,409,'SIMPLE_VEHICLE_CONFLICT','车辆已有历史有效合作归属，请明确确认替换');
    if(binding&&binding.agreementId!==agreement?.id){
     await assertLegacyReplacement(tx,binding);
     const existing=await tx.partnerAgreement.findUnique({where:{id:binding.agreementId}}),version=await tx.partnerAgreementVersion.findUnique({where:{id:binding.agreementVersionId}});
     const effective=!binding.releasedAt&&existing?.status==='ACTIVE'&&existing.currentVersionId===version?.id&&version?.status==='ACTIVE'&&version.vehicleIds.includes(vehicleId)&&(!version.validUntil||version.validUntil>=today);
     ensure(!effective||replacement,409,'SIMPLE_VEHICLE_CONFLICT','车辆已关联其他有效协议，请确认当前关系后明确替换');
    }
   }
   if(!agreement)agreement=await tx.partnerAgreement.create({data:{ownerId,createdBy:actor.id}});
   const latest=await tx.partnerAgreementVersion.findFirst({where:{agreementId:agreement.id},orderBy:{version:'desc'}});
   const content={status:input.status,title:input.title||readableFileName(files[0]?.name||''),referenceNumber:input.referenceNumber,fileIds:input.fileIds,vehicleIds:input.vehicleIds,partnerRateBps:input.partnerRateBps??null,validFrom:input.validFrom||null,validUntil:input.validUntil||null,notes:input.notes};
   const version=await tx.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId,version:(latest?.version||0)+1,...content,contentHash:hash({...content,fileHashes:input.fileIds.map(fileId=>({fileId,sha256:files.find((f:any)=>f.id===fileId)?.sha256}))}),createdBy:actor.id}});
   const preserveActive=input.status==='DRAFT'&&agreement.status==='ACTIVE';
   const result=await tx.partnerAgreement.update({where:{id:agreement.id},data:{revision:{increment:1},...(!preserveActive?{status:input.status,currentVersionId:version.id}:{})}});
   if(input.status==='ACTIVE'){
    await tx.vehicleOwner.update({where:{id:ownerId},data:{cooperationMode:'SIMPLE'}});
    for(const vehicleId of input.vehicleIds)await tx.partnerAgreementVehicle.upsert({where:{vehicleId},create:{vehicleId,ownerId,agreementId:agreement.id,agreementVersionId:version.id,assignedBy:actor.id},update:{ownerId,agreementId:agreement.id,agreementVersionId:version.id,assignedBy:actor.id,assignedAt:new Date(),releasedAt:null,revision:{increment:1}}});
    // Removed rows retain their last version as an invalid assignment and an ABA-safe revision.
   }
   await audit(tx,actor.id,'PARTNER_SIMPLE_AGREEMENT_SAVE','partner-agreements',agreement.id,{ownerId,versionId:version.id,status:input.status,replacements:input.replacements});return agreementDto(tx,result);
  });
 }
 async discardDraft(tx:any,actor:PartnerActor,ownerId:string,agreementId:string,versionId:string,raw:unknown){
  const input=z.object(command).strict().parse(raw);
  return commandRun(tx,actor,ownerId,`DISCARD_DRAFT:${agreementId}:${versionId}`,input,async()=>{
   const version=await tx.partnerAgreementVersion.findFirst({where:{id:versionId,ownerId,agreementId}});
   ensure(version,404,'NOT_FOUND','合作协议版本不存在');
   // Serialize with both preparation entry points before taking the existing owner/agreement locks.
   const kind=version.electronicTerms?.kind;
   if(['COOPERATION','COOPERATION_AMENDMENT','COOPERATION_TERMINATION'].includes(kind)){
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`electronic-prepare:${kind}:${versionId}`}))`;
   }
   await ownerRecord(tx,ownerId,true);
   await tx.$queryRaw`SELECT id FROM "PartnerAgreement" WHERE id=${agreementId} AND "ownerId"=${ownerId} FOR UPDATE`;
   const agreement=await tx.partnerAgreement.findUnique({where:{id:agreementId}});
   ensure(agreement?.ownerId===ownerId,404,'NOT_FOUND','合作协议不存在');
   ensure(agreement.revision===input.revision,409,'REVISION_CONFLICT','合作协议已变化，请刷新');
   ensure(isDiscardableDraft(agreement,version),409,'PARTNER_AGREEMENT_DRAFT_NOT_DISCARDABLE','仅可删除尚未签署或生效的合作草稿');
   const [task,grants,bindings]=await Promise.all([
    tx.electronicSigningTask.findUnique({where:{cooperationVersionId:versionId},select:{id:true}}),
    tx.electronicSealGrant.count({where:{cooperationVersionId:versionId,ownerId}}),
    tx.partnerAgreementVehicle.count({where:{agreementVersionId:versionId,agreementId,ownerId}}),
   ]);
   ensure(!task&&!grants,409,'PARTNER_AGREEMENT_DRAFT_HAS_SIGNING_TASK','该草稿已有签署任务，请在签署工作台处理');
   ensure(!bindings,409,'PARTNER_AGREEMENT_DRAFT_NOT_DISCARDABLE','该协议版本已有车辆关联');
   await tx.partnerAgreementVersion.update({where:{id:versionId,status:'DRAFT'},data:{status:'VOID'}});
   const result=await tx.partnerAgreement.update({where:{id:agreementId},data:{revision:{increment:1},
    ...(agreement.currentVersionId===versionId?{currentVersionId:null}:{}),
   }});
   await audit(tx,actor.id,'PARTNER_AGREEMENT_DRAFT_DISCARDED','partner-agreements',agreementId,{ownerId,versionId,version:version.version,revision:result.revision});
   return agreementDto(tx,result);
  });
 }
 async stop(tx:any,actor:PartnerActor,ownerId:string,agreementId:string,raw:unknown){
  ensure(!electronicCooperationMode(),409,'ELECTRONIC_COOPERATION_REQUIRED','合作终止请先准备双方电子终止协议');
  const input=z.object(command).strict().parse(raw);
  await endPartnerCooperation(tx,actor,ownerId,agreementId,{...input,reason:'后台停用合作协议'});
  return agreementDto(tx,await tx.partnerAgreement.findUnique({where:{id:agreementId}}));
 }
 readFile(tx:any,ownerId:string,agreementId:string,fileId:string){return readSimpleAgreementFile(tx,ownerId,agreementId,fileId);}
}

/** Pure reads: an invalid or stopped simple assignment must never reactivate legacy approvals. */
export async function hasSimpleAgreementScope(tx:any,vehicleId:string){
 if(await tx.partnerAgreementVehicle?.findUnique({where:{vehicleId}}))return true;
 const binding=await tx.ownerVehicle?.findUnique({where:{vehicleId}});
 return !!binding&&(await tx.vehicleOwner.findUnique({where:{id:binding.ownerId}}))?.cooperationMode==='SIMPLE';
}

/** Paper orders keep their frozen source; new electronic business also rechecks a historical source's current binding. */
export async function requireFrozenSimpleAgreement(tx:any,vehicleId:string,lessor:any,revenue:any,range:SimpleAgreementRange){
 const version=typeof lessor.agreementVersionId==='string'?await tx.partnerAgreementVersion.findUnique({where:{id:lessor.agreementVersionId}}):null;
 ensure(lessor.version===4&&lessor.mode==='SIMPLE_AGREEMENT'&&version?.status==='ACTIVE'&&version.ownerId===lessor.ownerId&&version.agreementId===lessor.agreementId&&version.contentHash===lessor.agreementHash&&version.vehicleIds.includes(vehicleId)&&version.partnerRateBps===lessor.partnerRateBps&&revenue?.mode==='SIMPLE_AGREEMENT'&&revenue.ownerId===version.ownerId&&revenue.vehicleId===vehicleId&&revenue.agreementId===version.agreementId&&revenue.agreementVersionId===version.id&&revenue.versionId===version.id&&revenue.contentHash===version.contentHash&&revenue.partnerRateBps===version.partnerRateBps&&Number.isInteger(version.partnerRateBps)&&version.partnerRateBps>=0&&version.partnerRateBps<=10000&&(!version.validFrom||version.validFrom<=range.startDate)&&(!version.validUntil||version.validUntil>=range.endDate),409,'SIMPLE_AGREEMENT_SNAPSHOT_MISMATCH','订单冻结的合作协议或比例凭据不一致');
 if(version.executionMode==='ELECTRONIC'){await requireElectronicCooperationProof(tx,version);return version;}
 const files=await tx.storedFile.findMany({where:{id:{in:version.fileIds}}});ensure(version.fileIds.length>0&&files.length===version.fileIds.length&&files.every(validFile),409,'SIMPLE_AGREEMENT_FILES','订单冻结的合作协议文件缺失');
 await assertNotAssetFiles(tx,version.fileIds);
 if(lessor.executionMode==='ELECTRONIC'){
  const [current,binding]=await Promise.all([readSimpleAgreementSnapshot(tx,vehicleId,range),tx.partnerAgreementVehicle.findUnique({where:{vehicleId}})]);
  ensure(current&&current.ownerId===version.ownerId&&current.agreementVersionId===version.id&&current.contentHash===version.contentHash&&binding?.revision===lessor.bindingRevision,409,'SIMPLE_AGREEMENT_SNAPSHOT_MISMATCH','当前有效合作协议或车辆关联与订单冻结来源不一致');
 }
 return version;
}

export type LuxuryAgreementSnapshot=Omit<SimpleAgreementSnapshot,'partnerRateBps'>&{
 partnerRateBps:number|null;
 luxuryTerm?:{schema:'LUXURY_COOPERATION_R4';mode:'FIXED_RENT'|'REVENUE_SHARE';number:string;version:string;
  vin:string;startsAt:string;endsAt:string;termHash:string;archiveVersionId:string;signedSha256:string}
};

// This is only for historical settlement. Never use a previous signed window to
// approve a new booking. The owner and the version come from the original line.
export async function historicalLuxuryWindow(tx:any,agreementVersionId:string,vehicleId:string,ownerId:string){
 const version=await tx.partnerAgreementVersion.findUnique({where:{id:agreementVersionId}});
 ensure(version&&version.ownerId===ownerId,409,'LUXURY_TERM_OWNER','车辆合作归属与原履约记录不一致');
 if(!readLuxuryTerms(version))return null;
 const [proof,exits]=await Promise.all([requireElectronicCooperationProof(tx,version),
  tx.partnerCooperationExit.findMany({where:{ownerId,agreementId:version.agreementId,agreementVersionId,OR:[{vehicleId},{vehicleId:null}]}})]);
 return readSignedWindow(version,vehicleId,proof,exits);
}

export async function readSimpleAgreementSnapshot(tx:any,vehicleId:string,range?:SimpleAgreementRange):Promise<SimpleAgreementSnapshot|null>{
 const source=await currentAgreement(tx,vehicleId,false,range);
 if(!source||source.luxuryTerm||source.partnerRateBps===null)return null;
 return {...source,partnerRateBps:source.partnerRateBps};
}
export async function readLuxuryAgreementSnapshot(tx:any,vehicleId:string,range?:TermRange,perVehicleRange?:TermRange):Promise<LuxuryAgreementSnapshot|null>{
 return currentAgreement(tx,vehicleId,true,range,undefined,false,perVehicleRange);
}
// Forecast returns the intersection for display. It must never authorize a booking.
export async function readLuxuryInventoryWindow(tx:any,vehicleId:string,from:Date,until:Date){
 if(!(from<until))return null;
 return currentAgreement(tx,vehicleId,true,{startsAt:from,endsAt:until},undefined,true);
}
// Use the same per-VIN agreement, archive and file checks as the booking
// reader. These projections live for one calendar read and never grant a hold.
export async function readLuxuryInventoryWindows(tx:Prisma.TransactionClient,vehicles:Map<string,Prisma.VehicleGetPayload<{include:{modelDefinition:true}}>>,from:Date,until:Date){
 return readAgreementBatch(tx,vehicles,from,until,'FORECAST');
}

// Preflight requires authorization for the full interval. Calendar projections
// can instead show partial overlap. Neither read replaces the checks on hold.
export async function readLuxuryReleaseAgreements(tx:Prisma.TransactionClient,vehicleIds:string[],from:Date,until:Date){
 if(!vehicleIds.length||!(from<until))return new Map<string,LuxuryAgreementSnapshot>();
 const cars=await tx.vehicle.findMany({where:{id:{in:vehicleIds}},include:{modelDefinition:true}});
 try{
  return await readAgreementBatch(tx,new Map(cars.map(car=>[car.id,car])),from,until,'RELEASE');
 }catch(error){
  // A restricted paper may belong to an inactive agreement. On that uncommon
  // path, preserve the exact per-car checks and fail on any applicable denial.
  if(!(error instanceof HttpException&&error.getStatus()===403))throw error;
  const selected=new Map<string,LuxuryAgreementSnapshot>();
  for(const id of vehicleIds){
   const grant=await readLuxuryAgreementSnapshot(tx,id,{startsAt:from,endsAt:until});
   if(grant)selected.set(id,grant);
  }
  return selected;
 }
}

async function readAgreementBatch(tx:Prisma.TransactionClient,vehicles:Map<string,Prisma.VehicleGetPayload<{include:{modelDefinition:true}}>>,
 from:Date,until:Date,purpose:'FORECAST'|'RELEASE'){
 const result=new Map<string,LuxuryAgreementSnapshot>();
 if(!vehicles.size||!(from<until))return result;
 const bindings=await tx.partnerAgreementVehicle.findMany({where:{vehicleId:{in:[...vehicles.keys()]},releasedAt:null}});
 if(!bindings.length)return result;
 const ids=(key:'agreementId'|'agreementVersionId'|'ownerId')=>[...new Set(bindings.map(b=>b[key]))];
 const [a,v,o]=await Promise.all([
  tx.partnerAgreement.findMany({where:{id:{in:ids('agreementId')}}}),
  tx.partnerAgreementVersion.findMany({where:{id:{in:ids('agreementVersionId')}}}),
  tx.vehicleOwner.findMany({where:{id:{in:ids('ownerId')}},select:{id:true,status:true}}),
 ]);
 const byId=<T extends {id:string}>(rows:T[])=>new Map(rows.map(r=>[r.id,r]));
 const agreements=byId(a),versions=byId(v),owners=byId(o);
 const paper=[...new Set(v.filter(r=>r.executionMode!=='ELECTRONIC').flatMap(r=>r.fileIds))];
 const files=paper.length?await tx.storedFile.findMany({where:{id:{in:paper}},select:{id:true,adminId:true,customerId:true,purpose:true,mimeType:true,sha256:true}}):[];
 const fileIds=new Set(files.filter(validFile).map(f=>f.id));
 // Isolate a blocked document without hiding the remaining fleet. Failures
 // unrelated to a private-file restriction still abort the read.
 async function checkFiles(batch:string[]):Promise<void>{
  if(!batch.length)return;
  try{await assertNotAssetFiles(tx,batch);}
  catch(error){
   if(purpose==='RELEASE'||!(error instanceof HttpException&&error.getStatus()===403))throw error;
   if(batch.length===1){fileIds.delete(batch[0]);return;}
   const mid=Math.floor(batch.length/2);
   await checkFiles(batch.slice(0,mid));await checkFiles(batch.slice(mid));
  }
 }
 await checkFiles([...fileIds]);
 const proofs=new Map<string,ReturnType<typeof requireElectronicCooperationProof>>();
 const proof:Listing['proof']=version=>{
  if(!proofs.has(version.id))proofs.set(version.id,requireElectronicCooperationProof(tx,version));
  return proofs.get(version.id)!;
 };
 for(const binding of bindings){
  const {vehicleId,agreementId,agreementVersionId,ownerId}=binding;
  const window=await currentAgreement(tx,vehicleId,true,{startsAt:from,endsAt:until},{
   binding,vehicle:vehicles.get(vehicleId),owner:owners.get(ownerId),agreement:agreements.get(agreementId),
   version:versions.get(agreementVersionId),fileIds,proof,
  },purpose==='FORECAST');
  if(window)result.set(vehicleId,window);
 }
 return result;
}

const chinaDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
async function currentAgreement(tx:any,vehicleId:string,allowLuxury:boolean,range?:TermRange,list?:Listing,forecast=false,perVehicleRange?:TermRange):Promise<LuxuryAgreementSnapshot|null>{
 const binding=list?list.binding:await tx.partnerAgreementVehicle?.findUnique({where:{vehicleId}});if(!binding||binding.releasedAt)return null;
 const [agreement,version,owner,vehicle]=list?[list.agreement,list.version,list.owner,list.vehicle]:await Promise.all([
  tx.partnerAgreement.findUnique({where:{id:binding.agreementId}}),tx.partnerAgreementVersion.findUnique({where:{id:binding.agreementVersionId}}),
  tx.vehicleOwner.findUnique({where:{id:binding.ownerId}}),tx.vehicle.findUnique({where:{id:vehicleId},include:{modelDefinition:true}})
 ]);
 if(!owner||owner.status==='SUSPENDED'||!vehicle||agreement?.status!=='ACTIVE'||agreement.ownerId!==owner.id||agreement.currentVersionId!==version?.id||version?.status!=='ACTIVE'||version.agreementId!==agreement.id||version.ownerId!==owner.id||!version.vehicleIds.includes(vehicleId))return null;
 const perVehicle=!!version.electronicTerms&&Object.hasOwn(version.electronicTerms,'luxury');
 const now=new Date(),period=(perVehicle?perVehicleRange:undefined)??range??{startsAt:now,endsAt:new Date(now.getTime()+1)};
 if('startsAt' in period&&!(period.startsAt<period.endsAt))return null;
 const start='startsAt' in period?chinaDate.format(period.startsAt):period.startDate;
 const end='endsAt' in period?chinaDate.format(new Date(period.endsAt.getTime()-1)):period.endDate;
 if(start>end||version.validFrom&&version.validFrom>(forecast?end:start)||version.validUntil&&version.validUntil<(forecast?start:end))return null;
 const base={mode:'SIMPLE_AGREEMENT' as const,ownerId:owner.id,agreementId:agreement.id,agreementVersionId:version.id,versionId:version.id,contentHash:version.contentHash,title:version.title,vehicleId,modelId:vehicle.modelDefinitionId||null,modelName:vehicle.modelDefinition?.name||vehicle.model||vehicle.title,plateNumber:vehicle.plateNumber||'',validFrom:version.validFrom||null,validUntil:version.validUntil||null};
 if(perVehicle){
  if(!allowLuxury)return null;
  try{
   const proof=await (list?list.proof(version):requireElectronicCooperationProof(tx,version));
   const window=readSignedWindow(version,vehicleId,proof,[]);
   if(!window)return null;
   const requested=forecast&&'startsAt' in period?{
    startsAt:new Date(Math.max(+window.startsAt,+period.startsAt)),
    endsAt:new Date(Math.min(+window.endsAt,+period.endsAt))}:period;
   const row=vehicleTermFor(version,vehicle,requested);if(!row)return null;
   if('startsAt' in requested?requested.startsAt<window.startsAt:requested.startDate<chinaDate.format(window.startsAt))return null;
   return{...base,partnerRateBps:row.mode==='REVENUE_SHARE'?row.partnerRateBps:null,
    luxuryTerm:{schema:'LUXURY_COOPERATION_R4',mode:row.mode,number:row.number,version:row.version,vin:row.vin,
     startsAt:window.startsAt.toISOString(),endsAt:window.endsAt.toISOString(),termHash:canonicalHash(row),
     archiveVersionId:window.archiveVersionId,signedSha256:window.signedSha256}};
  }catch{return null;}
 }
 if(!Number.isInteger(version.partnerRateBps)||version.partnerRateBps<0||version.partnerRateBps>10000)return null;
 if(version.executionMode==='ELECTRONIC'){try{await (list?list.proof(version):requireElectronicCooperationProof(tx,version));}catch{return null;}}
 else if(list){
  if(!version.fileIds.length||new Set(version.fileIds).size!==version.fileIds.length||!version.fileIds.every((id:string)=>list.fileIds.has(id)))return null;
 }
 else{if(!version.fileIds.length)return null;const files=await tx.storedFile.findMany({where:{id:{in:version.fileIds}}});if(files.length!==version.fileIds.length||!files.every(validFile))return null;await assertNotAssetFiles(tx,version.fileIds);}
 return{...base,partnerRateBps:version.partnerRateBps};
}
