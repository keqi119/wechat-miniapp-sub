import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
import {finishVirtualTask} from './v31-virtual-fixture';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {SimpleAgreementService,readLuxuryAgreementSnapshot} from '../src/partners/simple-agreements';

export async function signJourneyRevenue(h:JourneyHarness,vehicleId:string,ownerId:string,ownerActorId:string,platformId:string,platformActorId:string,plateNumber='合成测试C03',sceneDifference:'EXCLUDE'|'ACTUAL_VIN'|'AS_SIGNED'='EXCLUDE'){
 const {db}=h,adminId=h.maker.id;
 const owner=await db.vehicleOwner.findUniqueOrThrow({where:{id:ownerId}});
 await db.vehicle.update({where:{id:vehicleId},data:{plateNumber,assetProfile:{create:{registeredOwnerName:owner.name,createdBy:adminId,updatedBy:adminId}}}});
 const actor=await db.adminUser.findUniqueOrThrow({where:{id:adminId},select:{id:true,role:true,authVersion:true}});
 const writer=new ContractPdfArtifactWriterService(db),doc=await PDFDocument.create();
 doc.addPage().drawText('Test only / C01 and C03', {x:50,y:620});
 const file=await writer.persistPdf(Buffer.from(await doc.save()),{customerId:null,name:'合成测试逐车附件.pdf',purpose:'contract'});
 await db.storedFile.update({where:{id:file.id},data:{adminId}});
 const deal={mode:'REVENUE_SHARE',version:'1',number:'C03-TEST',vehicleId,partnerRateBps:7600,
  startsAt:'2025-01-01T00:00:00+08:00',endsAt:'2032-01-01T00:00:00+08:00',fileId:file.id,
  rounding:'LARGEST_REMAINDER',partialReceipt:'SOURCE_LINE',sceneDifference,excessMileage:'ACTUAL_VIN',
  taxBasis:'示例含税口径',invoiceTerms:'示例发票',paymentTerms:'依示例附件约定',statementDay:10};
 const saved=await db.serial(tx=>new SimpleAgreementService().save(tx,actor,ownerId,{...command(),cooperationMode:'SIMPLE',
  status:'DRAFT',fileIds:[file.id],vehicleIds:[vehicleId],partnerRateBps:null,referenceNumber:'C01-TEST',
  validFrom:'2025-01-01',validUntil:'2031-12-31',
  luxuryTerms:{schema:'LUXURY_COOPERATION_R4',frameworkVersion:'1',frameworkFileId:file.id,vehicles:[deal]}}));
 assert.deepEqual(saved.missingFields,[]);
 const input={kind:'COOPERATION',resourceId:saved.latestVersion.id,...command(saved.revision)};
 const prepared=await db.serial(tx=>prepareElectronicDocument(tx,input,adminId,writer,{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
 const task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
 await finishVirtualTask(h,task,[{kind:'OWNER',id:ownerActorId,ownerId},{kind:'OWNER',id:platformActorId,ownerId:platformId}]);
 const active=await readLuxuryAgreementSnapshot(db,vehicleId);
 assert.equal(active?.luxuryTerm?.mode,'REVENUE_SHARE');
 assert.equal(active?.partnerRateBps,7600);
}
