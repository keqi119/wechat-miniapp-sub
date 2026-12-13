import {monthlyBillingPolicy} from '../src/luxury-maincar/monthly-version';
import {mainCarR4Documents,r4MileageType} from '../src/luxury-maincar/r4-documents';
import {BillingService} from '../src/billing/billing';
import {publishBillAutomatically} from '../src/billing/auto-publication';
import {OrderProcessController} from '../src/orders/order-process.controller';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
import {signJourneyRevenue} from './partner-rent-journey-fixture';
import {mainCarSources,mainCarCustomer,appId} from './maincar-request-fixture';
import {seedVirtualEnterpriseProof,finishVirtualTask} from './v31-virtual-fixture';
import {lessorIdentityHash} from '../src/owner-signing/lessor';
import {segmentedMainCarTemplateType as legacyMainCarTemplateType,currentSegmentedMainCarTemplateType,currentMonthlyMainCarDocumentType,currentSceneDocumentType,dailyRentMainCarTemplateType,dailyRentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {dailyRentSceneTemplateType} from '../src/luxury-scenarios/scene-template';
import {versionSnapshot} from '../src/products/snapshot';
import {canonicalHash} from '../src/customers/types';
import {earliestSegmentDay} from '../src/luxury-subscription/rules';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {activateElectronicSubscription,readElectronicSubscriptionReady} from '../src/electronic-documents/subscription';
import {buildDefaultCommercialTerms} from '../src/applications/final-plan-defaults';

export async function segmentedJourney(clock:any,afterDelivery?:(h:any,order:any,customer:any,vehicle:any)=>Promise<void>,beforeDelivery?:(h:any,order:any,customer:any,vehicle:any)=>Promise<void>,options:{signedRevenue?:boolean;prepaidMonths?:3|6|12;commercialV2?:boolean;dailyRent?:boolean;useDefaultContactAddress?:boolean;beforeActivation?:(h:any,order:any,customer:any)=>Promise<void>}={}){
 const selected=options.prepaidMonths;
 const fees={3:4499900,6:4199900,12:3799900};
 if(selected)assert.ok(options.dailyRent,'月付链路须核验 R4 正文与订阅月特别约定');
 const currentCommercialRules=options.commercialV2||options.dailyRent;
 const mainCarTemplateType=options.dailyRent?dailyRentMainCarTemplateType:currentCommercialRules?currentSegmentedMainCarTemplateType:legacyMainCarTemplateType;
 const scenePolicyType=options.dailyRent?dailyRentSceneDocumentType:currentSceneDocumentType;
 const monthlyPolicyType=options.dailyRent?r4MileageType:currentCommercialRules?currentMonthlyMainCarDocumentType:'usage-policy-luxury-maincar-monthly-v1';
 const h=new JourneyHarness(),saved=new Map<string,string|undefined>();
 const set=(k:string,v:string)=>{if(!saved.has(k))saved.set(k,process.env[k]);process.env[k]=v;};
 try{
  set('WECHAT_MINIPROGRAM_APP_ID','test-standard');set('WECHAT_ADDITIONAL_MINIPROGRAMS_JSON',JSON.stringify([{appId,secret:'synthetic-only'}]));
  await h.start();set('NEW_ORDER_CONTRACT_MODE','ELECTRONIC');set('LUXURY_MAINCAR_TRANSACTIONS_ENABLED','true');
  const {vehicle,plan,offer,ownerId:owner}=await mainCarSources(h,undefined,options.signedRevenue),customer=await mainCarCustomer(h,'分段主驾链路');
  const version=await h.db.productVersion.update({where:{id:offer.productVersionId},data:{configurationVersion:3,...(selected?{termMonthlyFees:fees}:{}),mileagePerMonthKm:2200,excessMileagePriceAmount:1500},include:{items:{include:{benefitVersion:true}}}});
  const productSnapshot=versionSnapshot(version);await h.db.vehicleListing.update({where:{subscriptionPlanId:plan.id},data:{snapshot:productSnapshot,productSourceHash:canonicalHash(productSnapshot)}});
  await h.db.subscriptionPlan.update({where:{id:plan.id},data:{mileagePerMonthKm:2200,excessMileagePriceAmount:1500}});
  await h.db.legalDocument.update({where:{id:offer.policyDraft.quarterPolicyDocumentId},data:{type:monthlyPolicyType,version:((await h.db.legalDocument.aggregate({where:{type:monthlyPolicyType},_max:{version:true}}))._max.version??0)+1}});
  (offer.policyDraft as any).monthlyPolicyDocumentId=offer.policyDraft.quarterPolicyDocumentId;
  if(currentCommercialRules)await h.db.legalDocument.update({where:{id:offer.policyDraft.scenePolicyDocumentId},data:{type:scenePolicyType,version:((await h.db.legalDocument.aggregate({where:{type:scenePolicyType},_max:{version:true}}))._max.version??0)+1}});

  const now=new Date(),start=earliestSegmentDay(new Date(),false);
  const platform=await h.db.vehicleOwner.create({data:{name:'上海宁达信息科技有限公司',address:'合成地址',createdBy:h.maker.id}});
  const ownerActor=await h.customer('主驾出租人'),platformActor=await h.customer('主驾平台');
  await seedVirtualEnterpriseProof(h,owner,ownerActor.id);
  const enterprise=await seedVirtualEnterpriseProof(h,platform.id,platformActor.id);
  set('FADADA_PLATFORM_CUSTOMER_ID',enterprise.account.providerCustomerId!);set('FADADA_PLATFORM_SIGNATURE_ID',enterprise.seal.providerSignatureId);
  if(options.signedRevenue)await signJourneyRevenue(h,vehicle.id,owner,ownerActor.id,platform.id,platformActor.id);
  await h.db.customer.update({where:{id:customer.id},data:{mobile:'138'+Math.floor(10000000+Math.random()*89999999)}});
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:now,certStatus:'BOUND',certSerialNo:randomUUID(),certValidFrom:new Date(Date.now()-86400000),certValidUntil:new Date(Date.now()+86400000),certSubjectHash:'a'.repeat(64),certEvidenceHash:'b'.repeat(64),certCheckedAt:now}});
  await h.db.legalDocument.update({where:{id:offer.policyDraft.quarterPolicyDocumentId},data:{content:JSON.stringify({schema:'LUXURY_MAINCAR_MONTHLY_V1',earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',body:'每月{{baseAllowanceKm}}公里，不结转；超额{{excessPriceYuan}}元/公里。'})}});
  let template;
  if(options.dailyRent){
   const ids=[offer.policyDraft.quarterPolicyDocumentId,offer.policyDraft.scenePolicyDocumentId];
   const types=Object.values(mainCarR4Documents).map(d=>d.type);
   await h.db.legalDocument.updateMany({where:{type:{in:types},id:{notIn:ids},status:'PUBLISHED'},data:{status:'RETIRED'}});
   for(const {code,type,content,title} of Object.values(mainCarR4Documents)){
    const data={type,content,title,status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now};
    const id=code==='M03'?ids[0]:code==='M04'?ids[1]:undefined;
    if(id)await h.db.legalDocument.update({where:{id},data});
    else{
     const version=1+((await h.db.legalDocument.aggregate({where:{type},_max:{version:true}}))._max.version??0);
     await h.db.legalDocument.create({data:{...data,version}});
    }
   }
   template=await h.db.legalDocument.findFirstOrThrow({where:{type:mainCarTemplateType,status:'PUBLISHED'}});
  }else{
   template=await h.db.legalDocument.create({data:{type:mainCarTemplateType,version:((await h.db.legalDocument.aggregate({where:{type:mainCarTemplateType},_max:{version:true}}))._max.version||0)+1,title:'合成主驾协议',content:JSON.stringify({schema:mainCarTemplateType,requiredSigners:['CUSTOMER','OWNER','PLATFORM'],body:'仅供合成验证，金额及服务约定见本单附件。'}),status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now}});
  }
  const sceneModel=currentCommercialRules?await h.db.modelDefinition.create({data:{brand:'本地测试',name:'GT Touring',modelYear:2024,powertrainType:'FUEL'}}):null;
  const draft=await h.post('/admin/luxury/maincar-offers',{...command(),...offer,policyDraft:{...offer.policyDraft,...(sceneModel?{sceneModelDefinitionIds:[sceneModel.id]}:{})}});
  // Explicit historical fixture: current create API always writes the new revision. Seed an unsigned legacy draft for retained V0.3 regressions.
  if(!currentCommercialRules)await h.db.mainCarOfferVersion.update({where:{id:draft.id},data:{policyDraft:offer.policyDraft}});
  const live=await h.post('/admin/luxury/maincar-offers/'+draft.id+'/publish',command(),h.reviewer);
  const request=await h.post('/customer/luxury/maincar-requests',{...command(),offerVersionId:live.id,requestedStartDate:start,...(selected?{
   subscriptionMonths:selected,billingPolicy:monthlyBillingPolicy,offerSnapshotHash:(await h.get('/public/luxury/maincar-offers/'+live.id,customer)).snapshotHash
  }:{requestedMonths:2}),consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]},customer);
  await h.post('/admin/luxury/maincar-requests/'+request.id+'/review',{...command(),decision:'IN_REVIEW',note:'合成核验'});
  const assigned=await h.post('/admin/luxury/maincar-requests/'+request.id+'/confirm-first-vehicle',{...command(1),vehicleId:vehicle.id,vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id});
  const app=await h.db.application.findUniqueOrThrow({where:{id:assigned.applicationId}}),path='/admin/applications/'+app.id;
  const qs=await h.get('/admin/customers/'+customer.id+'/qualifications');
  const q=await h.post('/admin/customers/'+customer.id+'/qualifications',{...command(),profileHash:qs.profileHash,verificationSource:'MANUAL',identityFileIds:[customer.id+'-identityFront',customer.id+'-identityBack'],drivingLicenseFileIds:[customer.id+'-drivingLicense'],identityLongTerm:true,drivingLicenseLongTerm:true});
  await h.post('/admin/customers/'+customer.id+'/qualifications/reviews',{...command(q.revision),qualificationId:q.id,decision:'APPROVED'},h.reviewer);
  const consent=await h.post('/customer/applications/'+app.id+'/credit-consent',{documentId:h.docs['luxury-credit-verification'].id,version:h.docs['luxury-credit-verification'].version,decision:'ACCEPT',idempotencyKey:randomUUID()},customer);
  const credit=await h.post(path+'/credit-verifications',{consentId:consent.consent.id,creditRevision:consent.creditRevision,band:'B700_749',customerPresented:true,idempotencyKey:randomUUID()});
  const defaults=await h.get(path+'/final-plan-defaults'),{depositKind,...values}=defaults.values;
  const customerAddress=options.useDefaultContactAddress?buildDefaultCommercialTerms({...app,profile:{...(app.profile as any),contactAddress:'合成测试联系地址'}},productSnapshot).commercialTerms.customerAddress:'合成地址';
  const mainCarR4={platformContact:'合成平台联系方式',collectionChannel:'合成代收渠道',refundPayer:'合成退款方',insuranceDetails:'合成主驾保险',insuranceReference:'保险凭证-M',explanationReference:'合成说明记录-M'};
  const finalInput={...values,...command(app.revision),creditVerificationId:credit.verification.id,startDate:start,commercialTerms:{...values.commercialTerms,...(options.dailyRent?{mainCarR4}:{}),customerAddress,handoverArrangement:'计划'+start+'于合成测试交付中心交付'}};
  await h.reject(path+'/final-plan',{...finalInput,...command(app.revision),monthlyFeeAmount:1},h.maker,'MAINCAR_PRICE_CHANGED');
  if(options.dailyRent)await h.reject(path+'/final-plan',{...finalInput,...command(app.revision),commercialTerms:{...finalInput.commercialTerms,mainCarR4:undefined}},h.maker,'MAINCAR_R4_FACTS');
  const draftPlan=await h.post(path+'/final-plan',finalInput);
  await h.post(path+'/risk-reviews',{...command(draftPlan.revision),planRevision:draftPlan.finalPlan.revision,commercialHash:draftPlan.finalPlan.commercialHash,qualificationId:q.id,creditVerificationId:credit.verification.id,decision:'APPROVED',identityChecked:true,drivingQualificationChecked:true,reasonCodes:[],supplementaryInstructions:''},h.reviewer);
  const final=await h.db.finalPlan.findUniqueOrThrow({where:{id:draftPlan.finalPlan.id}}),lessor:any=final.lessorSnapshot;
  const confirm={revision:draftPlan.revision,commercialHash:final.commercialHash,ownerSharing:{accepted:true,lessorHash:lessorIdentityHash(lessor),noticeHash:lessor.sharingNotice.contentHash}};
  await h.db.legalDocument.update({where:{id:template.id},data:{status:'DRAFT'}});
  await h.reject('/customer/applications/'+app.id+'/confirm',confirm,customer,'MAINCAR_TEMPLATE_REQUIRED');
  assert.equal(await h.db.order.count({where:{applicationId:app.id}}),0);
  await h.db.legalDocument.update({where:{id:template.id},data:{status:'PUBLISHED'}});
  const projection=async(code?:string)=>{
   const direct=await h.get('/customer/applications/'+app.id,customer),record=await h.get('/customer/records/applications/'+app.id,customer);
   const list=await h.get('/customer/records/applications',customer),dashboard=await h.get('/customer/dashboard',customer);
   for(const view of [direct,record,list.items.find((r:any)=>r.id===app.id),dashboard.application]){
    assert.equal(view.orderReadiness?.ready,!code);assert.equal(view.actions.some((a:any)=>a.id==='confirm'),!code);
    if(code)assert.ok(view.orderReadiness.blockers.some((b:any)=>b.code===code));
   }
  };
  set('LUXURY_MAINCAR_TRANSACTIONS_ENABLED','false');await projection('MAINCAR_TRANSACTIONS_DISABLED');
  await h.reject('/customer/applications/'+app.id+'/confirm',confirm,customer,'MAINCAR_TRANSACTIONS_DISABLED');set('LUXURY_MAINCAR_TRANSACTIONS_ENABLED','true');
  const hold=await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:app.id}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{holdId:null}});await projection('MAINCAR_HOLD_MISMATCH');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{holdId:hold.id}});
  const work=await h.db.assetWorkOrder.create({data:{vehicleId:vehicle.id,workOrderNo:'SYN-'+randomUUID(),kind:'MAINTENANCE',occurredAt:new Date(),title:'合成限制',description:'临时分配限制',costConfirmationRequired:false,noCostReason:'合成',createdBy:h.maker.id,updatedBy:h.maker.id}});
  const proofFile=await h.proof(h.maker),proofSnapshot=[{fileId:proofFile.id,sha256:proofFile.sha256}];
  const restriction=await h.db.vehicleOperationalRestriction.create({data:{vehicleId:vehicle.id,workOrderId:work.id,scopes:['ALLOCATION'],reason:'维修中',evidenceFileIds:[proofFile.id],evidenceSnapshot:proofSnapshot,createdBy:h.maker.id}});
  await projection('VEHICLE_ALLOCATION_RESTRICTED');await h.db.vehicleOperationalRestriction.update({where:{id:restriction.id},data:{status:'RELEASED',releasedAt:new Date(),releasedBy:h.reviewer.id,releaseReason:'检修完成',releaseEvidenceFileIds:[proofFile.id],releaseEvidenceSnapshot:proofSnapshot,revision:{increment:1}}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{mileageKm:vehicle.mileageKm+1}});await projection('RISK_REVIEW_REQUIRED');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{mileageKm:vehicle.mileageKm}});await projection();
  const sharingType='owner-data-sharing';
  const replacementNotice=await h.db.legalDocument.create({data:{type:sharingType,version:((await h.db.legalDocument.aggregate({where:{type:sharingType},_max:{version:true}}))._max.version||0)+1,title:'合成新版共享告知',content:'本订单必要资料提供给 {{lessorName}}，按合成新版办理',status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now}});
  await projection('OWNER_LESSOR_CHANGED');await h.reject('/customer/applications/'+app.id+'/confirm',confirm,customer,'OWNER_LESSOR_CHANGED');
  await h.db.legalDocument.update({where:{id:replacementNotice.id},data:{status:'RETIRED'}});await projection();
  const order=await h.post('/customer/applications/'+app.id+'/confirm',confirm,customer);
  const orderRecord=await h.get('/customer/records/orders/'+order.id,customer);assert.equal(orderRecord.businessKind,'LUXURY_MAINCAR');assert.equal(orderRecord.id,order.id);
  assert.ok(orderRecord.orderDetail.sections.flatMap((s:any)=>s.rows).some((row:any)=>row.label==='每月里程'&&row.value.includes('2200')));
  const bills=await h.db.bill.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'}});assert.deepEqual(bills.map(b=>b.amount).sort((a,b)=>a-b),selected?[fees[selected],2*fees[selected]]:[4499900,4499900,8999800]);
  for(const id of [template.id,offer.policyDraft.quarterPolicyDocumentId,offer.policyDraft.scenePolicyDocumentId]){
   const old=await h.db.legalDocument.findUniqueOrThrow({where:{id}}),publishedAt=new Date();
   await h.db.legalDocument.update({where:{id},data:{status:'RETIRED',publishedAt:old.publishedAt??publishedAt}});
   await h.db.legalDocument.create({data:{type:old.type,title:old.title,version:old.version+1,content:old.content,status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:publishedAt,publishedAt}});
  }
  if(options.beforeActivation)await options.beforeActivation(h,order,customer);
  const writer=new ContractPdfArtifactWriterService(h.db);
  const prepared=await h.db.serial(tx=>prepareElectronicDocument(tx,{kind:'SUBSCRIPTION',resourceId:order.id,...command()},h.reviewer.id,writer,{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
  const task=await h.db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
  await assert.rejects(h.db.serial(tx=>activateElectronicSubscription(tx,{...task,id:'wrong'})));
  assert.equal((await readElectronicSubscriptionReady(h.db,order.id)).ready,false);
  await finishVirtualTask(h,task,[{kind:'CUSTOMER',id:customer.id},{kind:'OWNER',id:ownerActor.id,ownerId:owner},{kind:'OWNER',id:platformActor.id,ownerId:platform.id}]);
  assert.equal((await readElectronicSubscriptionReady(h.db,order.id)).ready,true);
  assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).status,'AWAITING_PAYMENT');
  if(beforeDelivery){await beforeDelivery(h,await h.db.order.findUniqueOrThrow({where:{id:order.id}}),customer,vehicle);assert.equal(h.externalCalls,0);return;}
  clock.setTime(Date.parse(start+'T10:00:00+08:00'));
  const cert={checkedAt:new Date(),certCheckedAt:new Date(),certValidUntil:new Date(Date.now()+370*86400000)};
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:cert});
  await h.db.ownerESignAccount.updateMany({where:{ownerId:{in:[owner,platform.id]}},data:cert});
  await h.db.customerSession.updateMany({where:{customerId:{in:[customer.id,ownerActor.id,platformActor.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const billing=new BillingService(h.db,h.payment),payer=await h.db.customer.findUniqueOrThrow({where:{id:customer.id}});
  for(const b of bills){
   assert.equal((await publishBillAutomatically(h.db,b.id,new Date())).published,true);
   const payment=await billing.pay(payer,b.id,randomUUID());h.payment.capture(payment.paymentId);
   await billing.settle(payment.paymentId,{...await h.payment.query(payment.paymentId),succeededAt:new Date().toISOString()});
  }
  const photo=await h.proof(h.maker,'handover',true);
  const policy=await h.db.insurancePolicy.create({data:{insurer:'合成保险',policyNumber:randomUUID(),createdBy:h.maker.id}});
  const proof=await writer.persistPdf(Buffer.from('%PDF-1.7\nSynthetic local insurance original '+randomUUID()+'\n%%EOF'),{customerId:null,name:'合成保险原件.pdf',purpose:'insurance'});
  await h.db.storedFile.update({where:{id:proof.id},data:{adminId:h.maker.id}});
  await h.db.insurancePolicyFile.create({data:{policyId:policy.id,fileId:proof.id,uploadedBy:h.maker.id,vehicleIds:[vehicle.id]}});
  await h.db.insurancePolicyVersion.create({data:{policyId:policy.id,version:1,status:'APPROVED',effectiveAt:new Date(Date.now()-86400000),startAt:new Date(Date.now()-86400000),endAt:new Date(Date.now()+366*86400000),policyholder:'合成',insuredParty:'合成',vehicleIds:[vehicle.id],coverageItems:['COMPULSORY_TRAFFIC','COMMERCIAL'].map(code=>({code,label:code,amount:100000000,deductible:'无',terms:'合成保险'})),terms:'合成保险',fileIds:[proof.id],requirementVersionIds:[],reviewChecks:[{vehicleId:vehicle.id,fileId:proof.id,confirmed:true,note:'合成凭据'}],createdBy:h.maker.id,reviewedBy:h.reviewer.id,reviewedAt:new Date()}});
  const current=()=>h.db.order.findUniqueOrThrow({where:{id:order.id}}),staff=await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}}),ctx={admin:staff};
  await new OrderProcessController(h.db).recheck(order.id,command((await current()).revision),ctx);
  const handoverType='ONLINE_HANDOVER_TERMS';
  await h.db.legalDocument.create({data:{type:handoverType,version:((await h.db.legalDocument.aggregate({where:{type:handoverType},_max:{version:true}}))._max.version||0)+1,title:'合成交接',content:'合成交接约定',status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
  const controller=new WorkflowsController(h.db,{} as any,{} as any);
  const handover:any=await controller.handover({orderId:order.id,type:'DELIVERY',actualAt:new Date().toISOString(),readingKm:501,fileIds:[photo.id],checklist:[{label:'conditionChecklist',value:'合成正常'}],...command((await current()).revision)},ctx);
  const published:any=await controller.publishHandover(handover.id,ctx,command(handover.revision));
  await new FilesController(h.db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
  await controller.confirmHandover(published.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:published.onlineRecordSnapshot.documentId,termsVersion:published.onlineRecordSnapshot.termsVersion,termsHash:published.onlineRecordSnapshot.termsHash,termsAccepted:true},{customer:{id:customer.id}});
  const complete=command(published.revision);await controller.complete(published.id,ctx,complete);await controller.complete(published.id,ctx,complete);
  assert.equal((await current()).status,'ACTIVE');assert.ok((await current()).serviceAnchor);
  assert.equal(await h.db.orderServiceStage.count({where:{orderId:order.id,kind:'INITIAL'}}),0);
  assert.equal(await h.db.vehicleAssignment.count({where:{orderId:order.id,deliveryHandoverId:published.id}}),1);
  assert.equal(await h.db.usagePeriod.count({where:{orderId:order.id}}),selected??2);
  assert.equal(await h.db.auditLog.count({where:{resourceId:order.id,action:'LUXURY_SUBSCRIPTION_STARTED'}}),1);
  const swap=await h.get('/customer/orders/'+order.id+'/swap-account',customer);assert.equal(swap.canRequest,false);assert.equal(swap.canPurchase,false);
  await h.reject('/customer/orders/'+order.id+'/vehicle-changes',{idempotencyKey:randomUUID(),reason:'主驾禁止普通换车'},customer,'MAINCAR_SCENE_REQUIRED');
  assert.equal(await h.db.swapCredit.count({where:{orderId:order.id}}),0);
  assert.equal(await h.db.orderChange.count({where:{orderId:order.id,kind:'VEHICLE_CHANGE'}}),0);
  if(typeof afterDelivery==='function')await afterDelivery(h,await current(),customer,vehicle);
  assert.equal(h.externalCalls,0);
 }finally{await h.close();for(const [k,v] of saved){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}
