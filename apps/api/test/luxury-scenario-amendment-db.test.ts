import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {command} from './seven-module-journey-fixtures';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {finishVirtualTask} from './v31-virtual-fixture';
import {requireElectronicSwapChain} from '../src/vehicle-changes/electronic-source';

for(const variant of ['RESTORE_MAINCAR','END_SUBSCRIPTION','PERMANENT_MAINCAR_CHANGE','LATE_CUSTOMER_RESTORE'] as const){
 const late=variant==='LATE_CUSTOMER_RESTORE',result=late?'RESTORE_MAINCAR':variant;
 test('signed in-service agreement produces '+variant+' from original applied outbound',async(t)=>{
  await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,scene,ret,out,booking,terms,owner,platform,physical,refreshTestIdentity,endAt,returnVehicle,task})=>{
   const path='/luxury/scenarios/'+booking.id+'/amendments';
   const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
   const oldQuote=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
   const hold=await db.vehicleHold.findFirstOrThrow({where:{changeId:ret.id,quoteId:oldQuote.id,status:'HELD'}});
   const returnAt=result==='END_SUBSCRIPTION'?+b.serviceEndAt:+endAt+86400000;
   const ending=result==='END_SUBSCRIPTION';
   let casePath='',caseRevision=0,caseId='',temporary:any=null,frozen:any=null;
   if(late||ending){
    t.mock.timers.setTime(+endAt+3*3600000);await refreshTestIdentity();
    const opened=await h.post('/admin/luxury/scenarios/'+b.id+'/exception',command(b.revision));
    caseId=opened.id;casePath='/admin/luxury/fulfillment-cases/'+caseId;
    const evidence=await h.proof(h.maker);
    const segment=await h.post(casePath+'/responsibilities',{...command(opened.revision),kind:'CUSTOMER_LATE',startAt:endAt.toISOString(),endAt:new Date().toISOString(),evidenceId:evidence.id});
    caseRevision=segment.revision;
    if(ending){
     temporary=await h.post(casePath+'/temporary-offers',{...command(caseRevision),offerVersionId:b.sceneOfferVersionId,vehicleId:scene.vehicleId});
     caseRevision=temporary.revision;
     frozen=await h.post(casePath+'/settlements',{...command(caseRevision),asOf:new Date().toISOString()});
     const active=await h.get('/customer/luxury/fulfillment-cases/'+caseId,customer);assert.ok(active.availableActions.includes('temporary-response'));
    }
   }
   const permanent=result==='PERMANENT_MAINCAR_CHANGE';
   let revision=b.revision;
   if(variant==='RESTORE_MAINCAR'){
    const draft=await h.post('/admin'+path,{...command(revision),reason:'本地未外发文书撤销核验',kind:'RETURN_EXTENSION',returnAt:new Date(returnAt).toISOString()});
    const accepted=await h.post('/customer'+path+'/'+draft.id+'/confirm',{...command(draft.revision),quoteId:draft.quoteId,commercialHash:draft.commercialHash},customer);
    const preparation=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'VEHICLE_SWAP',resourceId:draft.id,...command(accepted.changeRevision)},h.reviewer.id,new ContractPdfArtifactWriterService(db),{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
    const preparedTask=await db.electronicSigningTask.findUniqueOrThrow({where:{id:preparation.taskId}});
    await h.post('/admin/electronic-documents/'+preparedTask.id+'/withdraw',{...command(preparedTask.revision),reason:'本地未外发文书撤回'});
    const stopped=await db.electronicSigningTask.findUniqueOrThrow({where:{id:preparedTask.id},include:{parties:true}});
    assert.equal(stopped.stopStatus,'STOPPED_LOCAL_ONLY');assert.ok(stopped.parties.every((p:any)=>!p.attemptedAt));
    const cancelled=await h.post('/admin'+path+'/'+draft.id+'/cancel',{...command(accepted.revision),reason:'撤销已核实本地停止的变更'});
    const {requireResolvedSceneSigning}=await import('../src/luxury-scenarios/exception-evidence');
    await db.serial((tx:any)=>requireResolvedSceneSigning(tx,b));
    revision=cancelled.revision;
   }
   const proposed=await h.post('/admin'+path,{...command(revision),reason:'客户与出租方协商调整恢复安排',...(permanent?{kind:result,offerVersionId:b.sceneOfferVersionId}:{kind:'RETURN_EXTENSION',returnAt:new Date(returnAt).toISOString(),...(ending?{chargeStartAt:new Date(returnAt-86400000).toISOString()}:{})})});
   assert.equal(proposed.status,'AWAITING_CONFIRMATION');
   assert.equal((await db.orderChange.findUniqueOrThrow({where:{id:ret.id}})).status,'AWAITING_CONFIRMATION');
   const pending=await h.get('/customer/luxury/scenarios/'+b.id,customer);
   assert.ok(pending.blockers.some((i:any)=>i.code==='SCENE_AMENDMENT_PENDING'));assert.ok(!pending.availableActions.includes('CONFIRM_RETURN'));
   await h.reject('/customer/luxury/scenarios/'+b.id+'/confirm-return',{...command(proposed.revision),quoteId:oldQuote.id,commercialHash:oldQuote.commercialHash},customer,'SCENE_AMENDMENT_PENDING');
   if(variant==='RESTORE_MAINCAR'){
    const bill=await db.bill.findFirstOrThrow({where:{orderId:order.id,type:'SUBSCRIPTION'}}),pending=await db.payment.create({data:{billId:bill.id,customerId:customer.id,amount:1,status:'PENDING',idempotencyKey:proposed.id}});
    const list=()=>h.get('/customer'+path,customer).then((r:any)=>r.items.find((x:any)=>x.id===proposed.id));
    const blocked=await list();assert.ok(!blocked.availableActions.includes('CONFIRM_AMENDMENT'));assert.equal(blocked.blockers[0].code,'SCENE_AMENDMENT_FINANCE_PENDING');
    await h.reject('/customer'+path+'/'+proposed.id+'/confirm',{...command(proposed.revision),quoteId:proposed.quoteId,commercialHash:proposed.commercialHash},customer,'SCENE_AMENDMENT_FINANCE_PENDING');
    await db.payment.update({where:{id:pending.id},data:{status:'CLOSED'}});assert.ok((await list()).availableActions.includes('CONFIRM_AMENDMENT'));
   }
   const confirmed=await h.post('/customer'+path+'/'+proposed.id+'/confirm',{...command(proposed.revision),quoteId:proposed.quoteId,commercialHash:proposed.commercialHash},customer);
   assert.equal(confirmed.status,'AWAITING_SIGNATURE');
   assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).effectiveTermsVersionId,terms.id);
   assert.equal((await db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'HELD');
   const prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'VEHICLE_SWAP',resourceId:proposed.id,...command(confirmed.changeRevision)},h.reviewer.id,new ContractPdfArtifactWriterService(db),{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
   const doc=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
   assert.notEqual(doc.contractId,task.contractId);
   await h.reject('/admin'+path+'/'+proposed.id+'/cancel',{...command(confirmed.revision),reason:'尚未核清外部签署状态'},h.maker,'SCENE_AMENDMENT_SIGNATURE_PENDING');
   await finishVirtualTask(h,doc,[{kind:'CUSTOMER',id:customer.id},{kind:'OWNER',id:owner.managerCustomerId,ownerId:owner.ownerId},{kind:'OWNER',id:platform.managerCustomerId,ownerId:platform.ownerId}]);
   const fresh=await db.order.findUniqueOrThrow({where:{id:order.id}});
   const effective=await db.orderTermsVersion.findUniqueOrThrow({where:{id:fresh.effectiveTermsVersionId}});
   assert.equal(effective.quoteId,proposed.quoteId);assert.equal(effective.offlineArchiveVersionId,doc.archiveVersionId);
   assert.equal(effective.snapshot.sceneAmendment.effectiveReturnDisposition,result);
   assert.equal(effective.snapshot.commercialHash,proposed.commercialHash);assert.equal(effective.snapshot.amendmentContractId,doc.contractId);
   assert.equal(fresh.currentAssignmentId,scene.id);assert.equal(await db.vehicleAssignment.count({where:{orderId:order.id}}),2);
   assert.equal((await db.orderChange.findUniqueOrThrow({where:{id:proposed.id}})).status,'APPLIED');
   const chain=await requireElectronicSwapChain(db,fresh);assert.deepEqual(chain.amendmentVersionIds,[task.archiveVersionId,doc.archiveVersionId]);
   const {readSignedRemedyChanges}=await import('../src/luxury-scenarios/exception-amendments');
   const orig=await db.delayQuote.findUniqueOrThrow({where:{id:out.activeQuoteId}});
   for(const at of [+effective.effectiveAt,+effective.effectiveAt+1]){
    const remedy=await readSignedRemedyChanges(db,b,orig,at);
    assert.equal(remedy.sources.at(-1)?.termsId,effective.id);assert.equal(remedy.sources.at(-1)?.archiveVersionId,doc.archiveVersionId);
    if(permanent)assert.equal(remedy.stops.at(-1)?.kind,'PERMANENT_CHANGE');else{assert.equal(remedy.effectiveReturnAt,returnAt);assert.equal(remedy.disposition,result);}
   }
   if(late){
    assert.equal(effective.snapshot.luxuryFulfillmentAmendment.dailyUpgradeFen,0);
    assert.ok(+effective.effectiveAt>+endAt&&+effective.effectiveAt<returnAt);
    const proposal=await h.post(casePath+'/settlements',{...command(caseRevision),asOf:new Date().toISOString()});
    const billable=proposal.calculation.lines.filter((l:any)=>l.kind==='LATE_SURCHARGE');
    assert.ok(billable.some((l:any)=>l.displayFen>0));assert.ok(billable.every((l:any)=>l.endAt<=+effective.effectiveAt));
    assert.equal(await db.bill.count({where:{orderId:order.id,type:'LUXURY_EXTENSION'}}),0);
   }
   if(ending){
    const mine='/customer/luxury/fulfillment-cases/'+caseId;
    const customerCase=await h.get(mine,customer),adminCase=await h.get(casePath);
    assert.ok(!adminCase.availableActions.includes('temporary-offers')&&!customerCase.availableActions.includes('temporary-response'));
    assert.deepEqual(customerCase.facts.find((f:any)=>f.id===temporary.fact.id).availableActions,[]);
    const before=await db.luxurySettlement.findUniqueOrThrow({where:{id:frozen.id}});
    await h.reject(casePath+'/temporary-offers',{...command(caseRevision),offerVersionId:b.sceneOfferVersionId,vehicleId:scene.vehicleId},h.maker,'TEMPORARY_OFFER_CLOSED');
    await h.reject(mine+'/temporary-response',{...command(caseRevision),offerId:temporary.fact.id,offerHash:temporary.fact.sourceHash,decision:'ACCEPT'},customer,'TEMPORARY_OFFER_CLOSED');
    assert.deepEqual(await db.luxurySettlement.findUniqueOrThrow({where:{id:frozen.id}}),before);
    assert.equal((await h.get(mine,customer)).revision,caseRevision);
   }
   const checked=await h.get('/customer/luxury/scenarios/'+b.id,customer);
   assert.equal(checked.effectiveReturnDisposition,result);assert.equal(checked.amendmentProof.archiveVersionId,doc.archiveVersionId);assert.equal(+new Date(checked.endAt),+endAt);
   const updated=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:b.id}});
   assert.equal(+updated.endAt,+endAt);assert.equal(updated.confirmedOutboundQuoteId,b.confirmedOutboundQuoteId);
   assert.equal((await db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'RELEASED');
   const next=await db.orderChange.findUniqueOrThrow({where:{id:ret.id}});
   if(result==='RESTORE_MAINCAR'){
    const quote=await db.delayQuote.findUniqueOrThrow({where:{id:next.activeQuoteId}});
    assert.notEqual(quote.id,oldQuote.id);assert.equal(next.priorTermsVersionId,effective.id);
    await h.post('/customer/luxury/scenarios/'+b.id+'/confirm-return',{...command(updated.revision),quoteId:quote.id,commercialHash:quote.commercialHash},customer);
    t.mock.timers.setTime(returnAt+60000);await refreshTestIdentity();
    await physical('SWAP_RETURN',ret.id,8350);await physical('SWAP_DELIVERY',ret.id,625);
    assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).vehicleId,returnVehicle.id);
   }else{
    assert.equal(next.status,'CANCELLED');assert.equal(await db.vehicleHold.count({where:{scenarioId:b.id,status:'HELD'}}),0);
    if(permanent){
     assert.ok(updated.closedAt);assert.equal(effective.snapshot.effectiveMainCarSnapshot.offerVersionId,b.sceneOfferVersionId);
     const {liveTerms}=await import('../src/luxury-scenarios/source-readiness');
     const nextBookingSource=await liveTerms(db,fresh);assert.equal(nextBookingSource.main.snapshotHash,effective.snapshot.effectiveMainCarSnapshot.snapshotHash);
    }
    else{assert.equal(updated.closedAt,null);t.mock.timers.setTime(returnAt+60000);await refreshTestIdentity();const final=await physical('RETURN',null,8350);assert.equal((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:b.id}})).finalHandoverId,final.id);}
   }
   assert.equal((await db.orderChange.findUniqueOrThrow({where:{id:out.id}})).activeQuoteId,b.confirmedOutboundQuoteId);
  },late||result==='END_SUBSCRIPTION'?'CUSTOMER_SCENE':'PROVIDER_REPLACEMENT',result==='END_SUBSCRIPTION');
 });
}
