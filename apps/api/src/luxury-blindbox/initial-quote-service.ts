import {Prisma,type LuxuryBlindBoxRequest} from '@prisma/client';
import {blindBoxSupplyWindows} from './supply-cycles';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {currentDocuments} from '../auth/consents';
import {requireRequestConsents} from '../luxury-maincar/application-notices';
import {CREDIT_RULE,requireCredit} from '../applications/credit-review';
import {requireCurrentRisk} from '../applications/risk-review';
import {dateOnly} from '../billing/rules';
import {audit,hash,notify} from '../common/data';
import {ensure} from '../common/errors';
import {customerIdentityPolicy} from '../customers/identity-policy';
import {applicationProfile,captureCustomerProfileSnapshot,confirmCustomerProfileSnapshot} from '../customers/profile';
import {canonicalHash} from '../customers/types';
import {electronicPlatformParty} from '../electronic-documents/initial-terms';
import {archiveCommand} from '../offline-documents/command';
import {newOrderContractMode} from '../offline-documents/mode';
import {lessorIdentityHash} from '../owner-signing/lessor';
import {periodFacts} from '../partners/luxury-authority';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {shanghaiDay} from '../usage/rules';
import {approvedBlindBoxDocument,parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxKind,blindBoxReservationOrderSource,bindBlindBoxReservationOrder,type BlindBoxReservation,type BlindBoxReservationOwner} from './reservations';
import {blindBoxReservationStore} from './reservations-store';
import {assertBlindBoxCandidatePricing,blindBoxInitialBills,buildBlindBoxInitialQuote} from './initial-policy';
import {candidateInitialBlindBoxInput,confirmInitialBlindBoxInput,quoteInitialBlindBoxInput,requireBlindBoxInitialEnabled} from './initial-input';
import {checkInitialRevision,initialRequest,initialRequestView,initialResource,updateInitialRequest,type InitialTx} from './initial-service';
import type {BlindBoxR4Terms} from './r4-order-terms';

async function initialTradingSources(tx:InitialTx,row:LuxuryBlindBoxRequest,now:Date,orderTerms?:BlindBoxR4Terms){
 ensure(newOrderContractMode()==='ELECTRONIC'&&customerIdentityPolicy()!=='MANUAL_REVIEW',
  409,'BLIND_BOX_SIGNING_NOT_READY','盲盒首单需要启用真实电子签约和实名核验');
 ensure(row.reservationId&&row.applicationId,409,'BLIND_BOX_RESERVATION_REQUIRED','请先核定可交付档期');
 await tx.$queryRaw`SELECT id FROM "Application" WHERE id=${row.applicationId} FOR UPDATE`;
 const store=blindBoxReservationStore(tx);
 const app=await tx.application.findFirst({
  where:{id:row.applicationId,customerId:row.customerId,originAppId:row.appId,businessKind:blindBoxKind,order:{is:null}},
 });
 const reservation=await store.lockReservation(row.reservationId,{customerId:row.customerId,appId:row.appId});
 ensure(app&&reservation?.vehicleId===app.vehicleId&&app.subscriptionPlanId===null&&
  parseBlindBoxPackageSnapshot(app.blindBoxPackageSnapshot).snapshotHash===row.packageHash,
  409,'BLIND_BOX_RESERVATION_SOURCE','原申请与档期预留不一致');
 ensure(reservation.status==='HELD'&&!reservation.orderId&&reservation.expiresAt>now,
  409,'BLIND_BOX_RESERVATION_CLOSED','盲盒预留已截止或结束');
 const published=await store.readPublishedPackage(reservation.poolVersionId);
 ensure(published.snapshotHash===row.packageHash,409,'BLIND_BOX_PACKAGE_CHANGED','盲盒包版本已更新，请重新核对');
 await store.requireHeldStock(reservation,now);
 await requireRequestConsents(tx,row.customerId,row.consents);
 const signing=await initialParties(tx,reservation,now);
 const quote=buildBlindBoxInitialQuote(row,reservation,now,{
  lessorName:signing.lessorSnapshot.name,platformName:signing.platformLegalEntityName,orderTerms,
  sharingNotice:signing.lessorSnapshot.sharingNotice,lessorHash:canonicalHash(signing.lessorSnapshot),partiesHash:canonicalHash(signing.partiesSnapshot),
 });
 return{app,reservation,store,signing,quote,commercialHash:canonicalHash(quote)};
}

