import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {TestContext} from 'node:test';
import type {Vehicle} from '@prisma/client';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {finalizeElectronicArchive} from '../src/electronic-documents/archive';
import {activateElectronicSubscription} from '../src/electronic-documents/subscription';
import {archiveAllocationDocument,requireBlindBoxDeliveryDocuments} from '../src/luxury-blindbox/allocation-signing';
import {allocationDocumentKinds,type AllocationDocumentKind} from '../src/luxury-blindbox/allocation-document-kinds';
import type {SignerRole} from '../src/electronic-documents/types';
import {advancePaidBlindBoxOrder} from '../src/luxury-blindbox/initial-payments';
import {signingParties} from './electronic-fixtures';
import {alternateMainCar,sceneInsurance} from './luxury-scenario-fixture';
import {JourneyHarness} from './seven-module-journey-fixtures';
import {syntheticArchive} from './v31-initial-fixture';

export async function prepareRotationCars(h:JourneyHarness,first:Vehicle){
 const owner=await h.db.vehicleOwner.create({data:{name:'合成第二出租方',address:'合成地址',contactPhone:'13800000002',
  creditCode:'91'+randomUUID().replaceAll('-','').slice(0,16).toUpperCase(),createdBy:h.maker.id,cooperationMode:'SIMPLE',status:'VERIFIED'}});
 const second=await alternateMainCar(h,first,owner.id);
 await sceneInsurance(h,first.id);
 for(const [i,v] of [first,second].entries())await h.db.vehicle.update({where:{id:v.id},data:{
  plateNumber:'合成'+h.prefix.slice(-4)+i,conditionDisclosure:'合成车况查验记录',coverFileId:first.coverFileId,mediaFileIds:first.mediaFileIds,
 }});
}

