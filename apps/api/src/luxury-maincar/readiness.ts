import {mainCarSigningKind} from './segmented-policy';
import {canonicalHash} from '../customers/types';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {requireMainCarHold} from './lifecycle-hold';
import {requireCurrentRisk} from '../applications/risk-review';
import {snapshotProduct} from '../products/snapshot';
import {requireCurrentConsents} from '../auth/consents';
import {electronicPlatformParty,requireCurrentElectronicLessor} from '../electronic-documents/initial-terms';
import {preparationSigningParties} from '../electronic-documents/identities';
import {requireFrozenLuxuryAgreement} from '../partners/luxury-authority';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {buildMainCarContractSource,mainCarTemplateFor,mainCarBody,readMainCarRule} from './contracts';
import {assertMainCarSnapshot,mainCarMileageDocumentType,mainCarSceneDocumentType} from './policy';
import {isSegmentedMainCar,segmentedMainCarSchema} from './segmented-policy';

import {requireMainCarTransactions,requireOrderSigning} from '../maincar-orders/signing-review';
export {requireMainCarTransactions};

export async function readMainCarReadiness(tx:any,source:{application?:any;plan?:any;mainCarSnapshot:any},direct?:{id:string;reviewer:string}){
 try{
  if(direct&&process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED!=='true'){
   const row=await tx.mainCarCheckout.findUnique({where:{id:direct.id}});
   ensure(row&&row.phase==='PENDING_REVIEW'&&source.plan?.contractMode==='ELECTRONIC'&&source.application?.id&&
    row.vehicleId===source.application.vehicleId&&row.customerId===source.application.customerId&&
    !!await tx.mainCarRequest.findFirst({where:{id:row.id,applicationId:source.application.id}}),
    409,'MAINCAR_ORDER_CHANGED','签约范围与当前主驾订单不一致');
   requireOrderSigning(row,direct.reviewer);
  }else requireMainCarTransactions();
  const snapshot=assertMainCarSnapshot(source.mainCarSnapshot);
  await readMainCarRule(tx,snapshot.mileagePolicy.document,mainCarMileageDocumentType(snapshot));
  await readMainCarRule(tx,snapshot.scenePolicy.document,mainCarSceneDocumentType(snapshot));
  mainCarBody(await tx.legalDocument.findFirst({where:{type:mainCarTemplateFor(snapshot),status:'PUBLISHED'},orderBy:{version:'desc'}}));
  ensure(source.application&&source.plan,409,'MAINCAR_PLAN_REQUIRED','待选定首车、核验合作授权并出具专用方案');
  const actual=await buildMainCarContractSource(tx,source.application,source.plan);
  ensure(actual.sourceHash===source.plan.lessorSnapshot?.mainCarContractSource?.sourceHash,409,'MAINCAR_SOURCE_CHANGED','逐单主驾合同来源已变化');
  ensure(source.plan.reviewStatus==='APPROVED'&&source.application.status==='AWAITING_CONFIRMATION',409,'MAINCAR_REVIEW_REQUIRED','最终方案待完成本申请风险审核');
  const {application,plan}=source;
  await requireMainCarHold(tx,application,await tx.vehicle.findUnique({where:{id:application.vehicleId}}));
  await requireVehicleUnrestricted(tx,application.vehicleId,'ALLOCATION');
  await requireCurrentRisk(tx,application.id,plan.revision);
  await requireCurrentConsents(tx,application.customerId,['terms','privacy']);
  ensure(canonicalHash(await snapshotProduct(tx,application.subscriptionPlanId))===canonicalHash(plan.productSnapshot),409,'PRODUCT_VERSION_CHANGED','已选产品版本已变化');
  const lessor=plan.lessorSnapshot;
  await requireCurrentElectronicLessor(tx,application.vehicleId,lessor,mainCarSigningKind(snapshot));
  const platform=await electronicPlatformParty(tx);
  await requireFrozenLuxuryAgreement(tx,source.application.vehicleId,lessor,source.plan.revenueRuleSnapshot,lessor.leaseRange);
  await preparationSigningParties(tx,{kind:'SUBSCRIPTION',parties:[platform,{role:'CUSTOMER',partyId:source.application.customerId},{role:'OWNER',partyId:lessor.ownerId}],context:{kind:'SUBSCRIPTION',signaturePolicy:'MANUAL_ONLY',cooperationVersionId:lessor.agreementVersionId,platformSubjectId:platform.partyId,vehicleIds:[source.application.vehicleId]}});
  return {ready:true,blockers:[]};
 }catch(error){
  if(!(error instanceof HttpException)||![400,403,404,409].includes(error.getStatus()))throw error;
  const {code,message}=(error.getResponse() as any).error;
  return {ready:false,blockers:[{code,message}]};
 }
}
