import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {readAdminVehicle} from '../src/vehicles/admin-query';
import {requireMainCarStockAgreement} from '../src/luxury-maincar/holds';
import {requireFrozenSimpleAgreement} from '../src/partners/simple-agreements';
import {readRevenueRuleSnapshot} from '../src/partners/revenue-rules';
import {snapshotLuxuryRevenueRule,requireFrozenLuxuryAgreement} from '../src/partners/luxury-authority';
import {unbindPartnerVehicle} from '../src/partners/cooperation-exit';
import {SimpleAgreementService,readSimpleAgreementSnapshot,readSimpleAgreementFile,readLuxuryAgreementSnapshot,readLuxuryReleaseAgreements,historicalLuxuryWindow} from '../src/partners/simple-agreements';
import {cooperationContentHash,activateElectronicCooperation,assertElectronicCooperationCurrent,reconcileElectronicCooperation} from '../src/electronic-documents/cooperation';
import PDFDocument from 'pdfkit';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {signingParties,syntheticSigningTime,syntheticFinalVerification} from './electronic-fixtures';
import {canonicalHash} from '../src/customers/types';
import {finalizeElectronicArchive} from '../src/electronic-documents/archive';
import {seedV31CooperationSources} from './v31-cooperation-fixture';
import {resolveV31SourceIds} from '../src/contract-terms/sources';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {PDFDocument as MergedPdf,PDFName,PDFDict,PDFArray,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {FilesController,filePrivacyBoundary} from '../src/files/files';
import {seedV31Subscription} from './v31-cooperation-fixture';
import {freezeV31Preparation,resolveV31RenderSnapshot} from '../src/contract-terms/preparation';
import {resolveElectronicPreparation} from '../src/electronic-documents/prepare';
import {verifySimpleCooperationMainCar} from './simple-cooperation-maincar-fixture';
import {renderSimpleCooperationDocument} from '../src/electronic-documents/simple-cooperation-document';
import {PartnerAdminController} from '../src/partners/controller';
import {SimplePartnerRevenueController} from '../src/partners/simple-revenue.controller';
import {verifyFixedSettlement} from './partner-fixed-settlement-fixture';

const code=(value:string)=>(error:any)=>error?.getResponse?.().error?.code===value;
async function fixture(db:Db){
 const suffix=randomUUID(),staff=await db.adminUser.create({data:{username:'simple-electronic-'+suffix,passwordHash:'synthetic-only',name:'合成运营',role:'OPERATIONS'}});
 const actor={id:staff.id,role:staff.role,authVersion:staff.authVersion},service=new SimpleAgreementService();
 const owner=await db.serial(tx=>service.create(tx,actor,{profile:{name:'合成简化合作商'},idempotencyKey:randomUUID()}));
 const vehicle=await db.vehicle.create({data:{title:'合成车辆',brand:'Synthetic',model:'Sample',year:2026,city:'合成城市',mileageKm:0,vin:'SYN'+suffix.replaceAll('-','').slice(0,14).toUpperCase()}});
 const file=await db.storedFile.create({data:{adminId:actor.id,name:'合成协议.pdf',purpose:'contract',mimeType:'application/pdf',size:100,sha256:'a'.repeat(64),storagePath:'synthetic-not-read'}});
 const body={cooperationMode:'SIMPLE',revision:0,idempotencyKey:randomUUID(),status:'DRAFT',fileIds:[file.id],vehicleIds:[vehicle.id],partnerRateBps:0};
 return{actor,service,owner,vehicle,file,body};
}
async function electronic(run:(db:Db)=>Promise<void>){const previous=process.env.NEW_ORDER_CONTRACT_MODE,face=process.env.CONTRACT_CJK_FONT_FACE;process.env.NEW_ORDER_CONTRACT_MODE='ELECTRONIC';process.env.CONTRACT_CJK_FONT_FACE='MicrosoftYaHei';const db=new Db();try{await run(db);}finally{await db.$disconnect();if(previous===undefined)delete process.env.NEW_ORDER_CONTRACT_MODE;else process.env.NEW_ORDER_CONTRACT_MODE=previous;if(face===undefined)delete process.env.CONTRACT_CJK_FONT_FACE;else process.env.CONTRACT_CJK_FONT_FACE=face;}}

test('simple electronic registration freezes the original files, explicit zero rate and vehicle without transaction scope',()=>electronic(async db=>{
 const f=await fixture(db),saved=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,f.body));
 assert.equal(saved.status,'DRAFT');assert.equal(saved.latestVersion.executionMode,'ELECTRONIC');
 assert.equal(saved.latestVersion.electronicTerms.schema,'NINDA_SIMPLE_COOPERATION_V1');
 assert.deepEqual(saved.latestVersion.fileIds,[f.file.id]);assert.deepEqual(saved.missingFields,[]);
 assert.equal(saved.latestVersion.electronicTerms.v31Sources,undefined);assert.equal(saved.latestVersion.partnerRateBps,0);
 const stored=await db.partnerAgreementVersion.findUniqueOrThrow({where:{id:saved.latestVersion.id}});
 assert.deepEqual(stored.fileIds,[],'existing electronic database guard stays intact');
 assert.equal(stored.contentHash,cooperationContentHash(stored));
 assert.equal(await readSimpleAgreementSnapshot(db,f.vehicle.id),null);
 assert.equal(await db.partnerAgreementVehicle.count({where:{vehicleId:f.vehicle.id}}),0);
 assert.equal((await readSimpleAgreementFile(db,f.owner.id,saved.id,f.file.id)).id,f.file.id);
 assert.equal((await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,f.body))).id,saved.id);
 await assert.rejects(db.serial(tx=>activateElectronicCooperation(tx,{id:'unsigned',archiveVersionId:'missing',cooperationVersionId:stored.id,ownerId:f.owner.id,businessHash:stored.contentHash,kind:'COOPERATION'})),code('ELECTRONIC_ARCHIVE_REQUIRED'));
 await assert.rejects(db.partnerAgreementVersion.update({where:{id:stored.id},data:{partnerRateBps:100}}));
 await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,idempotencyKey:randomUUID(),status:'ACTIVE'})),code('ELECTRONIC_COOPERATION_REQUIRED'));
 const {cooperationMode,...legacyBody}=f.body;
 await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...legacyBody,fileIds:[],agreementId:saved.id,revision:saved.revision,idempotencyKey:randomUUID()})),code('COOPERATION_SCHEMA_IMMUTABLE'));
}));

