import {assertLuxuryPeriods,assertLegacyReplacement} from '../partners/luxury-periods';
import {luxuryRegistrationGroups,readLuxuryTerms,assertLuxurySource} from '../partners/luxury-terms';
import {readFile,realpath} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import PDFKit from 'pdfkit';
import {PDFDocument} from 'pdf-lib';
import {ensure} from '../common/errors';
import {projectRoot} from '../common/config';
import {canonicalHash} from '../customers/types';
import {audit} from '../common/data';
import {assertCooperationVehicleRelease} from '../partners/cooperation-binding';
import {useCjkFont} from '../contract/pdf-font';
import {assertPartyDetails} from '../offline-documents/parties';
import {resolveSigningParties} from './identities';
import {createElectronicTask} from './repository';
import {assertElectronicParties} from './policy';
import {assertSimpleCooperationFilesCurrent,cooperationSourceFiles,cooperationTemplateRef,requireCurrentSimpleCooperationTemplate,SIMPLE_COOPERATION_SCHEMA,type CooperationSourceFile} from './simple-cooperation-files';
import type {ElectronicPreparationContext,ElectronicPreparationOptions} from './prepare';
import type {ElectronicPosition} from './provider';
import type {SignerRole} from './types';
import type {ContractPdfArtifactWriterService} from '../contract/contract-pdf-artifact-writer.service';

export const SIMPLE_COOPERATION_DOCUMENT='SIMPLE_COOPERATION_DOCUMENT_V1';
export function simpleCooperationSnapshot(version:any){
 const template=cooperationTemplateRef(version),luxury=readLuxuryTerms(version);
 return{schema:SIMPLE_COOPERATION_SCHEMA,versionId:version.id,agreementId:version.agreementId,ownerId:version.ownerId,title:version.title,referenceNumber:version.referenceNumber,partnerRateBps:version.partnerRateBps,validFrom:version.validFrom,validUntil:version.validUntil,notes:version.notes,vehicleIds:[...version.vehicleIds].sort(),contentHash:version.contentHash,sourceFiles:cooperationSourceFiles(version),...(luxury?{luxury}:{}),...(template?{template}:{})};
}
export function simpleCooperationPreparationHash(source:{scope:any;parties:any}){return canonicalHash({source:source.scope.simpleCooperation,parties:source.parties,vehicles:source.scope.vehicleFacts});}

async function currentSimpleSource(tx:any,business:any,archiveVersion?:any){
 await assertLuxurySource(tx,business);
 const template=cooperationTemplateRef(business)?await requireCurrentSimpleCooperationTemplate(tx,business,undefined,archiveVersion):undefined;
 if(!template)await assertSimpleCooperationFilesCurrent(tx,business);
 await assertSimpleCooperationVehicleBindings(tx,business);
 return template;
}

export async function assertSimpleCooperationPreparedSource(tx:any,business:any,source:ElectronicPreparationContext,archiveVersion:any){
 const frozen=archiveVersion?.scopeSnapshot;
 ensure(frozen&&business&&business.id===source.cooperationVersionId&&business.contentHash===source.businessHash&&
  archiveVersion.businessSnapshotHash===source.businessHash&&simpleCooperationPreparationHash(source)===frozen.bodyHash,
  409,'ELECTRONIC_BUSINESS_CHANGED','合作协议正文、车辆或双方主体资料已变化，请重新核对');
 const template=await currentSimpleSource(tx,business,archiveVersion);
 ensure(template||frozen.sourceKind==='UPLOADED_COOPERATION'&&archiveVersion.templateId===SIMPLE_COOPERATION_DOCUMENT&&archiveVersion.templateVersion===1,
  409,'ELECTRONIC_BUSINESS_CHANGED','本版签署原稿来源不一致，请重新核对');
}
export async function simpleCooperationVehicleFacts(tx:any,ids:string[]){
 const vehicles=await tx.vehicle.findMany({where:{id:{in:ids}},include:{assetProfile:true,documentFiles:{where:{removedAt:null}}},orderBy:{id:'asc'}});
 ensure(vehicles.length===ids.length&&vehicles.every((v:any)=>v.vin?.trim()&&v.assetProfile?.registeredOwnerName?.trim()),409,'SIMPLE_COOPERATION_VEHICLE_IDENTITY','请先在车辆资料中核验VIN及登记所有人');
 return vehicles.map((v:any)=>({id:v.id,plateNumber:v.plateNumber,vin:v.vin,registeredOwnerName:v.assetProfile.registeredOwnerName,documents:[...v.documentFiles].sort((a:any,b:any)=>a.fileId.localeCompare(b.fileId)).map((d:any)=>({fileId:d.fileId,sha256:d.sha256,category:d.category}))}));
}