export async function runR4Delivery(h:JourneyHarness,ctx:TestContext,order:any,customer:any,other:any,startsAt:Date){
 ctx.mock.timers.enable({apis:['Date'],now:Date.now()});
 const writer=new ContractPdfArtifactWriterService(h.db);
 const expiration=new Date(+startsAt+90*86400000);
 const plan=order.finalPlanSnapshot;
 await h.db.adminSession.updateMany({where:{adminId:h.maker.id},data:{expiresAt:expiration}});
 await h.db.customerSession.updateMany({where:{customerId:{in:[customer.id,other.id]}},data:{expiresAt:expiration}});
 async function archive(kind:'SUBSCRIPTION'|AllocationDocumentKind,resourceId:string,revision:number){
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
  const prepared=await h.db.serial(tx=>prepareElectronicDocument(tx,{kind,resourceId,revision,idempotencyKey:randomUUID()},h.maker.id,writer,{
   fontPath:process.env.CONTRACT_CJK_FONT_PATH,
   resolveParties:async(tx,id)=>{
    const v=await tx.archiveVersion.findUniqueOrThrow({where:{id}});
    return (v.partiesSnapshot as {role:SignerRole;partyId:string}[]).map(({role,partyId})=>{
     const p=signingParties().find(s=>s.role===(role==='ACTUAL_OWNER'?'OWNER':role))!;
     const cross=role==='ACTUAL_OWNER';
     return {...p,role,subjectId:partyId,providerCustomerId:'local-'+partyId,autoAuthority:null,
      signatureId:cross?'seal-actual-owner':p.signatureId,certificate:{...p.certificate,
       serialNo:'certificate-'+role,subjectHash:cross?'4'.repeat(64):p.certificate.subjectHash,
       validUntil:expiration.toISOString(),checkedAt:new Date().toISOString()}};
    });
   },
  }));
  ctx.mock.timers.tick(120000);
  const beforeLastSignature=kind==='BLIND_BOX_CROSS_ALLOCATION'||kind==='BLIND_BOX_CROSS_LESSOR'
   ?async(tx:any,taskId:string)=>{
    assert.equal(await tx.electronicSigningParty.count({where:{taskId,status:'SIGNED'}}),3);
    await tx.$executeRawUnsafe('SAVEPOINT missing_fourth_signature');
    await assert.rejects(tx.electronicSigningTask.update({where:{id:taskId},data:{status:'ARCHIVED'}}),/Every required electronic party must sign before archive/);
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT missing_fourth_signature');
   }:undefined;
  await syntheticArchive(h.db,{writer},{...prepared,deferArchive:true,beforeLastSignature});
  await h.db.serial(async tx=>{
   await finalizeElectronicArchive(tx,prepared.taskId);
   const task=await tx.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
   if(kind==='SUBSCRIPTION')await activateElectronicSubscription(tx,task);
   else await archiveAllocationDocument(tx,{...task,kind,orderId:order.id,customerId:customer.id});
  });
 }
 await archive('SUBSCRIPTION',order.id,0);
 const identity=await h.db.wechatIdentity.findUniqueOrThrow({where:{customerId_appId:{customerId:customer.id,appId:order.originAppId}}});
 for(const bill of order.bills){
  await h.db.payment.create({data:{billId:bill.id,customerId:customer.id,amount:bill.amount,status:'SUCCEEDED',idempotencyKey:randomUUID(),
   appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant',providerTransactionId:'synthetic-'+randomUUID(),succeededAt:new Date()}});
  await h.db.bill.update({where:{id:bill.id},data:{paidAmount:bill.amount,status:'PAID'}});
 }
 assert.equal(await h.db.serial(tx=>advancePaidBlindBoxOrder(tx,order.id,new Date())),true);
 const allocation=await h.db.luxuryBlindBoxAllocation.findFirstOrThrow({where:{orderId:order.id}});
 async function drawAndSign(allocationId:string,rotation:boolean){
  const path='/customer/luxury/blind-box/allocations/'+allocationId;
  const choices=await h.get(path+'/candidates?round=FIRST',customer);
  if(rotation)assert.equal((await h.post(path+'/acknowledge-rotation',{revision:choices.revision,candidateFingerprint:choices.fingerprint},customer)).timely,true);
  const draw=await h.post(path+'/draw',{revision:choices.revision,round:'FIRST',candidateFingerprint:choices.fingerprint,idempotencyKey:randomUUID()},customer);
  const disclosure=await h.get(path+'/disclosure',customer);
  await h.post(path+'/acknowledge-disclosure',{acknowledged:true,fingerprint:disclosure.fingerprint},customer);
  const confirmed=await h.post(path+'/confirm',{revision:draw.revision},customer);
  const row=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:allocationId}});
  const actual=await h.db.partnerAgreementVehicle.findFirstOrThrow({where:{vehicleId:row.currentVehicleId!}});
  const kinds=allocationDocumentKinds(plan.lessorSnapshot.ownerId,actual.ownerId);
  for(const kind of kinds){
   await archive(kind,allocationId,confirmed.revision);
   if(kind==='BLIND_BOX_CROSS_ALLOCATION'){
    await assert.rejects(h.db.serial(tx=>requireBlindBoxDeliveryDocuments(tx,allocationId,order.id,row.currentVehicleId!,new Date())),
     (e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_DELIVERY_DOCUMENT_REQUIRED');
   }
  }
 }
 await drawAndSign(allocation.id,false);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id}}),0);
 ctx.mock.timers.setTime(+startsAt+60_000);
 const physical='/admin/luxury/blind-box/orders/'+order.id+'/handovers';
 async function deliver(allocationId:string,readingKm:number){
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
  const file=await h.proof(h.maker,'evidence',true);
  const receipt={direction:'DELIVERY',allocationId,actualAt:new Date().toISOString(),readingKm,
   location:'本地交接场地',inspection:'现场检查原始记录',fileIds:[file.id],idempotencyKey:randomUUID()};
  const sent=await h.post(physical,receipt);
  assert.deepEqual(await h.post(physical,receipt),sent);
  assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{allocationId}}),0);
  const view=await h.get('/customer/handovers/'+sent.id,customer);
  await h.reject('/customer/handovers/'+sent.id,undefined,other,'NOT_FOUND');
  await h.reject('/customer/files/'+file.id,undefined,other,'NOT_FOUND');
  assert.equal((await h.raw('/customer/files/'+file.id,undefined,customer)).status,200);
  await h.post('/customer/handovers/'+sent.id+'/confirm',{revision:view.revision,manifestHash:view.manifestHash,readFileIds:[file.id],fileIds:[],
   idempotencyKey:randomUUID(),documentId:view.onlineRecord.documentId,termsVersion:view.onlineRecord.termsVersion,termsHash:view.onlineRecord.termsHash,termsAccepted:true},customer);
  const accepted=await h.db.handover.findUniqueOrThrow({where:{id:sent.id}});
  await h.post('/admin/handovers/'+sent.id+'/complete',{revision:accepted.revision,idempotencyKey:randomUUID()});
  const used=await h.db.luxuryBlindBoxCustody.findFirstOrThrow({where:{orderId:order.id,returnedAt:null}});
  assert.equal(+used.deliveredAt,Date.parse(receipt.actualAt));
  assert.equal(+used.rotationDueAt-+used.deliveredAt,720*3600000);
  return used;
 }
 const b02=plan.blindBoxPackageSnapshot.documents.allocation.id;
 await h.db.legalDocument.update({where:{id:b02},data:{status:'RETIRED'}});
 const used=await deliver(allocation.id,600).finally(()=>h.db.legalDocument.update({where:{id:b02},data:{status:'PUBLISHED'}}));
 assert.equal(+used.rotationDueAt-+used.noticeDueAt!,72*3600000);
 const originalPeriods=await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},select:{id:true,startDate:true,endDate:true}});
 const rotation=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',{custodyId:used.id,exchangeAt:used.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'});
 await drawAndSign(rotation.id,true);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id,returnedAt:null}}),1);
 ctx.mock.timers.setTime(+used.rotationDueAt);
 async function receive(allocationId:string,direction:'ROTATION_RETURN'|'SEGMENT_RETURN',readingKm:number){
  const returned={direction,allocationId,actualAt:new Date().toISOString(),readingKm,location:'本地换车场地',inspection:'已实际收回查验',
   fileIds:[(await h.proof(h.maker,'evidence',true)).id],idempotencyKey:randomUUID()};
  const received=await h.post(physical,returned);
  assert.deepEqual(await h.post(physical,returned),received);
  const closed=await h.db.luxuryBlindBoxCustody.findFirstOrThrow({where:{allocationId}});
  assert.equal(closed.returnKind,direction==='ROTATION_RETURN'?'ROTATION':'SEGMENT_RETURN');assert.equal(closed.returnHandoverId,received.id);
  const fact=await h.db.vehicleReceiptEvent.findUniqueOrThrow({where:{id:closed.receiptEventId!}});
  assert.equal(fact.readingKm,readingKm);assert.equal(closed.returnedAt?.toISOString(),fact.receivedAt.toISOString());
  const receiptView=await h.get('/customer/handovers/'+received.id,customer);assert.equal(receiptView.signingReadiness.stage,'RECEIVED');
 }
 await receive(allocation.id,'ROTATION_RETURN',640);
 ctx.mock.timers.tick(60000);
 const replacement=await deliver(rotation.id,700);
 assert.notEqual(replacement.vehicleId,used.vehicleId);
 assert.equal(replacement.segmentReservationId,used.segmentReservationId);
 const back=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',{custodyId:replacement.id,exchangeAt:replacement.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'});
 await drawAndSign(back.id,true);
 ctx.mock.timers.setTime(+replacement.rotationDueAt);
 await receive(rotation.id,'ROTATION_RETURN',730);
 ctx.mock.timers.tick(60000);
 const again=await deliver(back.id,800);
 assert.equal(again.vehicleId,used.vehicleId);
 assert.notEqual(again.id,used.id);
 assert.equal(+again.rotationDueAt,+again.deliveredAt+720*3600000);
 assert.deepEqual(await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},select:{id:true,startDate:true,endDate:true}}),originalPeriods);
 ctx.mock.timers.tick(3600000);
 await receive(back.id,'SEGMENT_RETURN',810);
 assert.equal(await h.db.usageAccount.count({where:{orderId:order.id}}),1);
 for(const kind of ['BLIND_BOX_ALLOCATION','BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR']){
  const signed=await h.db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind,status:'ARCHIVED'},include:{parties:true}});
  assert.equal(signed.parties.length,kind==='BLIND_BOX_ALLOCATION'?3:4);assert.ok(signed.parties.every(p=>p.status==='SIGNED'));
 }
 assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
}