test('simple signing document preserves PNG originals and rejects unreadable or unsupported files without silently dropping them',()=>electronic(async db=>{
 const f=await fixture(db),controller=new FilesController(db),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF4kAAAAASUVORK5CYII=','base64');
 const uploaded=await controller.adminUpload({buffer:png,size:png.length,mimetype:'image/png',originalname:'synthetic-original.png'} as any,{admin:f.actor,body:{purpose:'contract'}}),file=await db.storedFile.findUniqueOrThrow({where:{id:uploaded.id}});
 const manifest={fileId:file.id,sha256:file.sha256,size:file.size,mimeType:file.mimeType,name:file.name};
 const source:any={kind:'COOPERATION',parties:[{role:'OWNER',partyId:f.owner.id,name:f.owner.name,subjectType:'ENTERPRISE',creditCode:'SYN000000000000001'},{role:'PLATFORM',partyId:'platform',name:'上海宁达信息科技有限公司',subjectType:'ENTERPRISE',creditCode:'SYN000000000000002'}],scope:{simpleCooperation:{partnerRateBps:0,sourceFiles:[manifest]},vehicleFacts:[{id:f.vehicle.id,vin:f.vehicle.vin,plateNumber:null}]}};
 const rendered=await renderSimpleCooperationDocument(db,source,'SYNTHETIC-PNG',1,'C:/Windows/Fonts/msyh.ttc'),pdf=await MergedPdf.load(rendered.buffer);assert.equal(pdf.getPageCount(),3);
 const names=pdf.catalog.lookup(PDFName.of('Names'),PDFDict).lookup(PDFName.of('EmbeddedFiles'),PDFDict).lookup(PDFName.of('Names'),PDFArray),stream=names.lookup(1,PDFDict).lookup(PDFName.of('EF'),PDFDict).lookup(PDFName.of('F'));
 assert.ok(stream instanceof PDFRawStream);
 assert.deepEqual(Buffer.from(decodePDFRawStream(stream).decode()),png);
 const brokenBytes=Buffer.from('%PDF-1.7\nThis is deliberately not a readable PDF original.\n%%EOF'),bad=await controller.adminUpload({buffer:brokenBytes,size:brokenBytes.length,mimetype:'application/pdf',originalname:'synthetic-invalid.pdf'} as any,{admin:f.actor,body:{purpose:'contract'}}),badFile=await db.storedFile.findUniqueOrThrow({where:{id:bad.id}});
 source.scope.simpleCooperation.sourceFiles=[{fileId:badFile.id,sha256:badFile.sha256,size:badFile.size,mimeType:badFile.mimeType,name:badFile.name}];
 await assert.rejects(renderSimpleCooperationDocument(db,source,'SYNTHETIC-INVALID',1,'C:/Windows/Fonts/msyh.ttc'),code('SIMPLE_AGREEMENT_FILE_FORMAT'));
 await db.storedFile.update({where:{id:bad.id},data:{mimeType:'application/msword'}});source.scope.simpleCooperation.sourceFiles[0].mimeType='application/msword';
 await assert.rejects(renderSimpleCooperationDocument(db,source,'SYNTHETIC-UNSUPPORTED',1,'C:/Windows/Fonts/msyh.ttc'),code('SIMPLE_AGREEMENT_FILE_FORMAT'));
}));

test('vehicle-only simple drafts preserve missing agreement facts and cannot claim effective cooperation',()=>electronic(async db=>{
 const f=await fixture(db),saved=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,fileIds:[],partnerRateBps:null}));
 assert.deepEqual(saved.missingFields.sort(),['fileIds','partnerRateBps']);
 const detail=await db.serial(tx=>f.service.detail(tx,f.actor,f.owner.id));
 assert.equal(detail.pendingVehicleCount,1);assert.equal(detail.vehicleCount,0);
 assert.equal(await readSimpleAgreementSnapshot(db,f.vehicle.id),null);
}));