async function initialParties(tx:InitialTx,reservation:BlindBoxReservation,now:Date){
 const {customerId,vehicleId,supplySnapshot,packageSnapshot}=reservation;
 const firstWindow=blindBoxSupplyWindows(reservation.ruleVersionId,reservation)[0];
 const leaseRange={startDate:shanghaiDay(firstWindow.startsAt),endDate:shanghaiDay(new Date(+firstWindow.endsAt-1))};
 const agreement=await readLuxuryAgreementSnapshot(tx,vehicleId,{startsAt:firstWindow.startsAt,endsAt:firstWindow.endsAt});
 const templateRef=packageSnapshot.documents.subscription;
 const [owner,binding,template,[notice],customer,platform]=await Promise.all([
  tx.vehicleOwner.findUnique({where:{id:supplySnapshot.lessorId}}),
  tx.partnerAgreementVehicle.findUnique({where:{vehicleId}}),
  tx.legalDocument.findUnique({where:{id:templateRef.id}}),
  currentDocuments(tx,['owner-data-sharing']),
  tx.customer.findUnique({where:{id:customerId},select:{name:true}}),
  electronicPlatformParty(tx),
 ]);
 const approved=approvedBlindBoxDocument(template??undefined,'subscription',now);
 ensure(template&&approved?.contentHash===templateRef.contentHash&&approved.version===templateRef.version&&
  notice.confirmedBy&&notice.confirmedAt&&notice.confirmedAt<=now&&notice.publishedAt&&notice.publishedAt<=now,
  409,'LEGAL_NOT_APPROVED','盲盒订阅合同及出租方资料告知须为已批准发布的版本');
 ensure(owner&&owner.id!==platform.partyId&&owner.status!=='SUSPENDED'&&owner.name===supplySnapshot.lessorName&&
  owner.address?.trim()&&owner.contactPhone?.trim()&&customer&&customer.name.trim()&&binding&&agreement&&
  agreement.ownerId===owner.id&&agreement.agreementVersionId===supplySnapshot.agreementVersionId&&agreement.contentHash===supplySnapshot.agreementHash,
  409,'OWNER_LESSOR_CHANGED','实际出租方或供车合作已变化，请重新核对');
 const fields:Record<string,string>={lessorName:owner.name,lessorCreditCode:owner.creditCode||(owner.subjectType==='INDIVIDUAL'?'个人出租方':''),lessorAddress:owner.address,lessorPhone:owner.contactPhone};
 const content=notice.content.replace(/\{\{(\w+)\}\}/g,(match:string,key:string)=>fields[key]||match);
 ensure(content.trim()&&!/\{\{|\}\}/.test(content),409,'OWNER_NOTICE_INCOMPLETE','出租方资料告知不完整');
 const platformLegalEntityName=platform.name as string;
 const lessorSnapshot={
  version:4,mode:'SIMPLE_AGREEMENT',executionMode:'ELECTRONIC',platformLegalEntityName,
  subjectType:owner.subjectType,ownerId:owner.id,name:owner.name,creditCode:owner.creditCode,address:owner.address,
  phone:owner.contactPhone,profileRevision:owner.revision,vehicleId,bindingRevision:binding.revision,
  agreementId:agreement.agreementId,agreementVersionId:agreement.agreementVersionId,agreementHash:agreement.contentHash,
  partnerRateBps:agreement.partnerRateBps,...(agreement.luxuryTerm?{luxuryTerm:agreement.luxuryTerm,authorityPeriod:periodFacts(firstWindow)}:{}),
  leaseRange,templateId:template.id,templateVersion:template.version,templateHash:hash(template.content),
  sharingNotice:{id:notice.id,version:notice.version,title:notice.title,content,contentHash:hash(content),templateHash:hash(notice.content)},
 };
 const partiesSnapshot=[
  {role:'CUSTOMER',partyId:customerId,name:customer.name,subjectType:'INDIVIDUAL'},
  {role:'OWNER',partyId:owner.id,name:owner.name,subjectType:owner.subjectType},platform,
 ];
 return{platformLegalEntityName,lessorSnapshot,partiesSnapshot};
}

