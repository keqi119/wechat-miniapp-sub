import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {assertNotAssetFiles} from '../files/asset-files';
import {simpleCooperationDocumentType,validateSimpleCooperationTemplateBody} from '../operations/simple-cooperation-template';
import {shanghaiDay} from '../usage/rules';
import type {PartnerActor} from '../partners/types';
import {simpleCooperationFileWhere} from './cooperation-file-reference';
export {simpleCooperationFileWhere} from './cooperation-file-reference';

export const SIMPLE_COOPERATION_SCHEMA='NINDA_SIMPLE_COOPERATION_V1';
export type CooperationSourceFile={fileId:string;sha256:string;size:number;mimeType:string;name:string};
export type CooperationTemplateRef={id:string;version:number;hash:string};
export const isSimpleElectronicCooperation=(version:any)=>version?.executionMode==='ELECTRONIC'&&version?.electronicTerms?.schema===SIMPLE_COOPERATION_SCHEMA;
export function cooperationTemplateRef(version:any):CooperationTemplateRef|undefined{
 return isSimpleElectronicCooperation(version)?version.electronicTerms.template:undefined;
}
export function cooperationSourceFiles(version:any):CooperationSourceFile[]{return isSimpleElectronicCooperation(version)&&Array.isArray(version.electronicTerms.sourceFiles)?version.electronicTerms.sourceFiles:[];}
export function agreementFileIds(version:any):string[]{return isSimpleElectronicCooperation(version)?cooperationSourceFiles(version).map(file=>file.fileId):version.fileIds||[];}

async function readApprovedTemplate(tx:any,id:string,prepared=false){
 const document=await tx.legalDocument.findUnique({where:{id}});
 ensure(document?.type===simpleCooperationDocumentType&&(document.status==='PUBLISHED'||prepared&&document.status==='RETIRED')&&document.confirmedBy&&document.confirmedAt,
  409,'SIMPLE_COOPERATION_TEMPLATE_NOT_APPROVED','请选用已审定启用的公用车辆合作协议模板');
 const body=validateSimpleCooperationTemplateBody(document.content);
 return {ref:{id:document.id,version:document.version,hash:hash(document.content)} as CooperationTemplateRef,title:document.title as string,body};
}

export function requireApprovedSimpleCooperationTemplate(tx:any,id:string){
 return readApprovedTemplate(tx,id);
}

export async function requireCurrentSimpleCooperationTemplate(tx:any,version:any,now=new Date(),archiveVersion?:any){
 const reference=cooperationTemplateRef(version);
 ensure(reference&&typeof reference.id==='string'&&Number.isInteger(reference.version)&&/^[a-f0-9]{64}$/.test(reference.hash)&&!cooperationSourceFiles(version).length,
  409,'SIMPLE_COOPERATION_SOURCE','合作协议须使用本版所选模板或已登记的协议原件');
 ensure(version.validFrom&&version.validUntil&&version.validFrom<=version.validUntil,409,'SIMPLE_COOPERATION_PERIOD','请补齐合作起止日');
 ensure(version.validUntil>=shanghaiDay(now),409,'SIMPLE_AGREEMENT_EXPIRED','合作协议止日已过，请更新草稿');
 const scope=archiveVersion?.scopeSnapshot,frozen=scope?.cooperationTemplate;
 if(archiveVersion)ensure(
  archiveVersion.executionMode==='ELECTRONIC'&&archiveVersion.sourceFileId&&archiveVersion.businessSnapshotHash===version.contentHash&&
  archiveVersion.templateId===reference.id&&archiveVersion.templateVersion===reference.version&&scope?.sourceKind==='TEMPLATED_COOPERATION'&&
  scope.simpleCooperation?.versionId===version.id&&scope.templateHash===reference.hash&&frozen?.id===reference.id&&
  frozen.version===reference.version&&frozen.hash===reference.hash&&typeof frozen.title==='string',
  409,'SIMPLE_COOPERATION_TEMPLATE_CHANGED','本版签署原稿与冻结模板不一致，请核对协议草稿');
 const template=await readApprovedTemplate(tx,reference.id,!!archiveVersion);
 ensure(template.ref.version===reference.version&&template.ref.hash===reference.hash&&(!frozen||frozen.title===template.title),
  409,'SIMPLE_COOPERATION_TEMPLATE_CHANGED','已选模板的正文或版本已变化，请核对协议草稿');
 return template;
}

/** Uploads are private original agreement material, never an already signed electronic archive. */
export async function registerSimpleCooperationFiles(tx:any,actor:PartnerActor,ownerId:string,ids:string[]):Promise<CooperationSourceFile[]>{
 if(!ids.length)return[];
 // Different partner transactions must not concurrently claim the same unbound original.
 for(const fileId of [...ids].sort())await tx.$queryRaw`SELECT id FROM "StoredFile" WHERE id=${fileId} FOR UPDATE`;
 await assertNotAssetFiles(tx,ids);
 const files=await tx.storedFile.findMany({where:{id:{in:ids}}});
 ensure(files.length===ids.length&&files.every((file:any)=>file.adminId&&!file.customerId&&['contract','evidence','offline-archive'].includes(file.purpose)&&['application/pdf','image/png','image/jpeg'].includes(file.mimeType)&&/^[a-f0-9]{64}$/.test(file.sha256||'')),409,'SIMPLE_AGREEMENT_FILES','协议文件缺失或格式不受支持');
 for(const file of files){
  const references=await tx.partnerAgreementVersion.findMany({where:simpleCooperationFileWhere(file.id),select:{ownerId:true}});
  ensure(references.every((row:any)=>row.ownerId===ownerId)&&(file.adminId===actor.id||references.some((row:any)=>row.ownerId===ownerId)),403,'SIMPLE_AGREEMENT_FILE_SCOPE','请使用本人上传或本合作商已有的协议文件');
  if(file.purpose==='offline-archive')ensure(await tx.archiveFile.count({where:{fileId:file.id,version:{archive:{ownerId,kind:'OWNER_COOPERATION'}}}}),403,'SIMPLE_AGREEMENT_FILE_SCOPE','历史协议文件须属于本合作商');
 }
 return ids.map(fileId=>{const file=files.find((file:any)=>file.id===fileId);return{fileId,sha256:file.sha256,size:file.size,mimeType:file.mimeType,name:file.name};});
}

export async function assertSimpleCooperationFilesCurrent(tx:any,version:any){
 const sources=cooperationSourceFiles(version),ids=sources.map(file=>file.fileId);
 ensure(sources.length>0&&new Set(ids).size===ids.length,409,'SIMPLE_AGREEMENT_FILES','请登记合作协议原件');
 await assertNotAssetFiles(tx,ids);
 const files=await tx.storedFile.findMany({where:{id:{in:ids}}});
 ensure(files.length===sources.length&&sources.every(source=>files.some((file:any)=>file.id===source.fileId&&file.sha256===source.sha256&&file.size===source.size&&file.mimeType===source.mimeType&&file.adminId&&!file.customerId)),409,'SIMPLE_AGREEMENT_FILES','合作协议原件已变化或不存在');
 return sources;
}