test('discarding an unsigned electronic draft is scoped, replayable and never reuses its version number',()=>electronic(async db=>{
 const f=await fixture(db),controller=new PartnerAdminController(db);
 const saved=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,f.body));
 const version=saved.latestVersion,command={revision:saved.revision,idempotencyKey:randomUUID()};
 const discard=(ownerId=f.owner.id,agreementId=saved.id,versionId=version.id,body=command,actor=f.actor)=>controller.discardAgreementDraft({admin:actor},ownerId,agreementId,versionId,body);
 assert.equal(version.allowedActions?.discard,true);
 const other=await db.serial(tx=>f.service.create(tx,f.actor,{profile:{name:'合成其他合作商'},idempotencyKey:randomUUID()}));
 await assert.rejects(discard(other.id),code('NOT_FOUND'));
 await assert.rejects(discard(f.owner.id,saved.id,'unrelated-version'),code('NOT_FOUND'));
 await assert.rejects(discard(f.owner.id,saved.id,version.id,{...command,revision:0}),code('REVISION_CONFLICT'));
 const readOnly=await db.adminUser.create({data:{username:'simple-readonly-'+randomUUID(),name:'合成只读人员',passwordHash:'synthetic-only',role:'SUPPORT'}});
 await assert.rejects(discard(f.owner.id,saved.id,version.id,command,{id:readOnly.id,role:readOnly.role,authVersion:readOnly.authVersion}),code('FORBIDDEN'));
 const [result,replayed]=await Promise.all([discard(),discard()]);
 assert.equal(result.revision,saved.revision+1);
 assert.equal(result.latestVersion,null);assert.equal(result.currentVersion,null);
 assert.equal(result.versions[0].status,'VOID');assert.equal(result.versions[0].allowedActions.discard,false);
 assert.equal(result.versions[0].contentHash,version.contentHash);
 assert.deepEqual(replayed,result);assert.deepEqual(await discard(),result);
 assert.equal(await db.auditLog.count({where:{resourceId:saved.id,action:'PARTNER_AGREEMENT_DRAFT_DISCARDED'}}),1);
 await assert.rejects(db.serial(tx=>assertElectronicCooperationCurrent(tx,version.id,version.contentHash,true)),code('ELECTRONIC_BUSINESS_CHANGED'));
 await assert.rejects(discard(f.owner.id,saved.id,version.id,{...command,revision:result.revision}),code('IDEMPOTENCY_CONFLICT'));
 await assert.rejects(discard(f.owner.id,saved.id,version.id,{revision:result.revision,idempotencyKey:randomUUID()}),code('PARTNER_AGREEMENT_DRAFT_NOT_DISCARDABLE'));
 const detail=await db.serial(tx=>f.service.detail(tx,f.actor,f.owner.id));
 assert.equal(detail.pendingVehicleCount,0);assert.deepEqual(detail.agreements,[]);
 assert.equal(await db.partnerAgreementVehicle.count({where:{vehicleId:f.vehicle.id}}),0);
 assert.equal((await readSimpleAgreementFile(db,f.owner.id,saved.id,f.file.id)).id,f.file.id);
 const next=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,agreementId:saved.id,revision:result.revision,idempotencyKey:randomUUID()}));
 assert.equal(next.latestVersion.version,version.version+1);
 assert.equal(next.versions.find((row:any)=>row.id===version.id).status,'VOID');
}));

test('simple source files remain scoped to the operator and exact partner; new versions retain old hashes',()=>electronic(async db=>{
 const f=await fixture(db),saved=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,f.body));
 const other=await db.serial(tx=>f.service.create(tx,f.actor,{profile:{name:'合成其他合作商'},idempotencyKey:randomUUID()}));
 await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,other.id,{...f.body,idempotencyKey:randomUUID()})),code('SIMPLE_AGREEMENT_FILE_SCOPE'));
 await assert.rejects(readSimpleAgreementFile(db,other.id,saved.id,f.file.id),code('NOT_FOUND'));
 const staff=await db.adminUser.create({data:{username:'simple-next-'+randomUUID(),name:'合成接手运营',passwordHash:'synthetic-only',role:'OPERATIONS'}}),otherActor={id:staff.id,role:staff.role,authVersion:staff.authVersion};
 const next=await db.serial(tx=>f.service.save(tx,otherActor,f.owner.id,{...f.body,agreementId:saved.id,revision:saved.revision,idempotencyKey:randomUUID(),partnerRateBps:7500}));
 assert.equal((await db.serial(tx=>f.service.detail(tx,otherActor,f.owner.id))).agreements[0].latestVersion.fileIds[0],f.file.id);
 assert.equal((await readSimpleAgreementFile(db,f.owner.id,saved.id,f.file.id)).id,f.file.id);
 await assert.rejects(db.serial(tx=>f.service.save(tx,otherActor,other.id,{...f.body,idempotencyKey:randomUUID()})),code('SIMPLE_AGREEMENT_FILE_SCOPE'));
 assert.equal((await filePrivacyBoundary(db,f.file.id)).versioned,true);
 const controller=new FilesController(db),response={setHeader(){},sendFile(){throw new Error('private original must not stream');}};
 await assert.rejects(controller.customerRead(f.file.id,{customer:{id:'unrelated-customer'}},response),code('ARCHIVE_ROUTE_REQUIRED'));
 await assert.rejects(controller.adminRead(f.file.id,{admin:otherActor},response),code('ARCHIVE_ROUTE_REQUIRED'));
 assert.notEqual(next.latestVersion.id,saved.latestVersion.id);
 const old=await db.partnerAgreementVersion.findUniqueOrThrow({where:{id:saved.latestVersion.id}});
 assert.equal(old.contentHash,saved.latestVersion.contentHash);assert.equal(old.partnerRateBps,0);
 await assert.rejects(db.serial(tx=>f.service.save(tx,{...f.actor,role:'SUPPORT'},f.owner.id,{...f.body,idempotencyKey:randomUUID()})),code('STAFF_SESSION_CHANGED'));
 const concurrentFile=await db.storedFile.create({data:{adminId:f.actor.id,name:'synthetic-concurrent.pdf',purpose:'contract',mimeType:'application/pdf',size:100,sha256:'c'.repeat(64),storagePath:'synthetic-not-read'}});
 const competing=await Promise.allSettled([f.owner.id,other.id].map(ownerId=>db.serial(tx=>f.service.save(tx,f.actor,ownerId,{...f.body,fileIds:[concurrentFile.id],vehicleIds:[],idempotencyKey:randomUUID()}))));
 assert.equal(competing.filter(result=>result.status==='fulfilled').length,1,'only one partner may claim an unbound original');
 assert.ok(competing.some(result=>result.status==='rejected'&&code('SIMPLE_AGREEMENT_FILE_SCOPE')(result.reason)));
}));