export async function prepareInitialBlindBoxCandidate(tx:InitialTx,actor:StaffActor,id:string,raw:unknown,now=new Date()){
 requireBlindBoxInitialEnabled();
 const input=candidateInitialBlindBoxInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 await requireCurrentStaff(tx,actor,'applications',true);
 const row=await initialRequest(tx,id,undefined,true);
 return archiveCommand(tx,actor,initialResource+':'+id,'RISK_CANDIDATE',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(['IN_REVIEW','QUOTED'].includes(row.status),409,'STATE_CONFLICT','请先审核本次盲盒申请');
  const {app,quote,commercialHash,signing}=await initialTradingSources(tx,row,now,input.orderTerms);
  ensure(['IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION'].includes(app.status),409,'STATE_CONFLICT','当前申请不可出具报价');
  const latestCredit=await tx.creditVerification.findFirst({where:{applicationId:app.id},orderBy:{revision:'desc'}});
  const {verification}=await requireCredit(tx,app,latestCredit?.id??'');
  const profile=applicationProfile(await captureCustomerProfileSnapshot(tx,row.customerId,'APPLICATION_AMENDMENT'),null);
  const latest=await tx.finalPlan.findFirst({where:{applicationId:app.id},orderBy:{revision:'desc'},select:{revision:true}});
  await tx.application.update({
   where:{id:app.id,revision:app.revision},data:{status:'IN_REVIEW',revision:{increment:1},profile},
  });
  const candidate=await tx.finalPlan.create({data:{
   applicationId:app.id,revision:(latest?.revision??0)+1,contractMode:'ELECTRONIC',reviewStatus:'DRAFT',
   commercialTerms:{blindBoxQuote:quote},commercialHash,lessorSnapshot:signing.lessorSnapshot,
   creditVerificationId:verification.id,creditRevision:app.creditRevision,creditBand:verification.band,creditRuleVersion:CREDIT_RULE,
   monthlyFeeAmount:quote.monthlyFen,depositAmount:quote.depositFen,months:quote.segmentMonths,
   mileagePerMonthKm:quote.kilometersPerMonth,excessMileagePriceAmount:quote.excessMileageFen,
   startDate:dateOnly(shanghaiDay(new Date(quote.startsAt))),firstDueDate:blindBoxInitialBills(quote)[0].dueDate,
   energyDescription:'按实际车辆确认单及已签文书执行',benefits:[],conditions:'首段预付款到账后办理首盒，核对车辆后安排交接。',
  }});
  const updated=await updateInitialRequest(tx,row,{status:'IN_REVIEW',quote:Prisma.DbNull,quoteHash:null});
  await audit(tx,actor.id,'RISK_CANDIDATE',initialResource,id,{applicationId:app.id,planId:candidate.id,commercialHash});
  return initialRequestView(tx,updated,true,now);
 });
}

async function approvedInitialSources(tx:InitialTx,row:LuxuryBlindBoxRequest,now:Date){
 ensure(row.applicationId,409,'BLIND_BOX_RESERVATION_REQUIRED','请先核定可交付档期');
 const final=await tx.finalPlan.findFirst({where:{applicationId:row.applicationId},orderBy:{revision:'desc'}});
 const terms=final?.commercialTerms as {blindBoxQuote?:{orderTerms?:BlindBoxR4Terms}}|null;
 const source=await initialTradingSources(tx,row,now,terms?.blindBoxQuote?.orderTerms);
 const {app,commercialHash}=source;
 ensure(final&&app.status==='AWAITING_CONFIRMATION',409,'RISK_REVIEW_REQUIRED','请先完成当前资格、信用及风险核验');
 const riskSnapshot=await requireCurrentRisk(tx,app.id,final.revision);
 ensure(commercialHash===final.commercialHash&&riskSnapshot.commercialHash===commercialHash&&
  canonicalHash(final.lessorSnapshot)===source.quote.lessorHash,
  409,'BLIND_BOX_QUOTE_CHANGED','档期或合同报价已变化，请重新出具并审核');
 assertBlindBoxCandidatePricing(app,final);
 return{...source,final,riskSnapshot};
}

