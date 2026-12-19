import {HttpException} from '@nestjs/common';
import {readMainCarReadiness} from './readiness';
import {applicationInclude,applicationView} from '../applications/applications';
import {assertMainCarSnapshot,MainCarSnapshot,isSegmentedMainCar} from './policy';
import {monthlyBillingPolicy} from './monthly-version';
import type {ApplicationContext} from './application-check';
import {ensure} from '../common/errors';
import {sceneDailyRentCatalogPrice} from '../luxury-scenarios/pricing';

export const activeRequestStates=['SUBMITTED','IN_REVIEW'];
export const mainCarOrderReadiness={ready:false,blockers:[{code:'MAINCAR_TRANSACTION_NOT_READY',message:'请先选定首车并审核逐单交易来源'}]};
export function customerOfferSnapshot(s:MainCarSnapshot){
 const {schema,offerId,offerVersionId,version,title,description,category,models,modelDefinitionIds,yearMin,yearMax,conditionStandard,specialRestrictions,months,monthlyFeeAmount,depositAmount,depositKind,excessMileagePriceAmount,mileagePolicy,scenePolicy,snapshotHash}=s;
 return {schema,...(s.termDepositAmounts?{termDepositAmounts:s.termDepositAmounts}:{}),...(s.termMonthlyFees?{termMonthlyFees:s.termMonthlyFees}:{}),...(s.billingPolicy?{billingPolicy:s.billingPolicy,firstMonthRentFen:s.firstMonthRentFen,baseOfferSnapshotHash:s.baseOfferSnapshotHash,baseMonths:s.baseMonths,monthlyTermsText:s.monthlyTermsText}:{}),...(s.documentRelease?{documentRelease:s.documentRelease}:{}),offerId,offerVersionId,version,title,description,category,models,modelDefinitionIds,yearMin,yearMax,conditionStandard,specialRestrictions,months,monthlyFeeAmount,sceneDailyRentFen:sceneDailyRentCatalogPrice(s.termMonthlyFees?.[3]??monthlyFeeAmount),depositAmount,depositKind,excessMileagePriceAmount,mileagePolicy,scenePolicy,snapshotHash,...(s.sceneModelDefinitionIds===undefined?{}:{sceneModelDefinitionIds:s.sceneModelDefinitionIds,sceneModels:s.sceneModels}),...(isSegmentedMainCar(s)?{minimumTermMonths:s.minimumTermMonths,validityMonths:s.validityMonths,minimumSegmentMonths:s.minimumSegmentMonths,segmentedPolicy:s.segmentedPolicy}:{})};
}
export function catalogSnapshot(row:any){
 try{
  const snapshot=assertMainCarSnapshot(row.snapshot);
  return snapshot.offerVersionId===row.id&&snapshot.offerId===row.offerId&&snapshot.version===row.version?snapshot:null;
 }
 catch(error){
  if(error instanceof HttpException && (error.getResponse() as any)?.error?.code==='MAINCAR_SNAPSHOT_INVALID')return null;
  throw error;
 }
}
import {stockMessages,type stockSummary} from './stock-diagnosis';
export function offerDto(row:any,ready:boolean,staff=false,sourceReady=ready,context?:ApplicationContext,stockReview?:ReturnType<typeof stockSummary>){
 const snapshot=catalogSnapshot(row);
 if(!staff)ensure(snapshot,404,'NOT_FOUND','商品不存在');
 const reason=stockReview&&stockMessages(stockReview.issues).join('')||'当前没有已核实的可用车源';
 const base={id:row.id,offerId:row.offerId,version:row.version,revision:row.revision,status:row.status,title:row.title,description:row.description,category:row.category,
  modelDefinitionIds:row.modelDefinitionIds,yearMin:row.yearMin,yearMax:row.yearMax,conditionStandard:row.conditionStandard,canApply:ready,
  applicationReadiness:{ready,blockers:ready?[]:[{code:'MAINCAR_OFFER_UNAVAILABLE',message:reason}]},orderReadiness:mainCarOrderReadiness};
 const billingPolicy=snapshot?.termMonthlyFees&&isSegmentedMainCar(snapshot)?monthlyBillingPolicy:null;
 const applicationCheck=staff&&context?{...context,billingPolicy,sourceReady}:undefined;
 return {...base,...(!staff&&billingPolicy?{applicationBillingPolicy:billingPolicy,checkoutMode:'MAINCAR_ORDER_V1',...(sourceReady?{firstUseDateCheck:true}:{})}:{}),
  ...(applicationCheck?{applicationCheck,...(stockReview?{stockReview}:{})}:{}),...(snapshot?customerOfferSnapshot(snapshot):{}),
  ...(staff?{documentRelease:snapshot?.documentRelease??null,productVersionId:row.productVersionId,vehicleIds:row.vehicleIds,policyDraft:row.policyDraft,publishedAt:row.publishedAt}: {})};
}
export async function requestDto(tx:any,row:any,staff=false){
 const snapshot=assertMainCarSnapshot(row.offerSnapshot);
 const source=row.applicationId?await tx.application.findFirst({where:{id:row.applicationId,customerId:row.customerId,businessKind:'LUXURY_MAINCAR',originAppId:row.originAppId},include:applicationInclude}):null;
 ensure(!row.applicationId||source&&assertMainCarSnapshot(source.mainCarSnapshot).snapshotHash===snapshot.snapshotHash,409,'MAINCAR_APPLICATION_SOURCE','关联申请来源已变化');
 if(isSegmentedMainCar(snapshot))ensure(Number.isInteger(row.requestedMonths)&&row.requestedMonths>=1&&(snapshot.billingPolicy?row.requestedMonths===snapshot.months:row.requestedMonths<=snapshot.months)&&(!source||source.mainCarRequestedMonths===row.requestedMonths),409,'MAINCAR_APPLICATION_SOURCE','首段启用月数与申请不一致');
 // Readiness is for creating an order. A confirmed application must not be
 // re-evaluated against today's templates, transaction switch or released hold.
 const orderReadiness=source?.order
  ?{ready:false,blockers:[{code:'MAINCAR_ORDER_CREATED',message:'本申请已生成订单，后续进度请查看订阅订单。'}]}
  :await readMainCarReadiness(tx,{mainCarSnapshot:snapshot,application:source,plan:source?.finalPlans[0]});
 const view=source?applicationView(source,staff):null;
 const application=view?{id:view.id,status:view.status,revision:view.revision,statusText:view.statusText,vehicle:view.vehicle,order:view.order,finalPlan:view.finalPlan}:null;
 return {id:row.id,status:row.status,revision:row.revision,requestedStartDate:row.requestedStartDate,...(isSegmentedMainCar(snapshot)?{requestedMonths:row.requestedMonths}:{}),offerSnapshot:customerOfferSnapshot(snapshot),applicationId:row.applicationId,
  canCancel:activeRequestStates.includes(row.status)&&!row.applicationId,application,createdAt:row.createdAt,orderReadiness,...(staff?{...(snapshot.stockMode?{stockMode:snapshot.stockMode}:{}),customerId:row.customerId,note:row.note,assignedAt:row.assignedAt,assignedBy:row.assignedBy}: {})};
}
export type MainCarOfferDto=ReturnType<typeof offerDto>;
export type MainCarRequestDto=Awaited<ReturnType<typeof requestDto>>;