async function originalPdf(){const doc=new PDFDocument({size:'A4'}),chunks:Buffer[]=[];const done=new Promise<Buffer>(resolve=>{doc.on('data',b=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));});doc.text('SYNTHETIC ORIGINAL AGREEMENT PAGE ONE');doc.addPage().text('SYNTHETIC ORIGINAL AGREEMENT PAGE TWO');doc.end();return done;}
for(const perCar of [false,true])test(perCar?'R4 合作双模式签署原件、替换冲突、逐车退出与历史隔离':'simple agreement preparation uses all uploaded original pages and frozen facts without a V31 template or product whitelist',()=>electronic(async db=>{
 const f=await fixture(db),writer=new ContractPdfArtifactWriterService(db),bytes=await originalPdf();
 const file=await writer.persistPdf(bytes,{customerId:null,name:'合成完整协议.pdf',purpose:'contract'});await db.storedFile.update({where:{id:file.id},data:{adminId:f.actor.id}});
 await db.vehicleOwner.update({where:{id:f.owner.id},data:{address:'合成地址',creditCode:'SYN'+randomUUID().replaceAll('-','').slice(0,15).toUpperCase()}});
 const platform=await db.vehicleOwner.create({data:{name:'上海宁达信息科技有限公司',address:'合成地址',creditCode:'SYN'+randomUUID().replaceAll('-','').slice(0,15).toUpperCase(),createdBy:f.actor.id}}),providerId='SYN'+randomUUID();
 await db.ownerESignAccount.create({data:{ownerId:platform.id,providerCustomerId:providerId}});
 const previous=process.env.FADADA_PLATFORM_CUSTOMER_ID;process.env.FADADA_PLATFORM_CUSTOMER_ID=providerId;
 try{
  const products=await seedV31CooperationSources(db,f.actor.id,f.owner,platform,f.vehicle);
  await db.partnerAccountVersion.deleteMany({where:{ownerId:f.owner.id}});
  const otherVehicle=await db.vehicle.create({data:{title:'合成B车',brand:'Synthetic',model:'Other',year:2026,city:'合成城市',mileageKm:0,vin:'SYN'+randomUUID().replaceAll('-','').slice(0,14),assetProfile:{create:{registeredOwnerName:f.owner.name,createdBy:f.actor.id,updatedBy:f.actor.id}}}});
  if(perCar)await db.vehicle.update({where:{id:otherVehicle.id},data:{plateNumber:'合成测试003'}});
  const deal={version:'签署测试版',startsAt:'2025-01-01T00:00:00+08:00',endsAt:'2032-01-01T00:00:00+08:00',
   fileId:file.id,taxBasis:'示例含税口径',invoiceTerms:'示例发票',paymentTerms:'依原附件约定',statementDay:10};
  const terms=perCar?{partnerRateBps:null,referenceNumber:'C01-TEST',validFrom:'2025-01-01',validUntil:'2031-12-31',
   luxuryTerms:{schema:'LUXURY_COOPERATION_R4',frameworkVersion:'v1',frameworkFileId:file.id,vehicles:[
    {...deal,number:'C02-A',vehicleId:f.vehicle.id,mode:'FIXED_RENT',monthlyAmountFen:3000000,partialDay:'ELAPSED_TIME',suspensionTerms:'示例供方停供'},
    {...deal,number:'C03-B',vehicleId:otherVehicle.id,mode:'REVENUE_SHARE',partnerRateBps:7600,rounding:'LARGEST_REMAINDER',partialReceipt:'SOURCE_LINE',sceneDifference:'EXCLUDE',excessMileage:'ACTUAL_VIN'}
   ]}}:{};
  const request={...f.body,fileIds:[file.id],vehicleIds:[f.vehicle.id,otherVehicle.id],...terms};
  const saved=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,request));
  if(perCar){
   assert.deepEqual(saved.missingFields,[]);
   assert.equal((await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,request))).latestVersion.id,saved.latestVersion.id);
   await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...request,title:'明细已变'})),code('IDEMPOTENCY_CONFLICT'));
   await assert.rejects(db.serial(tx=>f.service.save(tx,{...f.actor,role:'FINANCE'},f.owner.id,request)),code('STAFF_SESSION_CHANGED'));
  }
  const resolveParties=async()=>signingParties().filter(p=>p.role!=='CUSTOMER').map(p=>({...p,subjectId:p.role==='OWNER'?f.owner.id:platform.id,autoAuthority:null,certificate:{...p.certificate,checkedAt:new Date().toISOString()}}));
  const input={kind:'COOPERATION',resourceId:saved.latestVersion.id,revision:saved.revision,idempotencyKey:randomUUID()};
  const prepared=await db.serial(tx=>prepareElectronicDocument(tx,input,f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'}));
  const archive=await db.archiveVersion.findUniqueOrThrow({where:{id:prepared.archiveVersionId}}),task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId},include:{parties:true}}),scope=archive.scopeSnapshot as any;
  assert.equal(scope.sourceKind,'UPLOADED_COOPERATION');assert.equal(archive.templateId,'SIMPLE_COOPERATION_DOCUMENT_V1');assert.equal(scope.v31Sources,undefined);
  assert.equal(scope.simpleCooperation.sourceFiles[0].sha256,file.sha256);assert.equal(scope.electronicDocument.pageCount>=4,true);
  const sourceFile=await db.storedFile.findUniqueOrThrow({where:{id:archive.sourceFileId!}}),pdfBytes=await readFile(sourceFile.storagePath),pdf=await MergedPdf.load(pdfBytes);
  assert.equal(pdf.getPageCount(),scope.electronicDocument.pageCount);
  for(const role of ['OWNER','PLATFORM'])assert.equal(scope.electronicDocument.positions[role][0].pagenum,pdf.getPageCount()-1,'provider uses zero-based final-page positions');
  const names=pdf.catalog.lookup(PDFName.of('Names'),PDFDict).lookup(PDFName.of('EmbeddedFiles'),PDFDict).lookup(PDFName.of('Names'),PDFArray),embedded=names.lookup(1,PDFDict).lookup(PDFName.of('EF'),PDFDict).lookup(PDFName.of('F'));
  assert.ok(embedded instanceof PDFRawStream);
  assert.deepEqual(Buffer.from(decodePDFRawStream(embedded).decode()),bytes,'the original PDF is also preserved byte-for-byte as an attachment');
  await mkdir('../../.runtime/simple-cooperation-review',{recursive:true});await writeFile(perCar?'../../.runtime/simple-cooperation-review/synthetic-luxury-terms.pdf':'../../.runtime/simple-cooperation-review/synthetic-cooperation-source.pdf',pdfBytes);
  assert.deepEqual(task.parties.map(p=>p.role).sort(),['OWNER','PLATFORM']);assert.equal(task.status,'PREPARED');
  const [preparedAgreement]=await db.serial(tx=>f.service.agreements(tx,f.actor,f.owner.id));
  assert.equal(preparedAgreement.latestVersion.allowedActions?.discard,false);
  await assert.rejects(db.serial(tx=>f.service.discardDraft(tx,f.actor,f.owner.id,saved.id,saved.latestVersion.id,{revision:preparedAgreement.revision,idempotencyKey:randomUUID()})),code('PARTNER_AGREEMENT_DRAFT_HAS_SIGNING_TASK'));
  assert.equal(await readSimpleAgreementSnapshot(db,f.vehicle.id),null);
  assert.equal((await db.serial(tx=>prepareElectronicDocument(tx,input,f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'}))).taskId,task.id);
  await db.vehicle.update({where:{id:f.vehicle.id},data:{plateNumber:'合成变更002'}});
  await assert.rejects(db.serial(tx=>prepareElectronicDocument(tx,{...input,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'})),code(perCar?'LUXURY_TERM_VEHICLE_CHANGED':'ELECTRONIC_BUSINESS_CHANGED'));
  await db.vehicle.update({where:{id:f.vehicle.id},data:{plateNumber:'合成测试001'}});
  await db.vehicleOwner.update({where:{id:f.owner.id},data:{name:'合成变更主体'}});
  await assert.rejects(db.serial(tx=>prepareElectronicDocument(tx,{...input,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'})),code('ELECTRONIC_BUSINESS_CHANGED'));
  await db.vehicleOwner.update({where:{id:f.owner.id},data:{name:f.owner.name}});
  const final=await writer.persistPdf(await originalPdf(),{customerId:null,name:'仅合成测试签后.pdf',purpose:'electronic-final'}),now=Date.now();
  await db.serial(async tx=>{
   for(const [i,p]of task.parties.entries()){
    const attemptedAt=new Date(now-50000+i*10000),consent={version:1,taskId:task.id,role:p.role,actorId:'synthetic',sourceSha256:task.sourceSha256,businessHash:task.businessHash,identityHash:p.identityHash,acceptedAt:attemptedAt.toISOString()};
    await tx.electronicSigningParty.update({where:{id:p.id},data:{manualConsent:consent,manualConsentHash:canonicalHash(consent)}});
    await tx.electronicSigningParty.update({where:{id:p.id},data:{attemptedAt,verifiedAt:new Date(attemptedAt.getTime()+5000),...syntheticSigningTime(new Date(attemptedAt.getTime()+1000)),queryEvidenceHash:'b'.repeat(64),status:'SIGNED'}});
   }
   await tx.electronicSigningTask.update({where:{id:task.id},data:{status:'ARCHIVING',uploadStatus:'UPLOADED',uploadedAt:new Date(now-60000),uploadEvidenceHash:'c'.repeat(64),filingStatus:'CONFIRMED',filedAt:new Date(now-10000),filingEvidenceHash:'d'.repeat(64),finalFileId:final.id,finalSha256:final.sha256,finalVerification:syntheticFinalVerification(task,final.sha256)}});
   await finalizeElectronicArchive(tx,task.id);await activateElectronicCooperation(tx,await tx.electronicSigningTask.findUnique({where:{id:task.id}}));
  });
  const [signedAgreement]=await db.serial(tx=>f.service.agreements(tx,f.actor,f.owner.id));
  await assert.rejects(db.serial(tx=>f.service.discardDraft(tx,f.actor,f.owner.id,saved.id,saved.latestVersion.id,{revision:signedAgreement.revision,idempotencyKey:randomUUID()})),code('PARTNER_AGREEMENT_DRAFT_NOT_DISCARDABLE'));
  if(perCar){
   const a=await readLuxuryAgreementSnapshot(db,f.vehicle.id),b=await readLuxuryAgreementSnapshot(db,otherVehicle.id);
   assert.equal(scope.simpleCooperation.luxury.vehicles.length,2);
   assert.equal(a?.partnerRateBps,null);assert.equal(a?.luxuryTerm?.mode,'FIXED_RENT');
   const ownerView=await db.serial(tx=>f.service.detail(tx,f.actor,f.owner.id));
   assert.equal(ownerView.vehicleCount,2);
   assert.equal(ownerView.vehicles.find((v:any)=>v.vehicleId===f.vehicle.id)?.luxuryTerm.mode,'FIXED_RENT');
   assert.equal(b?.partnerRateBps,7600);assert.equal(b?.luxuryTerm?.mode,'REVENUE_SHARE');
   assert.equal(await readSimpleAgreementSnapshot(db,f.vehicle.id),null,'ordinary agreements do not inherit new luxury terms');
   assert.equal(await readSimpleAgreementSnapshot(db,otherVehicle.id),null);
   const archivedAt=new Date(a!.luxuryTerm!.startsAt),contractEnd=new Date(a!.luxuryTerm!.endsAt);
   assert.equal(await readLuxuryAgreementSnapshot(db,f.vehicle.id,{startsAt:new Date(+archivedAt-1),endsAt:contractEnd}),null);
   assert.equal((await readLuxuryAgreementSnapshot(db,f.vehicle.id,{startsAt:archivedAt,endsAt:contractEnd}))?.luxuryTerm?.termHash,a?.luxuryTerm?.termHash);
   assert.equal(await readLuxuryAgreementSnapshot(db,f.vehicle.id,{startsAt:archivedAt,endsAt:new Date(+contractEnd+1)}),null);
   const vehicles=[f.vehicle.id,otherVehicle.id];
   for(const [startsAt,endsAt] of [[archivedAt,contractEnd],[new Date(+archivedAt-1),contractEnd],[archivedAt,new Date(+contractEnd+1)]]){
    const approved=await readLuxuryReleaseAgreements(db,vehicles,startsAt,endsAt);
    for(const id of vehicles){
     const direct=await readLuxuryAgreementSnapshot(db,id,{startsAt,endsAt});
     assert.deepEqual(approved.get(id)??null,direct);
    }
   }
   assert.equal('monthlyAmountFen' in a!.luxuryTerm!,false);
   const ownerId=f.owner.id,preview=new SimplePartnerRevenueController(db);
   const req={admin:f.actor},ms=+archivedAt;
   const month=new Date(ms+28800000).toISOString().slice(0,7);
   const original={agreementVersionId:saved.latestVersion.id,vehicleId:f.vehicle.id,month,events:[],
    deployments:[{id:'示例投放交接',startsAt:'2025-01-01T00:00:00+08:00',endsAt:null}]};
   const fixedPreview=await preview.previewFixed(req,ownerId,original);
   const query={agreementVersionId:original.agreementVersionId,vehicleId:otherVehicle.id,month};
   const report=await preview.performance(req,ownerId,query);
   assert.deepEqual(report.entries,[]);assert.equal(report.confirmedMs,0);
   assert.equal(report.plateNumber,scope.simpleCooperation.luxury.vehicles.find((v:any)=>v.vehicleId===otherVehicle.id).plateNumber);assert.equal(report.vin,b!.luxuryTerm!.vin);
   assert.equal(report.pendingCount,0);assert.ok(!JSON.stringify(report).includes(a!.luxuryTerm!.vin));
   await assert.rejects(preview.performance({admin:{...f.actor,authVersion:-1}},ownerId,query),code('STAFF_SESSION_CHANGED'));
   await assert.rejects(preview.performance(req,platform.id,query),code('LUXURY_TERM_OWNER'));
   await assert.rejects(preview.performance(req,ownerId,{...query,vehicleId:original.vehicleId}),code('C03_NOT_APPLICABLE'));
   await assert.rejects(preview.performance(req,ownerId,{...query,month:'2024-02'}),code('C03_OUTSIDE'));
   await assert.rejects(preview.performance(req,ownerId,{...query,shareAmount:1}),{name:'ZodError'});
   assert.equal(fixedPreview.mode,'PREVIEW');
   assert.equal(fixedPreview.calculation.monthlyAmountFen,3000000);
   assert.equal(fixedPreview.agreement.startsAt,archivedAt.toISOString());
   assert.equal(fixedPreview.agreement.vin,a!.luxuryTerm!.vin);
   assert.equal(fixedPreview.agreement.signedSha256,final.sha256);
   assert.equal(fixedPreview.calculation.coveredMs,Date.parse(fixedPreview.calculation.through)-ms);
   assert.ok(!JSON.stringify(fixedPreview).includes(otherVehicle.vin!));
   await assert.rejects(preview.previewFixed({admin:{...f.actor,authVersion:-1}},ownerId,original),code('STAFF_SESSION_CHANGED'));
   await assert.rejects(preview.previewFixed(req,platform.id,original),code('LUXURY_TERM_OWNER'));
   await assert.rejects(preview.previewFixed(req,ownerId,{...original,vehicleId:otherVehicle.id}),code('FIXED_RENT_NOT_APPLICABLE'));
   await assert.rejects(preview.previewFixed(req,ownerId,{...original,monthlyAmountFen:1}),{name:'ZodError'});
   await assert.rejects(preview.previewFixed(req,ownerId,{...original,month:'2025-06'}),code('FIXED_RENT_OUTSIDE'));
   await assert.rejects(preview.previewFixed(req,ownerId,{...original,deployments:[...original.deployments,...original.deployments]}),code('FIXED_RENT_SOURCE_REPEAT'));
   await assert.rejects(preview.previewFixed(req,ownerId,{...original,deployments:[{...original.deployments[0],startsAt:'2032-01-01T00:00:00+08:00'}]}),code('FIXED_RENT_EVENT_TIME'));
   assert.equal(await db.partnerSettlement.count({where:{ownerId}}),0);
   const adjustments=await verifyFixedSettlement(db,ownerId,original,f.actor,platform.id);
   const beforeExitCount=await db.partnerSettlement.count({where:{ownerId}});
   assert.equal(beforeExitCount,4+adjustments.length);
   const adminCar=(at:Date)=>readAdminVehicle(db,f.actor,f.vehicle.id,at);
   assert.equal((await adminCar(new Date(+archivedAt-1))).cooperationOwner,null);
   assert.equal((await adminCar(archivedAt)).cooperationOwner?.id,f.owner.id);
   assert.equal((await adminCar(contractEnd)).cooperationOwner,null);
   const range={startDate:'2030-04-01',endDate:'2030-06-29'};
   for(const current of [a!,b!]){
    const id=current.vehicleId,bind=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:id}});
    await requireMainCarStockAgreement(db,id,range.startDate,3,true);
    const lessor={version:4,mode:'SIMPLE_AGREEMENT',executionMode:'ELECTRONIC',ownerId:current.ownerId,
     vehicleId:id,bindingRevision:bind.revision,agreementId:current.agreementId,agreementVersionId:current.agreementVersionId,
     agreementHash:current.contentHash,partnerRateBps:current.partnerRateBps,luxuryTerm:current.luxuryTerm,leaseRange:range};
    const revenue=await db.serial(tx=>snapshotLuxuryRevenueRule(tx,lessor.ownerId,id,range,lessor));
    assert.deepEqual(revenue,current);
    await assert.rejects(readRevenueRuleSnapshot(db,current.ownerId,id,range.startDate,range.endDate),code('SIMPLE_AGREEMENT_REQUIRED'));
    await assert.rejects(requireFrozenSimpleAgreement(db,id,lessor,revenue,range),code('SIMPLE_AGREEMENT_SNAPSHOT_MISMATCH'));
    const check=(l:any,r:any,dates:any=range)=>requireFrozenLuxuryAgreement(db,id,l,r,dates);
    assert.equal((await check(lessor,revenue)).id,current.agreementVersionId);
    for(const changed of [
     {...lessor,luxuryTerm:{...current.luxuryTerm,termHash:'0'.repeat(64)}},
     {...lessor,luxuryTerm:undefined},{...lessor,bindingRevision:bind.revision+1},
     {...lessor,partnerRateBps:0},{...lessor,vehicleId:id===a!.vehicleId?b!.vehicleId:a!.vehicleId}
    ])await assert.rejects(check(changed,revenue),code('LUXURY_AGREEMENT_CHANGED'));
    await assert.rejects(check(lessor,{...revenue,luxuryTerm:{...current.luxuryTerm,mode:'UNKNOWN'}}),code('LUXURY_AGREEMENT_CHANGED'));
    await assert.rejects(check(lessor,{...revenue,partnerRateBps:0}),code('LUXURY_AGREEMENT_CHANGED'));
    await assert.rejects(check(lessor,revenue,{startsAt:archivedAt,endsAt:new Date(+contractEnd+1)}),code('LUXURY_AGREEMENT_CHANGED'));
    assert.equal((await check(lessor,revenue,{startsAt:archivedAt,endsAt:contractEnd})).id,current.agreementVersionId);
   }
   await reconcileElectronicCooperation(db);
   const binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:f.vehicle.id}});
   const secondBinding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:otherVehicle.id}});
   const synthetic=await seedV31Subscription(db,{...f,platform,v31Sources:products,draft:saved});
   await verifySimpleCooperationMainCar(db,f,synthetic,platform,writer,true);
   const again=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...request,idempotencyKey:randomUUID(),
    replacements:[binding,secondBinding].map(({vehicleId,revision,agreementId})=>({vehicleId,revision,agreementId}))}));
   await assert.rejects(db.serial(tx=>prepareElectronicDocument(tx,{...input,resourceId:again.latestVersion.id,revision:again.revision,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'})),code('LUXURY_TERM_OVERLAP'));
   const exit={revision:binding.revision,idempotencyKey:randomUUID(),reason:'合成退出测试'};
   await db.serial(tx=>unbindPartnerVehicle(tx,f.actor,f.owner.id,saved.id,f.vehicle.id,exit));
   assert.equal(await readLuxuryAgreementSnapshot(db,f.vehicle.id),null);
   await assert.rejects(requireMainCarStockAgreement(db,f.vehicle.id,range.startDate,3,true),code('VEHICLE_UNAVAILABLE'));
   assert.equal((await readLuxuryAgreementSnapshot(db,otherVehicle.id))?.partnerRateBps,7600);
   const historical=await historicalLuxuryWindow(db,saved.latestVersion.id,f.vehicle.id,f.owner.id);
   const afterExit=await db.serial(tx=>f.service.detail(tx,f.actor,f.owner.id));
   assert.equal(afterExit.vehicleCount,1);
   const fixed=historical?.term;
   assert.equal(fixed?.mode==='FIXED_RENT'&&fixed.monthlyAmountFen,3000000);
   assert.equal(historical?.term.mode,'FIXED_RENT');assert.ok(historical!.endsAt<=new Date());
   const past=await preview.previewFixed(req,ownerId,original);
   assert.equal(past.agreement.endsAt,historical!.endsAt.toISOString());
   assert.equal(past.calculation.coveredMs,+historical!.endsAt-ms);
   assert.equal(past.agreement.signedSha256,fixedPreview.agreement.signedSha256);
   assert.equal(await db.partnerSettlementLine.count({where:{ownerId,sourceType:'C02_FIXED',category:'FIXED_RENT'}}),3);
   assert.equal(await db.partnerSettlement.count({where:{ownerId,status:'PAID',explanation:'单独合成费用'}}),1);
   assert.equal(await db.partnerSettlement.count({where:{ownerId,id:{in:adjustments}}}),adjustments.length);
   assert.equal(await db.partnerSettlement.count({where:{ownerId}}),beforeExitCount,'退出不更改既有结算单数量');
   await assert.rejects(historicalLuxuryWindow(db,saved.latestVersion.id,f.vehicle.id,platform.id),code('LUXURY_TERM_OWNER'));
   return;
  }
  assert.equal((await readSimpleAgreementSnapshot(db,f.vehicle.id))?.agreementVersionId,saved.latestVersion.id);
  const current=await resolveV31SourceIds(db,{ownerId:f.owner.id,cooperationVersionId:saved.latestVersion.id,vehicleId:f.vehicle.id,productVersionId:products.productVersionIds[0]});
  assert.deepEqual(current.missing,[],'new signed simple agreements do not acquire product, deposit, account or per-vehicle contractual authorization forms');
  assert.equal((current.snapshot as any).products[0].id,products.productVersionIds[0]);
  assert.equal((current.snapshot as any).cooperation.schema,'NINDA_SIMPLE_COOPERATION_V1');
  assert.deepEqual((current.snapshot as any).vehicles.map((v:any)=>v.id),[f.vehicle.id]);
  await db.partnerAgreementVehicle.delete({where:{vehicleId:otherVehicle.id}});
  await db.vehicleAssetProfile.update({where:{vehicleId:otherVehicle.id},data:{registeredOwnerName:'合成B车新登记人'}});
  const isolated=await resolveV31SourceIds(db,{ownerId:f.owner.id,cooperationVersionId:saved.latestVersion.id,vehicleId:f.vehicle.id,productVersionId:products.productVersionIds[0]});
  assert.deepEqual(isolated,current,'A order source is unchanged when B leaves the shared agreement and its facts change');
  const detached=await resolveV31SourceIds(db,{ownerId:f.owner.id,cooperationVersionId:saved.latestVersion.id,vehicleId:otherVehicle.id,productVersionId:products.productVersionIds[0]});assert.ok(detached.missing.some(m=>m.field===`vehicle.${otherVehicle.id}.cooperation`));
  const subscription=await seedV31Subscription(db,{...f,platform,v31Sources:products,draft:saved}),orderSource=await freezeV31Preparation(db,{kind:'SUBSCRIPTION',resourceId:subscription.order.id,revision:subscription.order.revision,businessHash:(subscription.order.finalPlanSnapshot as any).commercialHash});
  const parties=(await resolveElectronicPreparation(db,'SUBSCRIPTION',subscription.order.id)).parties.map((p:any)=>p.role==='CUSTOMER'?{...p,identityNumber:'SYNTHETIC ONLY',phone:'13800000000'}:p);
  const rendered=await resolveV31RenderSnapshot(db,orderSource,parties,'SYNTHETIC-ORDER',subscription.template);
  assert.match(rendered.values['vehicle.disclosures'],/已签合作协议版本/);assert.doesNotMatch(rendered.values['vehicle.disclosures'],/电池|BaaS/);
  assert.match(rendered.values['insurance.facts'],/未读取到有效保单/);
  await verifySimpleCooperationMainCar(db,f,subscription,platform,writer);
  const replacement=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,fileIds:[file.id],idempotencyKey:randomUUID()})),binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:f.vehicle.id}});
  const spare=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,fileIds:[file.id],idempotencyKey:randomUUID()}));
  await db.serial(tx=>f.service.discardDraft(tx,f.actor,f.owner.id,spare.id,spare.latestVersion.id,{revision:spare.revision,idempotencyKey:randomUUID()}));
  assert.deepEqual(await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:f.vehicle.id}}),binding);
  const prepareReplacement=(draft:any)=>db.serial(tx=>prepareElectronicDocument(tx,{kind:'COOPERATION',resourceId:draft.latestVersion.id,revision:draft.revision,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'}));
  await assert.rejects(prepareReplacement(replacement),code('SIMPLE_VEHICLE_CONFLICT'));
  const stale=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,fileIds:[file.id],agreementId:replacement.id,revision:replacement.revision,idempotencyKey:randomUUID(),replacements:[{vehicleId:f.vehicle.id,agreementId:binding.agreementId,revision:binding.revision+1}]}));
  await assert.rejects(prepareReplacement(stale),code('REVISION_CONFLICT'));
  const valid=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...f.body,fileIds:[file.id],agreementId:replacement.id,revision:stale.revision,idempotencyKey:randomUUID(),replacements:[{vehicleId:f.vehicle.id,agreementId:binding.agreementId,revision:binding.revision}]}));
  assert.ok((await prepareReplacement(valid)).taskId);assert.equal((await readSimpleAgreementSnapshot(db,f.vehicle.id))?.agreementVersionId,saved.latestVersion.id,'a prepared replacement never changes the active agreement');
  await db.storedFile.update({where:{id:file.id},data:{sha256:'b'.repeat(64)}});
  await assert.rejects(db.serial(tx=>prepareElectronicDocument(tx,{...input,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,fontPath:'C:/Windows/Fonts/msyh.ttc'})),code('SIMPLE_AGREEMENT_FILES'));
 }finally{if(previous===undefined)delete process.env.FADADA_PLATFORM_CUSTOMER_ID;else process.env.FADADA_PLATFORM_CUSTOMER_ID=previous;}
}));

