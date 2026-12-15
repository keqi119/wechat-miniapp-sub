import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {luxuryAppId} from '../src/business-scope/policy';
import {canonicalHash} from '../src/customers/types';
import {legalContentHash} from '../src/operations/legal-template';
import {shanghaiDay} from '../src/usage/rules';
import {designatedPricingRule} from '../src/luxury-blindbox/designated-price';
import {blindBoxDocumentTypes,parseBlindBoxPackageSnapshot} from '../src/luxury-blindbox/package-policy';
import {mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {drawFlexDocumentTypes} from '../src/luxury-blindbox/package-documents';
import {blindBoxR5Texts} from '../src/luxury-blindbox/draw-release';
import {flexRule,flexTerms} from '../src/luxury-blindbox/flex-policy';
import {luxuryDrawApplicationType} from '../src/luxury-maincar/application-notices';
import {runR4Delivery,prepareRotationCars} from './luxury-blindbox-delivery-fixture';

for(const [r4,exchange,adjustRent,flex,boundary] of [[true,null,false,3],[true,null,false,12],[true,'FINAL',false,3],[true,'RETAIN',false,3],[true,'OVERDUE',false,12],[true,'LATE',false,3],[true,'DELIVER',false,3],[true,'LATE',false,3,'IN_USE'],[true,'DELIVER',false,3,'BACK'],[true,'LATE',false,3,'OUT'],[true,'DELIVER',false,3,'STOP'],[true,'DELIVER',false,3,'STOP_READY'],[true,'DELIVER',false,3,'EXCUSE'],[true,null,false,3,'EXPIRY'],[true,null,false,6,'EXPIRY'],[true,null,false,12,'EXPIRY'],[false,null],[true,null],[true,'PAY'],[true,'EXPIRED'],[true,'DELIVER'],[true,'LATE'],[true,'RETAIN'],[true,'PAUSE'],[true,'DELIVER',true]] as const)test(boundary==='EXPIRY'?'R5 '+flex+' expiry alerts do not charge, customer-confirmed settlement posts once':flex?'R5 '+flex+' month tier funds only month one and starts on actual delivery'+(exchange==='LATE'||exchange==='DELIVER'?' then verifies a paid designation and a real return '+exchange+(boundary?' at renewal '+boundary:''):exchange==='OVERDUE'?' then settles verified late return in month 14':exchange==='RETAIN'?' and permits renewal only during archived B04 retention':exchange==='FINAL'?' then resumes only the last 20 days':flex===3?' then uses all 90 days across a 15-day pause':' then resumes with a new funded month'):adjustRent?'R4 approved designation reduction after partial C04 payment is recovered by original return and offset':exchange==='PAUSE'?'R4 B08 pause needs actual receipt, customer confirmation and operator decision':exchange==='RETAIN'?'R4 same and cross-lessor retention follows the signed physical handover and actual minutes':exchange?'R4 designated exchange '+exchange:r4?'R4 accepted order proceeds through B01, B02 and real delivery and return':'first blind-box quote requires current real risk evidence and confirmation binds one order, draft contract and exact bills',
 {skip:(flex?missingDocuments('drawFlex'):r4&&missingDocuments('blindbox'))||process.env.NODE_ENV!=='test'},async ctx=>{
  const h=new JourneyHarness();
  const flags=['WECHAT_MINIPROGRAM_APP_ID','WECHAT_ADDITIONAL_MINIPROGRAMS_JSON','LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED',
   'LUXURY_BLIND_BOX_RESERVATIONS_ENABLED','LUXURY_BLIND_BOX_CHECKOUT_ENABLED','NEW_ORDER_CONTRACT_MODE','CUSTOMER_IDENTITY_POLICY','FADADA_PLATFORM_CUSTOMER_ID','FADADA_PLATFORM_SIGNATURE_ID'] as const;
  const previous=flags.map(flag=>process.env[flag]);
  let packageId:string|undefined;
  const documentIds:string[]=[];
  try{
   await h.start();
   process.env.WECHAT_MINIPROGRAM_APP_ID='wx_synthetic_standard';
   process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:luxuryAppId,secret:'synthetic-no-provider'}]);
   process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED='true';
   process.env.LUXURY_BLIND_BOX_RESERVATIONS_ENABLED='true';
   if(flex)process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED='true';
   process.env.NEW_ORDER_CONTRACT_MODE='ELECTRONIC';
   process.env.CUSTOMER_IDENTITY_POLICY='SIGNING_REQUIRED';
   const customer=await mainCarCustomer(h,'blind-box-first-order');
   if(r4)await h.db.customer.update({where:{id:customer.id},data:{mobile:'138'+Math.floor(10000000+Math.random()*89999999)}});
   const other=await mainCarCustomer(h,'blind-box-other-customer');
   await h.db.wechatIdentity.create({data:{customerId:customer.id,appId:luxuryAppId,openId:'test-'+randomUUID()}});
   const platform=await h.db.vehicleOwner.create({data:{
    name:'上海宁达信息科技有限公司',address:'合成地址',subjectType:'ENTERPRISE',createdBy:h.maker.id,creditCode:'SYN'+randomUUID().replaceAll('-','').slice(0,15).toUpperCase(),
   }});
   const signedC03=exchange==='RETAIN'||exchange==='DELIVER';
   const {vehicle,ownerId}=await mainCarSources(h,undefined,signedC03);
   const paired=r4?await prepareRotationCars(h,vehicle,signedC03):null;
   if(signedC03&&paired){
    const {seedVirtualEnterpriseProof}=await import('./v31-virtual-fixture');
    const {signJourneyRevenue}=await import('./partner-rent-journey-fixture');
    const agent=await h.customer('平台经办');
    const enterprise=await seedVirtualEnterpriseProof(h,platform.id,agent.id);
    process.env.FADADA_PLATFORM_CUSTOMER_ID=enterprise.account.providerCustomerId!;
    process.env.FADADA_PLATFORM_SIGNATURE_ID=enterprise.seal.providerSignatureId;
    for(const [v,id] of [[vehicle,ownerId],[paired.second,paired.owner.id]] as const){
     const signer=await h.customer('供车经办'+v.id.slice(-3));
     await seedVirtualEnterpriseProof(h,id,signer.id);
     const car=await h.db.vehicle.findUniqueOrThrow({where:{id:v.id}});
     await signJourneyRevenue(h,v.id,id,signer.id,platform.id,agent.id,car.plateNumber!);
    }
   }else{
    const platformAccount=await h.db.ownerESignAccount.create({data:{ownerId:platform.id,providerCustomerId:'synthetic-'+randomUUID()}});
    process.env.FADADA_PLATFORM_CUSTOMER_ID=platformAccount.providerCustomerId!;
   }
   const now=new Date(),startsAt=new Date(+now+172_800_000),expiresAt=new Date(+now+86_400_000);
   let notice=h.docs['luxury-application'];
   if(flex){
    const type=luxuryDrawApplicationType;
    const last=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
    const {title,content}=blindBoxR5Texts.notice;
    const doc=await h.db.legalDocument.create({data:{type,title,content,version:(last._max.version??0)+1,
     status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now}});
    notice={...notice,id:doc.id,version:doc.version};
    documentIds.push(doc.id);
   }
   const texts=flex?blindBoxR5Texts:blindBoxR4Texts;
   const documents=Object.fromEntries(await Promise.all(Object.entries(flex?drawFlexDocumentTypes:blindBoxDocumentTypes).map(async([role,type])=>{
    const max=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
    const document=await h.db.legalDocument.create({data:{
     type,version:(max._max.version??0)+1,title:r4?texts[role as keyof typeof blindBoxR4Texts].title:'合成盲盒订阅文书',
     content:r4?texts[role as keyof typeof blindBoxR4Texts].content:'仅供本地测试的盲盒文书。',
     status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now,
    }});
    documentIds.push(document.id);
    return [role,{id:document.id,type,version:document.version,contentHash:legalContentHash(document)}];
   })));
   const latest=await h.db.luxuryBlindBoxPackageVersion.aggregate({where:{packageKey:'BUSINESS'},_max:{version:true}});
   const modelId=vehicle.modelDefinitionId!;
   const source={
    packageKey:'BUSINESS',version:(latest._max.version??0)+1,name:'合成顶奢商务',monthlyFen:4381200,
    depositFen:8762400,minimumRentFen:13143600,validityMonths:12,minimumMonths:3,minimumSegmentMonths:1,
    kilometersPerMonth:1500,excessMileageFen:1500,...(flex?{tiers:[3,6,12].map(flexTerms)}:{}),ruleVersionId:flex?flexRule:r4?'BLIND_BOX_R4':'BLIND_BOX_V1_9',designatedPricingRule,
    scope:[{key:'GT',label:'合成 GT',years:[{modelId,year:2024}]}],
    poolMappings:[{reference:1,modelId,sourceYear:2024,year:2024,groupKey:'GT',brand:'合成',label:'GT',scarce:false}],
    designatedScope:r4?[{modelId,year:2024,label:'合成 GT'}]:[],documents,
   };
   const pack=parseBlindBoxPackageSnapshot({...source,snapshotHash:canonicalHash(source)});
   const published=await h.db.luxuryBlindBoxPackageVersion.create({data:{
    packageKey:pack.packageKey,version:pack.version,status:'PUBLISHED',configuration:{},snapshot:pack,snapshotHash:pack.snapshotHash,
    publishedBy:h.reviewer.id,publishedAt:now,createdBy:h.maker.id,
   }});
   packageId=published.id;

   const customerPath='/customer/luxury/blind-box/requests',adminPath='/admin/luxury/blind-box/requests';
   const segmentMonths=flex??(r4?3:2);
   const prepaid=flex?1:segmentMonths;
   const submission={
    poolVersionId:published.id,packageHash:pack.snapshotHash,requestedStartDate:shanghaiDay(startsAt),...(flex?{ruleVersionId:flexRule,subscriptionMonths:flex}:{segmentMonths}),
    consents:[{documentId:notice.id,version:notice.version}],idempotencyKey:randomUUID(),
   };
   const ev=h.docs.application;
   await h.reject(customerPath,{...submission,idempotencyKey:randomUUID(),consents:[{documentId:ev.id,version:ev.version}]},customer,'CONSENT_VERSION');
   const created=await h.post(customerPath,submission,customer);
   assert.equal(created.status,'SUBMITTED');
   assert.deepEqual(await h.post(customerPath,submission,customer),created);
   await h.reject(customerPath,{...submission,...(flex?{subscriptionMonths:flex===6?3:6}:{segmentMonths:1})},customer,'IDEMPOTENCY_CONFLICT');
   await h.reject(customerPath+'/'+created.id,undefined,other,'NOT_FOUND');
   await h.reject(adminPath,undefined,h.finance,'FORBIDDEN');
   assert.equal(await h.db.application.count({where:{customerId:customer.id}}),0);
   const item=adminPath+'/'+created.id,customerItem=customerPath+'/'+created.id;
   const reviewed=await h.post(item+'/review',{...command(created.revision),decision:'IN_REVIEW',note:''});
   await h.reject(item+'/quote',command(reviewed.revision),h.maker,'BLIND_BOX_RESERVATION_REQUIRED');
   const reservation=await h.post('/admin/luxury/blind-box/reservations',{
    idempotencyKey:randomUUID(),customerId:customer.id,poolVersionId:published.id,packageHash:pack.snapshotHash,vehicleId:vehicle.id,
    startsAt:startsAt.toISOString(),expiresAt:expiresAt.toISOString(),segmentMonths,
   });
   const attached=await h.post(item+'/reservation',{
    ...command(reviewed.revision),reservationId:reservation.id,reservationRevision:reservation.revision,
   });
   assert.ok(attached.applicationId);
   const appId=attached.applicationId;
   await h.reject('/customer/applications/'+appId,undefined,customer,'NOT_FOUND');
   await h.reject('/customer/applications/'+appId+'/credit-review',undefined,other,'NOT_FOUND');
   const application=await h.db.application.findUniqueOrThrow({where:{id:appId}});
   assert.equal(application.subscriptionPlanId,null);
   assert.equal(application.businessKind,'LUXURY_BLIND_BOX');
   await assert.rejects(h.db.$executeRaw`UPDATE "Application" SET "businessKind"=NULL WHERE id=${appId}`,
    /Application_business_kind_check/);
   await h.reject(item+'/candidate',command(attached.revision),h.maker,flex?'DRAW_TIER_MISMATCH':r4?'BLIND_BOX_R4_ORDER_TERMS':'CREDIT_REVIEW_REQUIRED');
   const docs=await h.get('/admin/customers/'+customer.id+'/qualifications');
   const qualified=await h.post('/admin/customers/'+customer.id+'/qualifications',{
    ...command(),profileHash:docs.profileHash,verificationSource:'MANUAL',identityFileIds:[customer.id+'-identityFront',customer.id+'-identityBack'],
    drivingLicenseFileIds:[customer.id+'-drivingLicense'],identityLongTerm:true,drivingLicenseLongTerm:true,
   });
   await h.post('/admin/customers/'+customer.id+'/qualifications/reviews',{
    ...command(qualified.revision),qualificationId:qualified.id,decision:'APPROVED',
   },h.reviewer);
   const generic=h.docs['credit-verification'];
   await h.reject('/customer/applications/'+appId+'/credit-consent',{documentId:generic.id,version:generic.version,decision:'ACCEPT',idempotencyKey:randomUUID()},customer,'CONSENT_VERSION');
   const consent=await h.post('/customer/applications/'+appId+'/credit-consent',{
    documentId:h.docs['luxury-credit-verification'].id,version:h.docs['luxury-credit-verification'].version,decision:'ACCEPT',idempotencyKey:randomUUID(),
   },customer);
   const credit=await h.post('/admin/applications/'+appId+'/credit-verifications',{
    consentId:consent.consent.id,creditRevision:consent.creditRevision,band:'B700_749',customerPresented:true,idempotencyKey:randomUUID(),
   });
   const orderTerms={customerAddress:'合成地址',handoverLocation:'合成交付中心',platformContact:'合成平台服务中心',payee:'合成出租方',collectionAgent:'无',refundPayer:'合成出租方',refundAgent:'无',channel:exchange?'微信支付':'合成渠道',authorityReference:'合成授权第1版',totalMonths:flex??3};
   const prepared=await h.post(item+'/candidate',{...command(attached.revision),...(r4?{orderTerms}:{})});
   assert.equal(prepared.candidate.reviewStatus,'DRAFT');
   await h.reject(item+'/quote',command(prepared.revision),h.maker,'RISK_REVIEW_REQUIRED');
   await h.post('/admin/applications/'+appId+'/risk-reviews',{
    ...command(prepared.applicationRevision),planRevision:prepared.candidate.revision,commercialHash:prepared.candidate.commercialHash,
    qualificationId:qualified.id,creditVerificationId:credit.verification.id,decision:'APPROVED',identityChecked:true,
    drivingQualificationChecked:true,reasonCodes:[],supplementaryInstructions:'',
   },h.reviewer);

   const quoted=await h.post(item+'/quote',command(prepared.revision));
   const customerQuote=await h.get(customerItem,customer);
   assert.equal(customerQuote.status,'QUOTED');
   assert.equal(customerQuote.quote.monthlyFen,4381200);
   assert.equal(customerQuote.quote.totalFen,8762400+prepaid*4381200);
   assert.equal(customerQuote.quoteHash,canonicalHash(customerQuote.quote));
   assert.equal(customerQuote.actions.confirm,true);
   for(const secret of [vehicle.id,vehicle.vin,reservation.holdId])assert.ok(!JSON.stringify(customerQuote).includes(secret));
   const confirmation={
    ...command(quoted.revision),quoteHash:quoted.quoteHash,ownerSharing:{accepted:true,noticeHash:quoted.quote.sharingNotice.contentHash},
   };
   await h.reject(customerItem+'/confirm',{...confirmation,revision:quoted.revision-1},customer,'REVISION_CONFLICT');
   await h.reject(customerItem+'/confirm',{...confirmation,ownerSharing:{accepted:true,noticeHash:'0'.repeat(64)}},customer,'OWNER_SHARING_CONSENT');
   assert.equal(await h.db.order.count({where:{applicationId:appId}}),0);
   const [first,replay]=await Promise.all([h.post(customerItem+'/confirm',confirmation,customer),h.post(customerItem+'/confirm',confirmation,customer)]);
   assert.deepEqual(first,replay);
   assert.equal(first.status,'CONFIRMED');
   assert.equal(first.actions.electronicWorkspace,true);
   const order=await h.db.order.findUniqueOrThrow({where:{id:first.orderId},include:{contracts:true,bills:{orderBy:{sequence:'asc'}}}});
   assert.equal(order.status,'AWAITING_SIGNATURE');
   assert.equal(order.currentAssignmentId,null);
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).reservedOrderId,null);
   assert.equal((await h.db.luxuryBlindBoxReservation.findUniqueOrThrow({where:{id:reservation.id}})).orderId,order.id);
   assert.deepEqual(order.contracts.map(contract=>[contract.kind,contract.status,contract.documentHash]),[['SUBSCRIPTION','DRAFT',confirmation.quoteHash]]);
   assert.deepEqual(order.bills.map(bill=>[bill.type,bill.sequence,bill.amount,bill.status]),[
    ['DEPOSIT',0,8762400,'DRAFT'],...Array.from({length:prepaid},(_,i)=>['SUBSCRIPTION',i+1,4381200,'DRAFT']),
   ]);
   assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
   if(r4)await runR4Delivery(h,ctx,order,customer,other,startsAt,exchange,adjustRent,paired?[vehicle.id,paired.second.id]:[],boundary);
  }finally{
   try{
    if(packageId&&!r4)await h.db.serial(async tx=>{
     const requests=await tx.luxuryBlindBoxRequest.findMany({where:{poolVersionId:packageId}});
     const reservations=await tx.luxuryBlindBoxReservation.findMany({where:{poolVersionId:packageId}});
     await tx.luxuryBlindBoxRequest.deleteMany({where:{poolVersionId:packageId}});
     for(const reservation of reservations){
      await tx.vehicle.updateMany({where:{id:reservation.vehicleId,holdId:reservation.holdId},data:{holdId:null}});
      await tx.vehicleHold.deleteMany({where:{id:reservation.holdId,blindBoxReservationId:reservation.id}});
      await tx.luxuryBlindBoxReservation.delete({where:{id:reservation.id}});
     }
     for(const {applicationId} of requests){
      if(!applicationId)continue;
      const order=await tx.order.findUnique({where:{applicationId}});
      if(order){
       await tx.bill.deleteMany({where:{orderId:order.id}});
       await tx.contract.deleteMany({where:{orderId:order.id}});
       await tx.order.delete({where:{id:order.id}});
      }
      await tx.applicationRiskReview.deleteMany({where:{applicationId}});
      await tx.finalPlan.deleteMany({where:{applicationId}});
      await tx.creditVerification.deleteMany({where:{applicationId}});
      await tx.creditConsent.deleteMany({where:{applicationId}});
      await tx.application.delete({where:{id:applicationId}});
     }
     await tx.luxuryBlindBoxPackageVersion.delete({where:{id:packageId}});
    });
    if(r4&&packageId)await h.db.luxuryBlindBoxPackageVersion.update({where:{id:packageId},data:{status:'RETIRED',retiredAt:new Date()}});
    if(flex&&documentIds.length)await h.db.legalDocument.updateMany({where:{id:{in:documentIds}},data:{status:'RETIRED'}});
    if(documentIds.length&&!r4)await h.db.legalDocument.deleteMany({where:{id:{in:documentIds}}});
   }finally{
    await h.close();
    flags.forEach((flag,index)=>{const value=previous[index];if(value===undefined)delete process.env[flag];else process.env[flag]=value;});
   }
  }
 });