export async function publishInitialBlindBoxQuote(tx:InitialTx,actor:StaffActor,id:string,raw:unknown,now=new Date()){
 requireBlindBoxInitialEnabled();
 const input=quoteInitialBlindBoxInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 const row=await initialRequest(tx,id,undefined,true);
 return archiveCommand(tx,actor,initialResource+':'+id,'PUBLISH_QUOTE',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(row.status==='IN_REVIEW',409,'STATE_CONFLICT','当前申请不可发布报价');
  const {quote,commercialHash}=await approvedInitialSources(tx,row,now);
  const updated=await updateInitialRequest(tx,row,{status:'QUOTED',quote,quoteHash:commercialHash,note:''});
  await notify(tx,row.customerId,'盲盒订阅报价待确认','请核对可交付档期、首段租金、保证金及合同出租方。',initialResource,id);
  await audit(tx,actor.id,'PUBLISH_QUOTE',initialResource,id,{commercialHash,reservationId:quote.reservationId});
  return initialRequestView(tx,updated,true,now);
 });
}

export async function confirmInitialBlindBoxQuote(tx:InitialTx,owner:BlindBoxReservationOwner,id:string,raw:unknown,now=new Date()){
 requireBlindBoxInitialEnabled();
 const input=confirmInitialBlindBoxInput.parse(raw),row=await initialRequest(tx,id,owner,true);
 return archiveCommand(tx,{id:owner.customerId,role:'CUSTOMER'},initialResource+':'+id,'CONFIRM_QUOTE',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(row.status==='QUOTED'&&row.quoteHash===input.quoteHash&&canonicalHash(row.quote)===input.quoteHash,
   409,'BLIND_BOX_QUOTE_CHANGED','盲盒报价已变化，请重新核对');
  const {app,reservation,store,signing,quote,commercialHash,final,riskSnapshot}=await approvedInitialSources(tx,row,now);
  ensure(input.quoteHash===commercialHash,409,'BLIND_BOX_QUOTE_CHANGED','盲盒报价已变化，请重新核对');
  // approvedInitialSources compares the full snapshot canonically. Bind consent
  // to that persisted version so nested cooperation terms retain their JSONB order.
  const lessor=final.lessorSnapshot as typeof signing.lessorSnapshot;
  ensure(input.ownerSharing.noticeHash===lessor.sharingNotice.contentHash,409,'OWNER_SHARING_CONSENT','须确认当前实际出租方资料告知');
  const original=app.profile as {customerProfileSnapshot?:unknown}|null;
  const customerProfileSnapshot=await confirmCustomerProfileSnapshot(tx,app.customerId,original?.customerProfileSnapshot);
  const order=await tx.order.create({data:{
   businessKind:blindBoxKind,originAppId:owner.appId,customerId:owner.customerId,applicationId:app.id,vehicleId:reservation.vehicleId,
   status:'AWAITING_SIGNATURE',contractMode:'ELECTRONIC',confirmedMileageKm:0,
   finalPlanSnapshot:JSON.parse(JSON.stringify({
    ...final,...signing,lessorSnapshot:lessor,customerProfileSnapshot,riskSnapshot,
    blindBoxPackageSnapshot:reservation.packageSnapshot,blindBoxReservation:blindBoxReservationOrderSource(reservation),blindBoxQuote:quote,
    ownerDataConsent:{ownerId:lessor.ownerId,customerId:owner.customerId,acceptedAt:now.toISOString(),lessorHash:lessorIdentityHash(lessor),notice:lessor.sharingNotice},
   })),
  }});
  await tx.contract.create({data:{
   orderId:order.id,customerId:owner.customerId,kind:'SUBSCRIPTION',executionMode:'ELECTRONIC',documentHash:commercialHash,
   documentId:lessor.templateId,templateVersion:lessor.templateVersion,status:'DRAFT',
  }});
  await tx.bill.createMany({data:blindBoxInitialBills(quote).map(bill=>({...bill,orderId:order.id,customerId:owner.customerId}))});
  await bindBlindBoxReservationOrder(store,owner,reservation.id,order.id,reservation.revision,now);
  await tx.application.update({where:{id:app.id,revision:app.revision},data:{status:'FINAL_PLAN_CONFIRMED',revision:{increment:1}}});
  const updated=await updateInitialRequest(tx,row,{status:'CONFIRMED'});
  await audit(tx,owner.customerId,'CONFIRM_QUOTE',initialResource,id,{commercialHash,orderId:order.id,reservationId:reservation.id},'CUSTOMER');
  return initialRequestView(tx,updated,false,now);
 });
}