/** Current assignment conflicts require the same explicit, revision-bound replacement at preparation and activation. */
export async function assertSimpleCooperationVehicleBindings(tx:any,version:any){
 await assertLuxuryPeriods(tx,version);
 for(const vehicleId of [...version.vehicleIds].sort()){
  const binding=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId}}),replacement=version.electronicTerms.replacements.find((row:any)=>row.vehicleId===vehicleId);
  await assertCooperationVehicleRelease(tx,version.agreementId,vehicleId,binding,replacement);
  if(replacement)ensure(binding?.agreementId===replacement.agreementId&&binding?.revision===replacement.revision,409,'REVISION_CONFLICT','车辆合作关系已变化，请重新核对替换范围');
  if(binding&&binding.agreementId!==version.agreementId){const previous=await tx.partnerAgreement.findUnique({where:{id:binding.agreementId}});ensure(previous?.status!=='ACTIVE'||replacement,409,'SIMPLE_VEHICLE_CONFLICT','车辆已有其他有效合作协议，请逐车确认替换');if(!version.electronicTerms.luxury)await assertLegacyReplacement(tx,binding);}
  const legacy=!binding?await tx.ownerVehicle.findUnique({where:{vehicleId}}):null;
  ensure(!legacy||legacy.status!=='APPROVED',409,'ELECTRONIC_LEGACY_COOPERATION','请先核对现有历史合作归属');
 }
}

async function originalBytes(tx:any,source:CooperationSourceFile){
 const file=await tx.storedFile.findUnique({where:{id:source.fileId}}),root=resolve(process.env.UPLOAD_DIR||resolve(projectRoot,'var/uploads'));
 ensure(file&&file.sha256===source.sha256&&file.size===source.size&&file.mimeType===source.mimeType&&resolve(file.storagePath).startsWith(root+sep),409,'SIMPLE_AGREEMENT_FILES','协议原件不存在或已变化');
 const [actualRoot,actualFile]=await Promise.all([realpath(root),realpath(file.storagePath)]);
 ensure(actualFile.startsWith(actualRoot+sep),409,'SIMPLE_AGREEMENT_FILES','协议原件存储位置不正确');
 const bytes=await readFile(actualFile);
 ensure(bytes.length===source.size&&createHash('sha256').update(bytes).digest('hex')===source.sha256,409,'ARTIFACT_HASH_MISMATCH','协议原件内容已变化');return bytes;
}

