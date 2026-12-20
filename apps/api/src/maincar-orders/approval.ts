import {staleEvidence} from './identity';
import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash,qualificationSubmitInput} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import {requireCurrentConsents} from '../auth/consents';
import type {StaffActor} from '../auth/staff.types';
import {ApplicationsController,applicationInclude} from '../applications/applications';
import {RiskReviewService} from '../applications/risk-review';
import {CREDIT_RULE} from '../applications/credit-review';
import {readFinalPlanDefaults} from '../applications/final-plan-defaults';
import {QualificationService,requireCurrentQualification} from '../customers/qualifications';
import {commandInput} from '../luxury-maincar/types';
import {r4OrderTerms} from '../luxury-maincar/r4-terms';
import {luxuryApplicationType} from '../luxury-maincar/application-notices';
import {confirmMainCarVehicle} from '../luxury-maincar/applications';
import {requireOrderSigning,requireSigningConsent} from './signing-review';
import {availableModelChoices} from '../luxury-maincar/matched-allocation';
import {requireMainCarStockPlan} from '../luxury-maincar/holds';
import {archiveCommand} from '../offline-documents/command';
import {orderIdentity} from './views';
import {sharingFacts} from './vehicles';
import {reviewChecks,reviewFacts} from './checks';
import {lockCheckout,currentOrder,releasePending} from './reservations';

const required=z.string().trim().min(1).max(1000);
const approveInput=commandInput.extend({
 decision:z.literal('APPROVED'),confirmSigningReview:z.literal(true).optional(),identityChecked:z.literal(true),drivingQualificationChecked:z.literal(true),insuranceHash:z.string().regex(/^[a-f0-9]{64}$/),
 customerPresented:z.literal(true),band:z.enum(['GE750','B700_749','B650_699','LT650','UNVERIFIABLE']),
 profileHash:z.string().regex(/^[a-f0-9]{64}$/),qualificationRevision:z.number().int().nonnegative(),
 qualification:z.object({identityFileIds:z.array(required).length(2),drivingLicenseFileIds:z.array(required).length(1),
  identityLongTerm:z.boolean(),drivingLicenseLongTerm:z.boolean(),identityExpiresAt:z.string().nullable().optional(),drivingLicenseExpiresAt:z.string().nullable().optional()}).strict().optional(),
 customerAddress:required,handoverArrangement:required,disclosures:r4OrderTerms.pick({platformContact:true,collectionChannel:true,refundPayer:true}).strict(),
}).strict();
type Approval=z.infer<typeof approveInput>;
type Tx=Prisma.TransactionClient;
const tag=(id:string,action:string)=>hash(['maincar-direct',id,action]);

async function qualification(tx:Tx,row:any,actor:StaffActor,checks:Awaited<ReturnType<typeof reviewChecks>>,input:Approval){
 const service=new QualificationService();
 const prev=checks.qualification;
 ensure(checks.profileHash===input.profileHash&&(prev?.revision??0)===input.qualificationRevision,409,'REVISION_CONFLICT','客户资料或资格版本有变化，请刷新后重核');
 let selected: {id:string;revision:number;status:string}|null=prev;
 if(input.qualification){
  ensure(!checks.qualified,409,'CUSTOMER_QUALIFICATION_CURRENT','客户已有有效资格，无须重复登记');
  const data=qualificationSubmitInput.parse({...input.qualification,verificationSource:'MANUAL',profileHash:input.profileHash,
   revision:input.qualificationRevision,idempotencyKey:tag(row.id,'documents')});
  selected=await service.submit(tx,actor,row.customerId,data);
 }
 if(selected?.status==='SUBMITTED'){
  await service.review(tx,actor,row.customerId,{idempotencyKey:tag(row.id,'verify'),revision:selected.revision,
   qualificationId:selected.id,decision:'APPROVED',reasonCodes:[],supplementaryInstructions:''});
 }
 await requireCurrentQualification(tx,row.customerId,selected?.id);
 return selected!.id;
}

