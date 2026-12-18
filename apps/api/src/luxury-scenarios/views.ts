import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {sceneEndDisposition} from './service-source';
import {HttpException} from '@nestjs/common';
import {readScenarioEarlyReturnSource} from './early-return-source';
import {ensure} from '../common/errors';
import {requireBusinessKind} from '../business-scope/policy';
import {requireOrderScope,scopedOrderIds} from '../business-scope/repository';
import type {CustomerBusinessScope} from '../business-scope/types';
import {listInput} from './types';
import {customerScenarioActions} from './fulfillment-actions';
import {sceneSigningScopeSupported} from './scene-template';

export async function scenarioDto(tx:any,row:any,admin=false){
 const order=await tx.order.findUniqueOrThrow({where:{id:row.orderId},select:{finalPlanSnapshot:true}});
 const fulfillmentCase=await tx.luxuryFulfillmentCase.findUnique({where:{bookingId:row.id},select:{id:true}});
 const change=await tx.orderChange.findFirstOrThrow({where:{scenarioId:row.id,leg:'OUTBOUND'}});
 const pending=await tx.delayQuote.findFirst({where:{changeId:change.id,status:'PUBLISHED'},orderBy:{revision:'desc'},include:{contract:{select:{id:true}}}});
 const accepted=change.activeQuoteId?await tx.delayQuote.findFirst({where:{id:change.activeQuoteId,changeId:change.id,status:'CONFIRMED'},include:{contract:{select:{id:true}}}}):null;
 const returning=await tx.orderChange.findFirst({where:{scenarioId:row.id,leg:'RETURN'}});
 const rq=returning?.activeQuoteId?await tx.delayQuote.findFirst({where:{id:returning.activeQuoteId,changeId:returning.id},include:{contract:{select:{id:true}}}}):null;
 const rv=rq?.snapshot.candidates?.find((v:any)=>v.role==='RETURN');
 const returnQuote=rq?{id:rq.id,quoteId:rq.id,contractId:rq.contract?.id??rq.snapshot.agreementProof?.contractId??null,commercialHash:rq.commercialHash,revision:rq.revision,status:rq.status,agreementMode:rq.snapshot.agreementMode,effectiveReturnAt:rq.snapshot.effectiveReturnAt?new Date(rq.snapshot.effectiveReturnAt):row.endAt,amendmentProof:rq.snapshot.amendmentProof??null,vehicle:rv?{vehicleId:rv.vehicleId,vin:rv.vin,modelYear:rv.modelYear}:null,vehicleIdentification:rq.snapshot.targetVehicleIdentification}:null;
 function quote(q:any){
  if(!q)return null;
  const s=q.snapshot;
  const signingScopeSupported=sceneSigningScopeSupported(s,order.finalPlanSnapshot.partiesSnapshot);
  return {id:q.id,...(s.r4Disclosure?{r4Disclosure:s.r4Disclosure}:{}),contractId:q.contract?.id??null,commercialHash:q.commercialHash,revision:q.revision,status:q.status,signingScopeSupported,signingScopeBlockers:signingScopeSupported?[]:['SCENE_PARTY_SCOPE_REQUIRED'],price:s.price,startAt:s.startAt,endAt:s.endAt,expiresAt:s.expiresAt,region:s.region,distanceMeters:s.distanceMeters,returnDisposition:s.price.returnDisposition,vehicles:s.candidates.map((v:any)=>({role:v.role,vehicleId:v.vehicleId,vin:v.vin,modelYear:v.modelYear})),document:{body:s.template.body,version:s.template.version}};
 }
 const remedy=await(await import('./amendment-proof')).effectiveSceneRemedy(tx,row);
 const inProgress=await tx.orderChange.count({where:{scenarioId:row.id,kind:'LUXURY_SCENE_AMENDMENT',status:{notIn:['APPLIED','CANCELLED','REJECTED']}}});
 const expiredNaturally=fulfillmentCase?!!await(await import('./fulfillment-guard')).naturalExpiry(tx,row.id):false;
 const termination=fulfillmentCase?await(await import('./termination-exit')).verifiedScenarioTermination(tx,row):null;
 const actions=customerScenarioActions({closed:!!row.closedAt,confirmed:!!row.confirmedOutboundQuoteId,outboundStatus:change.status,pending:!!pending&&['AWAITING_CONFIRMATION','AWAITING_SIGNATURE'].includes(change.status),sameOwner:!!pending&&sceneSigningScopeSupported(pending.snapshot,order.finalPlanSnapshot.partiesSnapshot),expired:!!pending&&Date.parse(pending.snapshot.expiresAt)<=Date.now(),pendingAmendment:!!inProgress,returnAvailable:returning?.status==='AWAITING_CONFIRMATION'&&rq?.status==='PUBLISHED',naturalExpiry:expiredNaturally||!!termination});
 const main=remedy?.effectiveMainCarSnapshot??row.mainCarSnapshotJson;
 const promise=(value:any)=>({offerVersionId:value.offerVersionId,snapshotHash:value.snapshotHash,models:value.models,yearMin:value.yearMin,yearMax:value.yearMax,conditionStandard:value.conditionStandard,conditionLimits:value.conditionLimits,specialRestrictions:value.specialRestrictions,monthlyFeeAmount:value.monthlyFeeAmount,depositAmount:value.depositAmount,
  ...(admin&&row.reason==='CUSTOMER_SCENE'&&value.sceneModelDefinitionIds!==undefined?{sceneModelDefinitionIds:value.sceneModelDefinitionIds,sceneModels:value.sceneModels}:{})});
 const terminalReceipt=row.closedAt&&returning?.status==='CANCELLED'&&returning.returnHandoverId?await(await import('./terminal-return')).terminalSceneCustody(tx,await tx.order.findUniqueOrThrow({where:{id:row.orderId}}),undefined,row.id):null;
 const adminActions=admin?await(await import('./replacement-expiry')).replacementExpiryActions(tx,row,returning):{};
 let earlyReturnFinanceAvailable=false;
 if(sceneEndDisposition(row)==='END_SEGMENT'&&row.reason==='CUSTOMER_SCENE'&&row.closedAt&&row.finalHandoverId){
  try{await readScenarioEarlyReturnSource(tx,row.id);earlyReturnFinanceAvailable=true;}catch(error){if(!(error instanceof HttpException&&error.getStatus()===409))throw error;}
 }
 return {...actions,...adminActions,...(hasMainCarBundle(row.mainCarSnapshotJson.documentRelease)?{documentRelease:row.mainCarSnapshotJson.documentRelease}:{}),earlyReturnFinanceAvailable,mainCarSchema:row.mainCarSnapshotJson.schema,...(sceneEndDisposition(row)==='END_SEGMENT'?{serviceScope:'SEGMENT',luxurySegmentId:row.termsSourceId}:{}),terminalReceipt,effectiveReturnAt:terminalReceipt?.naturalExpiryAt??(termination?new Date(termination.effectiveAt):remedy?.effectiveReturnAt??row.endAt),effectiveReturnDisposition:termination?'TERMINATED':terminalReceipt?.naturalExpiryAt||expiredNaturally?sceneEndDisposition(row):remedy?.effectiveReturnDisposition??row.returnDisposition,effectiveMainCarSnapshot:promise(main),originalMainCarSnapshot:promise(row.mainCarSnapshotJson),originalContractId:change.originalContractId,originalArchiveVersionId:change.originalArchiveVersionId,customerId:row.customerId,terminationProof:termination?{terminationId:termination.terminationId,effectiveAt:termination.effectiveAt,factId:termination.factId,factHash:termination.factHash}:null,amendmentProof:remedy?.amendmentProof??null,id:row.id,fulfillmentCaseId:fulfillmentCase?.id??null,orderId:row.orderId,revision:row.revision,reason:row.reason,address:row.address,sceneOfferVersionId:row.sceneOfferVersionId,startAt:row.startAt,endAt:row.endAt,serviceEndAt:row.serviceEndAt,returnDisposition:row.returnDisposition,confirmedOutboundQuoteId:row.confirmedOutboundQuoteId,confirmedOutboundQuoteHash:row.confirmedOutboundQuoteHash,closedAt:row.closedAt,returnChangeId:returning?.id??null,returnChangeRevision:returning?.revision??null,returnStatus:returning?.status??null,returnQuote,outboundChangeId:change.id,status:change.status,quote:quote(pending??accepted),acceptedQuote:quote(accepted)};
}
export type ScenarioDto=Awaited<ReturnType<typeof scenarioDto>>;
export async function readScenario(tx:any,id:string,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const row=await tx.luxuryScenarioBooking.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
 ensure(row,404,'NOT_FOUND','预约不存在');
 if(scope)await requireOrderScope(tx,scope,row.orderId);
 return scenarioDto(tx,row,!scope);
}
export async function listScenarios(tx:any,raw:unknown,scope?:CustomerBusinessScope){
 const {orderId,page,pageSize}=listInput.parse(raw);
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const ids=scope?await scopedOrderIds(tx,scope):null;
 const where={...(ids?{customerId:scope!.customerId,orderId:{in:orderId?ids.filter(id=>id===orderId):ids}}:orderId?{orderId}:{})};
 const rows=await tx.luxuryScenarioBooking.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize});
 return {page,pageSize,items:await Promise.all(rows.map((row:any)=>scenarioDto(tx,row,!scope))),total:await tx.luxuryScenarioBooking.count({where})};
}