export async function renderSimpleCooperationDocument(tx:any,source:ElectronicPreparationContext,number:string,version:number,fontPath=process.env.CONTRACT_CJK_FONT_PATH,template?:{title:string;body:string}){
 ensure(fontPath,503,'CJK_FONT_REQUIRED','合作协议中文字体未配置');
 const facts=source.scope.simpleCooperation,files=facts.sourceFiles as CooperationSourceFile[];
 assertElectronicParties(source.parties.map(p=>({role:p.role as SignerRole,subjectId:p.partyId})),'COOPERATION');assertPartyDetails(source.parties,['OWNER','PLATFORM']);
 ensure(source.parties.every(p=>p.subjectType==='ENTERPRISE'),409,'ELECTRONIC_PARTIES_MISMATCH','本合作签署路径须使用已实名企业主体');
 const output=await PDFDocument.create();
 for(const file of files){
  const bytes=await originalBytes(tx,file);
  try{
   if(file.mimeType==='application/pdf'){
    const original=await PDFDocument.load(bytes);ensure(!original.isEncrypted&&original.getPageCount()>0,409,'SIMPLE_AGREEMENT_PDF','请上传可阅读且未加密的PDF原件');
    for(const page of await output.copyPages(original,original.getPageIndices()))output.addPage(page);
   }else if(file.mimeType==='image/png'||file.mimeType==='image/jpeg'){
    const embedded=file.mimeType==='image/png'?await output.embedPng(bytes):await output.embedJpg(bytes),page=output.addPage([595.28,841.89]),scale=Math.min(547.28/embedded.width,793.89/embedded.height);
    page.drawImage(embedded,{x:(595.28-embedded.width*scale)/2,y:(841.89-embedded.height*scale)/2,width:embedded.width*scale,height:embedded.height*scale});
   }else ensure(false,409,'SIMPLE_AGREEMENT_FILE_FORMAT','准备签署仅支持完整PDF、PNG或JPEG协议原件');
   await output.attach(bytes,`${output.getPageCount()}-${file.name}`,{mimeType:file.mimeType,description:`原件 SHA-256 ${file.sha256}`});
  }catch(error:any){if(error?.getStatus)throw error;ensure(false,409,'SIMPLE_AGREEMENT_FILE_FORMAT','协议文件无法完整读取，请更换可阅读的PDF或图片原件');}
  ensure(output.getPageCount()<=98,409,'ELECTRONIC_DOCUMENT_TOO_LONG','合作协议原件页数过多');
 }
 const originals=output.getPageCount(),doc=new PDFKit({size:'A4',margin:48,bufferPages:true}),chunks:Buffer[]=[];
 const finished=new Promise<Buffer>((done,reject)=>{doc.on('data',b=>chunks.push(b));doc.on('end',()=>done(Buffer.concat(chunks)));doc.on('error',reject);});
 useCjkFont(doc,fontPath);doc.fontSize(17).text(template?facts.title:'合作协议登记事实',{align:'center'}).moveDown();
 doc.fontSize(9).text(`协议编号：${number}  登记版本：${version}`).moveDown();
 if(template)doc.fontSize(13).text('签约信息').moveDown(.5);
 for(const party of source.parties)doc.fontSize(11).text(`${party.role==='OWNER'?'合作商':'平台'}：${party.name}；统一社会信用代码：${party.creditCode}`).moveDown(.5);
 if(template)doc.text(`平台服务费比例：${((10000-facts.partnerRateBps)/100).toFixed(2)}%`).moveDown(.5);
 if(facts.luxury){
  doc.fontSize(10).text(`合同约定期间　${facts.validFrom} 至 ${facts.validUntil}`).moveDown(.4);
  for(const group of luxuryRegistrationGroups(facts.luxury)){
   const size=(index:number)=>index===0?12:index===group.length-1?9:10;
   const height=group.reduce((n,line,i)=>n+doc.fontSize(size(i)).heightOfString(line,{lineGap:2})+4,12);
   const bottom=doc.page.height-doc.page.margins.bottom;
   if(doc.y+Math.min(height,bottom-doc.page.margins.top)>bottom)doc.addPage();
   doc.moveTo(48,doc.y).lineTo(doc.page.width-48,doc.y).lineWidth(.45).stroke('#b7c1cf');
   doc.y+=7;
   group.forEach((line,i)=>doc.fontSize(size(i)).fillColor(i===0?'#142f4d':'#141414').text(line,{lineGap:2}).moveDown(.25));
   doc.y+=5;
  }
  doc.fillColor('black').lineWidth(1).strokeColor('black').fontSize(11);
 }else doc.text(`合作商分润比例：${(facts.partnerRateBps/100).toFixed(2)}%`).moveDown(.5);
 if(!facts.luxury){
 if(facts.validFrom)doc.text(`${template?'合作起日':'登记起日'}：${facts.validFrom}`).moveDown(.5);
 if(facts.validUntil)doc.text(`${template?'合作止日':'登记止日'}：${facts.validUntil}`).moveDown(.5);
 if(facts.referenceNumber)doc.text(`协议原编号：${facts.referenceNumber}`).moveDown(.5);
 doc.text('关联车辆：');
 for(const vehicle of source.scope.vehicleFacts){
  doc.text(`${vehicle.plateNumber||'未登记车牌'}；VIN ${vehicle.vin}${template?'；登记所有人 '+vehicle.registeredOwnerName:''}`).moveDown(.3);
 }
 }
 if(!template&&facts.notes)doc.text(`登记备注：${facts.notes}`).moveDown(.5);
 if(template)doc.moveDown().fontSize(13).text(template.title).moveDown(.5).fontSize(11).text(template.body,{lineGap:4});
 else{
  doc.text('协议原件清单：');
  for(const file of files)doc.fontSize(9).text(`${file.name}\nSHA-256 ${file.sha256}`).moveDown(.4);
 }
 doc.addPage();doc.fontSize(16).text('电子签署页').moveDown();doc.fontSize(10).text(`协议编号：${number}`).moveDown();
 const positions:Partial<Record<SignerRole,ElectronicPosition[]>>={};
 for(const party of source.parties){
  const y=doc.y;doc.fontSize(11).text(`${party.role==='OWNER'?'合作商':'平台'}：${party.name}`);const boxY=doc.y+12;
  doc.rect(350,boxY,180,145).stroke();positions[party.role as SignerRole]=[{pagenum:originals+doc.bufferedPageRange().count-1,x:Math.round(440/595.28*800*100)/100,y:Math.round((boxY+72.5)/841.89*1131*100)/100}];doc.y=Math.max(y+210,boxY+165);
 }
 doc.end();const summary=await PDFDocument.load(await finished);for(const page of await output.copyPages(summary,summary.getPageIndices()))output.addPage(page);
 ensure(output.getPageCount()<=100,409,'ELECTRONIC_DOCUMENT_TOO_LONG','合作协议页数超过渠道限制');
 const buffer=Buffer.from(await output.save());ensure(buffer.length<=20*1024*1024,409,'ELECTRONIC_DOCUMENT_TOO_LARGE','合作协议超过渠道文件大小限制');return{buffer,positions,pageCount:output.getPageCount()};
}