// Convert the order's reservation into the established signing and fulfilment
// records atomically. A rollback restores the original checkout and its hold.
async function bindOrder(tx:Tx,row:any,actor:StaffActor,now:Date){
 await releasePending(tx,row,now);
 const {id,vehicleId,customerId,offerSnapshot:snapshot,offerVersionId,originAppId,requestedStartDate,consents}=row;
 const request=await tx.mainCarRequest.create({data:{id,customerId,originAppId,requestedStartDate,offerVersionId,
  offerSnapshot:snapshot,consents,status:'IN_REVIEW',requestedMonths:row.subscriptionMonths,createdAt:row.createdAt}});
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:vehicleId}});
 const pick=snapshot.stockMode==='MODEL'?(await availableModelChoices(tx,snapshot,requestedStartDate,vehicleId,undefined,now))[0]:null;
 if(snapshot.stockMode==='MODEL')ensure(pick,409,'VEHICLE_UNAVAILABLE','首月车辆档期或授权材料已变化');
 const selected=pick?{stockHash:pick.stockHash}:{subscriptionPlanId:(await requireMainCarStockPlan(tx,vehicleId,snapshot.productVersionId)).id};
 const result=await confirmMainCarVehicle(tx,actor,id,{revision:request.revision,idempotencyKey:tag(id,'bind'),
  vehicleId,vehicleRevision:vehicle.revision,...selected},now);
 ensure(result.applicationId,409,'MAINCAR_APPLICATION_REQUIRED','未能确认实车');
 return result.applicationId;
}
async function creditForOrder(tx:Tx,row:any,applicationId:string,actor:StaffActor,input:Approval){
 const {documentId,version,at}=row.credit;
 const consent=await tx.creditConsent.create({data:{applicationId,customerId:row.customerId,documentId,version,status:'ACCEPTED',
  acceptedAt:new Date(at),revision:1,idempotencyKey:tag(row.id,'consent'),requestHash:hash(row.credit)}});
 const verified=await tx.creditVerification.create({data:{applicationId,consentId:consent.id,band:input.band,revision:2,ruleVersion:CREDIT_RULE,
  verifiedBy:actor.id,idempotencyKey:tag(row.id,'credit'),requestHash:hash([consent.id,input.band,input.customerPresented])}});
 await tx.application.update({where:{id:applicationId,creditRevision:0},data:{creditRevision:2}});
 await audit(tx,actor.id,'CREDIT_VERIFIED','applications',applicationId,{checkoutId:row.id,verificationId:verified.id,consentId:consent.id,band:input.band,ruleVersion:CREDIT_RULE});
 return verified;
}

