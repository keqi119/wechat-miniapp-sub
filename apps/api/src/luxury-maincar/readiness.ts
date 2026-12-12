import {mainCarSigningKind} from './segmented-policy';
import {canonicalHash} from '../customers/types';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {requireMainCarHold} from './lifecycle-hold';
import {requireCurrentRisk} from '../applications/risk-review';
import {snapshotProduct} from '../products/snapshot';
import {requireCurrentConsents} from '../auth/consents';
import {electronicPlatformParty,requireCurrentElectronicLessor} from '../electronic-documents/initial-terms';
import {preparationSigningParties} from '../electronic-documents/identities';
import {requireFrozenSimpleAgreement} from '../partners/simple-agreements';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {buildMainCarContractSource,mainCarTemplateFor,mainCarBody,readMainCarRule} from './contracts';
import {assertMainCarSnapshot,mainCarMileageDocumentType,mainCarSceneDocumentType} from './policy';
import {isSegmentedMainCar,segmentedMainCarSchema} from './segmented-policy';

export function requireMainCarTransactions(){
 ensure(process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true',409,'MAINCAR_TRANSACTIONS_DISABLED','目标环境尚未开放主驾正式交易');
}
export async function readMainCarReadiness(tx:any,source:{application?:any;plan?:any;mainCarSnapshot:any}){
 try{
  requireMainCarTransactions();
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
  await requireFrozenSimpleAgreement(tx,source.application.vehicleId,lessor,source.plan.revenueRuleSnapshot,lessor.leaseRange);
  await preparationSigningParties(tx,{kind:'SUBSCRIPTION',parties:[platform,{role:'CUSTOMER',partyId:source.application.customerId},{role:'OWNER',partyId:lessor.ownerId}],context:{kind:'SUBSCRIPTION',signaturePolicy:'MANUAL_ONLY',cooperationVersionId:lessor.agreementVersionId,platformSubjectId:platform.partyId,vehicleIds:[source.application.vehicleId]}});
  return {ready:true,blockers:[]};
 }catch(error){
  if(!(error instanceof HttpException)||![400,403,404,409].includes(error.getStatus()))throw error;
  const {code,message}=(error.getResponse() as any).error;
  return {ready:false,blockers:[{code,message}]};
 }
}
