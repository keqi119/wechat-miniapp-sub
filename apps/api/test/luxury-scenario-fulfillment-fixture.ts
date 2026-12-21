import {receivePolicies} from './direct-insurance-cases';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {confirmedSceneFixture} from './luxury-scenario-fixture';
import {command} from './seven-module-journey-fixtures';
import {prepareForSigning} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {finishVirtualTask} from './v31-virtual-fixture';
import {FieldHandoverService} from '../src/field-handover/service';
import {VehicleReceiptController} from '../src/offline-documents/vehicle-receipt';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';
import {requireElectronicSwapChain} from '../src/vehicle-changes/electronic-source';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {segmentedJourney} from './segmented-lifecycle-journey';

export async function runScenarioJourney(tctx:TestContext,disposition:'RESTORE_MAINCAR'|'END_SUBSCRIPTION'|'END_SEGMENT',afterOutbound?:(context:any)=>Promise<void>,reason:'CUSTOMER_SCENE'|'PROVIDER_REPLACEMENT'='PROVIDER_REPLACEMENT',nearServiceEnd=false,sceneDays?:number,segmented=false,reviseFirstDelivery=false,options:{commercialV2?:boolean;dailyRent?:boolean;signedScene?:boolean;activeOrder?:{h:any;order:any;customer:any;main:any;sceneMonthlyFeeAmount:number;onDelivery?:()=>Promise<void>}}={}){
  const active=options.activeOrder;
  if(active)assert.ok(segmented&&disposition==='RESTORE_MAINCAR');
  if(segmented&&!active)tctx.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
  const journey=active?(fn:any)=>fn(active.h,active.order,active.customer,active.main):segmented?(fn:any)=>segmentedJourney(tctx.mock.timers,fn,undefined,options):mainCarJourney;
  await journey(async(h:any,order:any,customer:any,main:any)=>{
   const db=h.db,where={orderId:order.id},before=await db.serviceObligation.findMany({where,orderBy:{id:'asc'}});
   const {booking,returnVehicle,startAt,endAt}=await confirmedSceneFixture(h,order,customer,main,{reason,disposition,alternateReturn:!active&&disposition==='RESTORE_MAINCAR',nearServiceEnd,sceneDays,signedScene:options.signedScene,sceneMonthlyFeeAmount:active?.sceneMonthlyFeeAmount});
   if(segmented){assert.equal(booking.returnDisposition,disposition);assert.equal(await db.orderServiceStage.count({where}),0);}
   assert.equal(await db.orderChange.count({where:{...where,leg:'RETURN'}}),0);
   const out=await db.orderChange.findUniqueOrThrow({where:{id:booking.outboundChangeId}});
   if(reason==='PROVIDER_REPLACEMENT'){
   const work=await db.assetWorkOrder.findUniqueOrThrow({where:{id:(await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).workOrderId}});
   const {readScenarioLegFunding}=await import('../src/luxury-scenarios/finance');
   await assert.rejects(db.serial(async(tx:any)=>{
    await tx.assetWorkOrder.update({where:{id:work.id},data:{occurredAt:new Date(+work.occurredAt+1000)}});
    await readScenarioLegFunding(tx,out.id);
   }),(e:any)=>e.getResponse?.().error.code==='SCENE_WORK_ORDER_REQUIRED');
   await assert.rejects(db.serial(async(tx:any)=>{
    const q=await tx.delayQuote.findUniqueOrThrow({where:{id:out.activeQuoteId}});
    await tx.delayQuote.update({where:{id:q.id},data:{snapshot:{...q.snapshot,price:{...q.snapshot.price,serviceFeeFen:80000,totalFen:80000}}}});
    await readScenarioLegFunding(tx,out.id);
   }),(e:any)=>e.getResponse?.().error.code==='SCENE_SOURCE_CHANGED');
   }
   const accepted=await db.delayQuote.findUniqueOrThrow({where:{id:out.activeQuoteId}});
   if(segmented){const original=await db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind:'SUBSCRIPTION'}});await db.ownerSeal.updateMany({where:{ownerId:{in:[original.ownerId,original.platformSubjectId]}},data:{checkedAt:new Date()}});}
   const template=await db.legalDocument.update({where:{id:accepted.snapshot.template.documentId},data:{status:'RETIRED'}});
   await db.legalDocument.create({data:{type:template.type,title:'下一版合成场景协议',version:template.version+1,content:template.content,status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
   const prepared=await prepareForSigning(db,{kind:'VEHICLE_SWAP',resourceId:out.id,...command(out.revision)},h.reviewer.id,new ContractPdfArtifactWriterService(db));
   const task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
   assert.equal((await db.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId}})).templateId,template.id);
   const owner=await db.ownerESignAccount.findUniqueOrThrow({where:{ownerId:task.ownerId}}),platform=await db.ownerESignAccount.findUniqueOrThrow({where:{ownerId:task.platformSubjectId}});
   await finishVirtualTask(h,task,[{kind:'CUSTOMER',id:customer.id},{kind:'OWNER',id:owner.managerCustomerId,ownerId:owner.ownerId},{kind:'OWNER',id:platform.managerCustomerId,ownerId:platform.ownerId}]);
   await assert.rejects(db.serial(async(tx:any)=>{
    await tx.contract.update({where:{id:task.contractId},data:{templateVersion:template.version+1}});
    const {requireScenarioAgreement}=await import('../src/luxury-scenarios/contracts');
    const {requireScenarioLegSource}=await import('../src/luxury-scenarios/source');
    await requireScenarioAgreement(tx,await requireScenarioLegSource(tx,out.id));
   }),(e:any)=>e.getResponse?.().error.code==='SCENE_AGREEMENT_SCOPE_CHANGED');
   if(reason==='CUSTOMER_SCENE'){
    const {BillingService}=await import('../src/billing/billing');
    const {readScenarioLegFunding}=await import('../src/luxury-scenarios/finance');
    const bill=await db.bill.findUniqueOrThrow({where:{scenarioQuoteId:out.activeQuoteId}});
    if(segmented)assert.equal(bill.luxurySegmentId,(await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).termsSourceId);
    assert.equal((await readScenarioLegFunding(db,out.id)).ready,false);
    const finance=await h.staff('FINANCE','场景收款复核');
    await h.post('/admin/bills/'+bill.id+'/review',{decision:'APPROVED',note:'签署来源及报价核验'},finance);
    await h.post('/admin/bills/'+bill.id+'/publish',{},finance);
    const billing=new BillingService(db,h.payment),payer=await db.customer.findUniqueOrThrow({where:{id:customer.id}});
    const pay=h.payment.identityForApp?await h.post('/customer/bills/'+bill.id+'/pay',{idempotencyKey:randomUUID()},customer):await billing.pay(payer,bill.id,randomUUID());h.payment.capture(pay.paymentId);
    const callback={...await h.payment.query(pay.paymentId),succeededAt:new Date().toISOString()};
    await billing.settle(pay.paymentId,callback);await billing.settle(pay.paymentId,callback);
    assert.equal((await readScenarioLegFunding(db,out.id)).ready,true);
   }
   const unrelated=await h.proof(await h.customer('另一位交接客户'),'evidence',true);
   // The booking was made and signed at wall-clock time. Drive actual collection and
   // delivery at the fixture dates, including actual final custody after expiry.
   if(segmented)tctx.mock.timers.setTime(+startAt+60000);else tctx.mock.timers.enable({apis:['Date'],now:new Date(+startAt+60000)});
   async function refreshTestIdentity(){
    const now=new Date(),expiresAt=new Date(+now+3600000),cert={checkedAt:now,certCheckedAt:now,certValidUntil:new Date(+now+86400000)};
    await db.customerSession.updateMany({where:{customerId:customer.id},data:{expiresAt}});
    await db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id]}},data:{expiresAt}});
    await db.eSignAccount.update({where:{customerId:customer.id},data:cert});
    await db.ownerESignAccount.updateMany({where:{ownerId:{in:[owner.ownerId,platform.ownerId]}},data:cert});
    await db.ownerSeal.updateMany({where:{ownerId:{in:[owner.ownerId,platform.ownerId]}},data:{checkedAt:now}});
   }
   await refreshTestIdentity();
   const field=await db.adminUser.create({data:{username:randomUUID(),passwordHash:'synthetic',name:'场景交接',role:'FIELD'}}),actor=await db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}});
   const fields=new FieldHandoverService(db),receipts=new VehicleReceiptController(db),workflows=new WorkflowsController(db,{} as any,{} as any);
   const phases:string[]=[];
   const priorPhotos:string[]=[];

   async function physical(type:'SWAP_RETURN'|'SWAP_DELIVERY'|'RETURN',changeId:string|null,readingKm:number){
    let t=await fields.create({orderId:order.id,type,...(changeId?{changeId}:{}),assigneeId:field.id},actor);
    const bytes=Buffer.from('89504e470d0a1a0a0000000049454e44ae426082','hex');
    const photo=await fields.upload(t.id,t.version,{buffer:bytes,mimetype:'image/png',originalname:'scene.png',size:bytes.length} as any,field);
    const actualAt=new Date().toISOString();
    const draft={actualAt,readingKm,batteryPercent:60,place:'合成交接地',accessories:'齐全',condition:'正常',openItems:'无',resolutionPlan:'无',fileIds:[photo.id],...(segmented&&type==='RETURN'?{segmentReturnReason:+new Date(actualAt)>=Date.parse(booking.serviceEndAt)?'NORMAL_SEGMENT_END':'CUSTOMER_VOLUNTARY'}:{})};
    const foreign=priorPhotos.at(-1)??unrelated.id;
    await assert.rejects(fields.save(t.id,{version:photo.task.version,draft:{...draft,fileIds:[foreign]}},field),(e:any)=>e.getResponse?.().error.code==='FILE_OWNERSHIP');
    priorPhotos.push(photo.id);
    t=await fields.save(t.id,{version:photo.task.version,draft},field);
    t=await fields.publish(t.id,{version:t.version,checked:true,idempotencyKey:randomUUID()},field);
    let row=await db.handover.findUniqueOrThrow({where:{id:t.handoverId}});
    if(reviseFirstDelivery&&type==='SWAP_DELIVERY'&&changeId===out.id){
     const previous=row;
     await workflows.objectHandover(previous.id,{...command(previous.revision),manifestHash:previous.manifestHash,readFileIds:[],fileIds:[],reason:'现场车况描述需要更正后重新确认'},{customer:{id:customer.id}});
     t=await fields.save(t.id,{version:t.version,draft:{...draft,condition:'已核实右后门原有划痕',resolutionNote:'经双方现场复核更正车况并保留原版本'}},field);
     t=await fields.publish(t.id,{version:t.version,checked:true,idempotencyKey:randomUUID()},field);
     row=await db.handover.findUniqueOrThrow({where:{id:t.handoverId}});
     assert.equal((await db.handover.findUniqueOrThrow({where:{id:previous.id}})).status,'SUPERSEDED');assert.equal(row.previousHandoverId,previous.id);assert.equal(row.revision,previous.revision+1);assert.equal(row.luxurySegmentId,previous.luxurySegmentId);assert.notEqual(row.manifestHash,previous.manifestHash);
     const {assertOfflineSwapHandoverSource}=await import('../src/vehicle-changes/offline-physical-source');
     assertOfflineSwapHandoverSource(row,await db.orderChange.findUniqueOrThrow({where:{id:out.id}}),await db.delayQuote.findUniqueOrThrow({where:{id:out.activeQuoteId}}));
     await assert.rejects(workflows.confirmHandover(previous.id,{...command(previous.revision),manifestHash:previous.manifestHash,readFileIds:[photo.id],fileIds:[]},{customer:{id:customer.id}}));
    }
    if(type!=='SWAP_DELIVERY'){
     const input={receivedAt:actualAt,readingKm,storageLocation:'合成库房',evidenceFileIds:[photo.id],revision:0,handoverRevision:row.revision,manifestHash:row.manifestHash,taskVersion:t.version,idempotencyKey:randomUUID()};
     const e=await receipts.field(t.id,input,{admin:field});
     assert.ok(e.id);
    }
    if(type!=='SWAP_RETURN'){
     await new FilesController(db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
     const s=row.onlineRecordSnapshot;
     const confirmation={...command(row.revision),manifestHash:row.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:s.documentId,termsVersion:s.termsVersion,termsHash:s.termsHash,termsAccepted:true};
     if(s.insurance){
      const path='/customer/handovers/'+row.id,form=await h.get(path,customer);
      await h.post(path+'/confirm',await receivePolicies(h,customer,form,confirmation),customer);
     }else await workflows.confirmHandover(row.id,confirmation,{customer:{id:customer.id}});
     const input=command(row.revision);await workflows.complete(row.id,{admin:actor},input);await workflows.complete(row.id,{admin:actor},input);
    }
    phases.push(type);return row;
   }
   await assert.rejects(fields.create({orderId:order.id,type:'SWAP_DELIVERY',changeId:out.id,assigneeId:field.id},actor));
   await physical('SWAP_RETURN',out.id,621);
   const {guardScenarioHandover}=await import('../src/luxury-scenarios/fulfillment-guard');
   const batch={orderId:order.id,customerId:customer.id,changeId:out.id,type:'SWAP_DELIVERY',assignmentId:null,vehicleId:out.targetVehicleId};
   await assert.rejects(guardScenarioHandover(db,{...batch,actualAt:new Date(+startAt-1000),readingKm:8000}));
   await assert.rejects(guardScenarioHandover(db,{...batch,vehicleId:main.id}),(e:any)=>e.getResponse?.().error.code==='SCENE_TARGET_CHANGED');
   await assert.rejects(db.serial(async(tx:any)=>{
    const target=await tx.vehicle.findUniqueOrThrow({where:{id:out.targetVehicleId},include:{modelDefinition:true}});
    await tx.modelDefinition.update({where:{id:target.modelDefinitionId},data:{modelYear:target.modelDefinition.modelYear+1}});
    await guardScenarioHandover(tx,batch);
   }),(e:any)=>e.getResponse?.().error.code==='SCENE_TARGET_CHANGED');
   const delivery=await physical('SWAP_DELIVERY',out.id,8000);
   const scene=await db.vehicleAssignment.findUniqueOrThrow({where:{deliveryHandoverId:delivery.id}}),terms=await db.orderTermsVersion.findFirstOrThrow({where:{orderId:order.id,quoteId:out.activeQuoteId}});
   assert.equal(terms.snapshot.monthlyFeeAmount,order.finalPlanSnapshot.monthlyFeeAmount);
   assert.equal(terms.snapshot.depositAmount,order.finalPlanSnapshot.depositAmount);
   const ret=await db.orderChange.findFirst({where:{scenarioId:booking.id,leg:'RETURN'}});
   assert.equal(+(await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).endAt,+endAt);
   await active?.onDelivery?.();
   async function advanceToReturn(){tctx.mock.timers.setTime(+endAt+60000);await refreshTestIdentity();}
   if(afterOutbound){await afterOutbound({h,db,order,customer,main,scene,ret,out,booking,terms,owner,platform,physical,refreshTestIdentity,startAt,endAt,returnVehicle,task});return;}
   if(disposition==='RESTORE_MAINCAR'){
    if(active)assert.equal(returnVehicle.id,main.id);
    else assert.notEqual(returnVehicle.vin,main.vin);
    assert.equal(ret.targetVehicleId,returnVehicle.id);assert.equal(ret.originalAssignmentId,scene.id);assert.equal(ret.priorTermsVersionId,terms.id);
    const quote=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}}),b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
    assert.equal(quote.snapshot.agreementMode,'INHERITED_OUTBOUND');assert.equal(quote.snapshot.agreementProof.archiveVersionId,task.archiveVersionId);
    const {requireScenarioLegSource}=await import('../src/luxury-scenarios/source');
    await assert.rejects(db.serial(async(tx:any)=>{
     await tx.orderChange.update({where:{id:ret.id},data:{priorTermsHash:out.priorTermsHash}});
     await requireScenarioLegSource(tx,ret.id);
    }),(e:any)=>e.getResponse?.().error.code==='SCENE_PRIOR_TERMS_CHANGED');
    assert.equal(b.closedAt,null);
    await h.post('/customer/luxury/scenarios/'+booking.id+'/confirm-return',{...command(b.revision),quoteId:quote.id,commercialHash:quote.commercialHash},customer);
    await advanceToReturn();await physical('SWAP_RETURN',ret.id,8350);await physical('SWAP_DELIVERY',ret.id,625);
    assert.deepEqual(phases,['SWAP_RETURN','SWAP_DELIVERY','SWAP_RETURN','SWAP_DELIVERY']);
    assert.equal(await db.vehicleAssignment.count({where}),active?4:3);
    const recovered=await db.vehicleAssignment.findFirstOrThrow({where:{...where,status:'ACTIVE'}});
    assert.equal(recovered.vehicleId,returnVehicle.id);
    const proofRows=await db.vehicleAssignment.findMany({where:{...where,status:'CLOSED'}});
    assert.equal(proofRows.reduce((km:number,r:any)=>km+r.endReadingKm-r.startReadingKm,0),470);
   }else{
    assert.equal(ret,null);
    await advanceToReturn();const final=await physical('RETURN',null,8350);
    const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
    assert.equal(b.finalHandoverId,final.id);assert.equal(await db.vehicleReceiptEvent.count({where}),1);assert.equal(await db.returnSettlement.count({where}),segmented?0:1);
    assert.deepEqual(phases,['SWAP_RETURN','SWAP_DELIVERY','RETURN']);
    const closed=await db.vehicleAssignment.findMany({where:{...where,status:'CLOSED'}});
    assert.equal(closed.reduce((km:number,r:any)=>km+r.endReadingKm-r.startReadingKm,0),470);
    if(segmented){const annual=await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}}),part=await db.luxuryServiceSegment.findFirstOrThrow({where:{orderId:order.id,status:'RETURNED'}});assert.equal(annual.status,'PAUSED');assert.equal(annual.closedAt,null);assert.equal(part.returnHandoverId,final.id);assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'ACTIVE');assert.equal((await db.usageAccount.findUniqueOrThrow({where:{orderId:order.id}})).returnedOn,null);}
    else assert.equal((await db.returnSettlement.findUniqueOrThrow({where:{orderId:order.id}})).completedAt,null);
   }
   const chain=await requireElectronicSwapChain(db,await db.order.findUniqueOrThrow({where:{id:order.id}}));
   assert.deepEqual(chain.amendmentVersionIds,[task.archiveVersionId]);
   assert.equal(await db.swapReservation.count({where}),0);assert.equal(await db.swapCredit.count({where}),0);assert.equal(await db.swapLedger.count({where}),0);const sceneQuotes=await db.delayQuote.findMany({where:{change:{scenarioId:booking.id}},select:{id:true}});
   assert.equal(await db.swapFactFinance.count({where:{quoteId:{in:sceneQuotes.map((q:any)=>q.id)}}}),0);
   assert.equal(await db.electronicSigningTask.count({where:{...where,kind:'VEHICLE_SWAP'}}),1);
   if(reason==='CUSTOMER_SCENE'){
    const charges=await db.bill.findMany({where:{scenarioId:booking.id},include:{payments:true}});
    assert.equal(charges.length,1);assert.equal(charges[0].status,'PAID');assert.equal(charges[0].payments.filter((p:any)=>p.status==='SUCCEEDED').length,1);
   }
   assert.deepEqual(await db.serviceObligation.findMany({where,orderBy:{id:'asc'}}),before);
   assert.ok((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).closedAt);
  });
}