export async function approveOrder(tx:Tx,actor:StaffActor,id:string,raw:unknown,retried=false){
 const input=approveInput.parse(raw);
 await requireCurrentStaff(tx,actor,'orders',true);
 await requireCurrentStaff(tx,actor,'applications',true);
 await requireCurrentStaff(tx,actor,'electronic-documents',true);
 const row=await lockCheckout(tx,id);
 return archiveCommand(tx,actor,'maincar-order:'+id,'REVIEW',input,async()=>{
  const now=new Date();
  currentOrder(row,input.revision,['PENDING_REVIEW']);
  ensure(row.expiresAt>now,409,'CHECKOUT_EXPIRED','审核预留已到期');
  const signingReviewHash=requireOrderSigning(row,actor.id,now);
  requireSigningConsent(signingReviewHash,input.confirmSigningReview);
  const {customerId,originAppId:appId,vehicleId}=row;
  await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${customerId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
  const {checks,proofForSigning}=await reviewFacts(tx,row,now);
  ensure(checks.noticeValid,409,'CONSENT_VERSION','下单须知已变更，请由客户重新核对');
  ensure(checks.credit.authorized,409,'CREDIT_CONSENT_REQUIRED','须先取得本单客户单独同意的有效信用核验授权');
  await requireCurrentConsents(tx,customerId,['terms','privacy',luxuryApplicationType]);
  ensure(checks.realName,409,'CUSTOMER_IDENTITY_REQUIRED','请客户完成实名认证');
  ensure(proofForSigning&&checks.insurance.covered,409,'MAINCAR_ORDER_INSURANCE',checks.insurance.issues.map(i=>i.message).join('。')||'首月保险与披露证据未核实');
  ensure(proofForSigning.disclosure.hash===input.insuranceHash,409,'MAINCAR_DISCLOSURE_CHANGED','实车或保单电子件已变化，请刷新后重新核对');
  ensure(checks.stock.available,409,'VEHICLE_UNAVAILABLE',checks.stock.issues.join('。'));
  const sharing=await sharingFacts(tx,vehicleId,row.offerSnapshot,row.requestedStartDate);
  ensure(sharing.lessorHash===row.ownerSharing.lessorHash&&sharing.noticeHash===row.ownerSharing.noticeHash,409,'OWNER_LESSOR_CHANGED','出租方授权或告知已变化，请由客户重新确认');
  const qualificationId=await qualification(tx,row,actor,checks,input);
  ensure(input.band!=='LT650'&&input.band!=='UNVERIFIABLE',409,'CREDIT_MANUAL_REVIEW','当前核验结果需进一步人工复核');
  if(!retried){
   const stale=await staleEvidence(tx,customerId,true);
   if(stale)throw stale;
  }
  const applicationId=await bindOrder(tx,row,actor,now);
  const verification=await creditForOrder(tx,row,applicationId,actor,input);
  const app=await tx.application.findUniqueOrThrow({where:{id:applicationId},include:applicationInclude});
  const defaults:any=await readFinalPlanDefaults(tx,app);
  ensure(defaults.contractMode==='ELECTRONIC'&&defaults.values,409,'MAINCAR_CONTRACT_MODE','请核对主驾电子签约配置');
  const {depositKind,...values}=defaults.values;
  const candidate=await ApplicationsController.createFinalPlan(tx,actor,applicationId,{...values,
   idempotencyKey:tag(id,'plan'),revision:app.revision,creditVerificationId:verification.id,startDate:row.requestedStartDate,
   commercialTerms:{...values.commercialTerms,customerAddress:input.customerAddress,handoverArrangement:input.handoverArrangement,mainCarR4:{...input.disclosures,...proofForSigning.terms}}});
  const plan=candidate.finalPlan;
  ensure(plan,409,'MAINCAR_ORDER_CHANGED','未能生成签约方案');
  await new RiskReviewService().assess(tx,actor,applicationId,{idempotencyKey:tag(id,'risk'),revision:candidate.revision,
   planRevision:plan.revision,commercialHash:plan.commercialHash,qualificationId,creditVerificationId:verification.id,
   decision:'APPROVED',identityChecked:true,drivingQualificationChecked:true,reasonCodes:[],supplementaryInstructions:''},true);
  const order=await ApplicationsController.issueOrder(tx,{customerId,appId,businessKinds:['LUXURY_MAINCAR']},applicationId,
   {revision:candidate.revision,commercialHash:plan.commercialHash,ownerSharing:row.ownerSharing},
   {id,reviewer:actor.id,acceptedAt:row.ownerSharing.acceptedAt});
  ensure(order.id===id,409,'MAINCAR_ORDER_CHANGED','审核订单编号不一致');
  const snapshot={...(signingReviewHash?{signingReviewHash}:{}),inputHash:canonicalHash(input),insuranceDisclosure:proofForSigning.disclosure,qualificationId,verificationId:verification.id,policyIds:checks.insurance.policies.map((p:any)=>p.id),
   commercialHash:plan.commercialHash,documentRelease:row.offerSnapshot.documentRelease};
  const result=await tx.mainCarCheckout.update({where:{id,revision:row.revision},data:{orderId:id,applicationId,
   phase:'APPROVED',reviewSnapshot:snapshot,reviewedBy:actor.id,reviewedAt:now,revision:{increment:1},expiresAt:new Date(+now+row.signingHours*3600000)}});
  await tx.mainCarOrderJob.create({data:{checkoutId:id,action:'START_SIGNATURE',phase:'PENDING',runAfter:now}});
  return orderIdentity(result,'PENDING_SIGNATURE');
 });
}