export async function prepareSimpleCooperationDocument(tx:any,source:ElectronicPreparationContext,input:any,actorId:string,writer:ContractPdfArtifactWriterService,options:ElectronicPreparationOptions){
 ensure(input.kind==='COOPERATION'&&source.cooperationVersionId,409,'SIMPLE_COOPERATION_SOURCE','请使用本版合作协议的来源');
 const business=await tx.partnerAgreementVersion.findUnique({where:{id:source.cooperationVersionId}});
 ensure(business&&(!input.templateId||input.templateId===cooperationTemplateRef(business)?.id),409,'SIMPLE_COOPERATION_SOURCE','请选择草稿已冻结的协议来源');
 const old=await tx.electronicSigningTask.findUnique({where:{cooperationVersionId:source.cooperationVersionId},include:{archiveVersion:true}});
 if(old){
  ensure(!['WITHDRAWN','DECLINED','EXPIRED','RETIRED'].includes(old.status),409,'ELECTRONIC_COOPERATION_SOURCE','已关闭合作签署请另存新版本');
  ensure(old.businessHash===source.businessHash,409,'ELECTRONIC_BUSINESS_CHANGED','原签署任务与本版协议不一致');
  await assertSimpleCooperationPreparedSource(tx,business,source,old.archiveVersion);
  return{archiveVersionId:old.archiveVersionId,taskId:old.id};
 }
 const template=await currentSimpleSource(tx,business);
 let archive=await tx.documentArchive.findUnique({where:{subjectType_subjectId_kind:{subjectType:'PARTNER_AGREEMENT',subjectId:source.subjectId,kind:'COOPERATION'}}});
 if(!archive)archive=await tx.documentArchive.create({data:{kind:'COOPERATION',subjectType:'PARTNER_AGREEMENT',subjectId:source.subjectId,ownerId:source.ownerId,createdBy:actorId}});
 ensure(archive.ownerId===source.ownerId&&!archive.orderId,409,'ELECTRONIC_REFERENCE_MISMATCH','合作协议档案归属不匹配');
 const latest=await tx.archiveVersion.findFirst({where:{archiveId:archive.id},orderBy:{version:'desc'}}),versionNumber=(latest?.version||0)+1,number=`NDC-${archive.id}-${versionNumber}`;
 if(process.env.OWNER_AUTHORIZATION_SCOPE_VERSION==='3'){source.context.autoSigningPolicyVersion=3;source.context.authorityCreatedBefore=new Date().toISOString();}
 const sourceKind=template?'TEMPLATED_COOPERATION':'UPLOADED_COOPERATION';
 const templateId=template?.ref.id??SIMPLE_COOPERATION_DOCUMENT,templateVersion=template?.ref.version??1;
 const scope={...source.scope,sourceKind,rendererVersion:1,electronicContext:source.context,
  ...(template?{templateHash:template.ref.hash,cooperationTemplate:{...template.ref,title:template.title}}:{})};
 const version=await tx.archiveVersion.create({data:{archiveId:archive.id,version:versionNumber,executionMode:'ELECTRONIC',templateId,templateVersion,businessSnapshotHash:source.businessHash,partiesSnapshot:source.parties,requiredSigners:['OWNER','PLATFORM'],scopeSnapshot:scope,contractNumber:number,createdBy:actorId}});
 const parties=await(options.resolveParties??resolveSigningParties)(tx,version.id);
 const rendered=await renderSimpleCooperationDocument(tx,source,number,versionNumber,options.fontPath,template),file=await writer.persistPdf(rendered.buffer,{customerId:null,name:`${business.title}-${number}.pdf`,purpose:'electronic-source'},tx);
 await tx.archiveVersion.update({where:{id:version.id},data:{sourceFileId:file.id,scopeSnapshot:{...scope,bodyHash:simpleCooperationPreparationHash(source),electronicDocument:{title:business.title,positions:rendered.positions,pageCount:rendered.pageCount}}}});
 const task=await createElectronicTask(tx,{archiveVersionId:version.id,cooperationVersionId:source.cooperationVersionId,context:source.context,parties,approvedBy:actorId,now:new Date()});
 await audit(tx,actorId,'ELECTRONIC_PREPARED','electronic-documents',task.id,{archiveVersionId:version.id,sourceKind,rendererVersion:1,sourceSha256:file.sha256,businessHash:source.businessHash,...(template?{templateId,templateHash:template.ref.hash}:{})});return{archiveVersionId:version.id,taskId:task.id};
}