test('approved cooperation template replaces an uploaded draft in a new simple agreement version',()=>electronic(async db=>{
 const f=await fixture(db),old=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,f.body));
 const type='ELECTRONIC_SIMPLE_COOPERATION',version=(await db.legalDocument.aggregate({where:{type},_max:{version:true}}))._max.version??0;
 const content='合作商统一授权平台在本协议约定的车辆和有效期内办理产品设计、展示及交易。具体交易条件由客户的逐单交易文件确认。';
 const document=await db.legalDocument.create({data:{type,version:version+1,title:'合成简化合作模板',content,status:'PUBLISHED',confirmedAt:new Date(),confirmedBy:f.actor.id}});
 const {hash}=await import('../src/common/data');
 const draft={...f.body,templateId:document.id,fileIds:[],agreementId:old.id,revision:old.revision,idempotencyKey:randomUUID()};
 const selected=await db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,draft));
 assert.notEqual(selected.latestVersion.id,old.latestVersion.id);
 assert.deepEqual(selected.latestVersion.electronicTerms.template,{id:document.id,version:document.version,hash:hash(content)});
 assert.deepEqual(new Set(selected.missingFields),new Set(['validFrom','validUntil']));
 assert.equal((await readSimpleAgreementFile(db,f.owner.id,old.id,f.file.id)).id,f.file.id);
 assert.equal(await db.partnerAgreementVehicle.count({where:{vehicleId:f.vehicle.id}}),0);
 await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...draft,fileIds:[f.file.id],revision:selected.revision,idempotencyKey:randomUUID()})),code('SIMPLE_COOPERATION_SOURCE'));
 await db.legalDocument.update({where:{id:document.id},data:{status:'RETIRED'}});
 await assert.rejects(db.serial(tx=>f.service.save(tx,f.actor,f.owner.id,{...draft,revision:selected.revision,idempotencyKey:randomUUID()})),code('SIMPLE_COOPERATION_TEMPLATE_NOT_APPROVED'));
}));
