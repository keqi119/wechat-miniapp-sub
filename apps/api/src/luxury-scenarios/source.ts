import {isSegmentedMainCar,mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';
import {sceneServiceEndAt,readSceneServiceSource} from './service-source';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {readElectronicSubscriptionOrigin} from '../electronic-documents/subscription';

export async function requireScenarioLegSource(tx:any,changeId:string){
 const change=await tx.orderChange.findUnique({where:{id:changeId}});
 ensure(change?.kind==='LUXURY_SCENE'&&change.scenarioId&&['OUTBOUND','RETURN'].includes(change.leg),409,'SCENE_LEG_REQUIRED','须为本预约的往返变更');
 const [order,booking,q]=await Promise.all([
  tx.order.findUnique({where:{id:change.orderId}}),
  tx.luxuryScenarioBooking.findUnique({where:{id:change.scenarioId}}),
  tx.delayQuote.findUnique({where:{id:change.activeQuoteId??''},include:{contract:{include:{electronicTask:{include:{parties:true}}}}}})
 ]);
 const s=q?.snapshot;
 ensure(order?.businessKind==='LUXURY_MAINCAR'&&order.contractMode==='ELECTRONIC'&&booking?.orderId===order.id&&booking.customerId===order.customerId&&change.customerId===order.customerId&&q?.changeId===change.id&&s?.schema==='LUXURY_SCENE_V1'&&s.executionMode==='ELECTRONIC'&&s.leg===change.leg&&s.scenarioId===booking.id&&s.orderId===order.id&&s.customerId===order.customerId&&q.commercialHash===canonicalHash(s),409,'SCENE_SOURCE_CHANGED','变更与预约、客户或固定报价不符');
 const pricingRule=mainCarScenePricingRule(booking.mainCarSnapshotJson);
 if(booking.reason==='CUSTOMER_SCENE'&&(pricingRule||s.price?.pricingRule!==undefined||s.rule?.pricingRule!==undefined)){
  ensure(pricingRule&&s.price?.pricingRule===pricingRule&&s.rule?.pricingRule===pricingRule&&s.mainCarSnapshotHash===booking.mainCarSnapshotHash&&canonicalHash(s.rule)===canonicalHash(booking.mainCarSnapshotJson.scenePolicy),409,'SCENE_CHARGE_SOURCE_CHANGED','场景报价须使用本单的签约计价规则');
 }
 if(isSegmentedMainCar(order)){
  const scope=await readSceneServiceSource(tx,order,booking.termsSourceId);
  ensure(s.serviceScope==='SEGMENT'&&s.termsSourceId===scope.stage.id&&s.termsSourceHash===scope.stage.snapshotHash&&s.price?.serviceEndAt===sceneServiceEndAt(scope.snapshot),409,'SCENE_TERMS_SOURCE');
 }else ensure(s.serviceScope===undefined,409,'SCENE_TERMS_SOURCE');
 const anchor=await tx.delayQuote.findUnique({where:{id:booking.confirmedOutboundQuoteId??''},include:{change:true}});
 const outbound=change.leg==='OUTBOUND'?q:await tx.delayQuote.findUnique({where:{id:s.outboundQuoteId??''},include:{change:true,contract:true}});
 ensure(anchor?.change?.scenarioId===booking.id&&anchor.change.leg==='OUTBOUND'&&anchor.change.orderId===order.id&&anchor.change.activeQuoteId===outbound?.id&&anchor.changeId===outbound.changeId&&anchor.confirmedAt&&anchor.commercialHash===booking.confirmedOutboundQuoteHash&&anchor.commercialHash===canonicalHash(anchor.snapshot)&&outbound.commercialHash===canonicalHash(outbound.snapshot)&&outbound.confirmedAt&&outbound.status==='CONFIRMED',409,'SCENE_OUTBOUND_QUOTE_REQUIRED','须引用已确认的整次报价');
 if(change.leg==='RETURN'){
  ensure(booking.returnDisposition==='RESTORE_MAINCAR'&&outbound.change?.kind==='LUXURY_SCENE'&&outbound.change.leg==='OUTBOUND'&&outbound.change.scenarioId===booking.id&&outbound.change.orderId===order.id&&outbound.change.status==='APPLIED'&&s.outboundQuoteId===outbound.id&&s.outboundQuoteHash===outbound.commercialHash,409,'SCENE_OUTBOUND_REQUIRED','返程须来自已实际交付的出程');
 }
 const origin=await readElectronicSubscriptionOrigin(tx,order.id);
 const priorVersion=change.priorTermsVersionId?await tx.orderTermsVersion.findUnique({where:{id:change.priorTermsVersionId}}):null;
 const prior=priorVersion?.snapshot??order.finalPlanSnapshot;
 ensure(origin.ready&&origin.contractId===change.originalContractId&&origin.versionId===change.originalArchiveVersionId&&s.originalContractId===origin.contractId&&s.originalArchiveVersionId===origin.versionId&&(!change.priorTermsVersionId||priorVersion?.orderId===order.id)&&s.priorTermsVersionId===change.priorTermsVersionId&&s.priorTermsHash===change.priorTermsHash&&hash(prior)===change.priorTermsHash&&hash(change.priorTerms)===change.priorTermsHash,409,'SCENE_PRIOR_TERMS_CHANGED','原合同、档案或生效条款来源已变化');
 const assignment=await tx.vehicleAssignment.findUnique({where:{id:change.originalAssignmentId??''}});
 const candidate=s.candidates?.find((c:any)=>c.role===change.leg);
 ensure(assignment?.id===s.originalAssignmentId&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&candidate?.vehicleId===change.targetVehicleId&&candidate.vehicleId===s.targetVehicleId&&candidate.lessorSnapshot?.vehicleId===candidate.vehicleId&&candidate.ownerId===s.targetLessorSnapshot?.ownerId&&canonicalHash(candidate.lessorSnapshot)===canonicalHash(s.targetLessorSnapshot)&&candidate.vehicleId!==assignment.vehicleId,409,'SCENE_ASSIGNMENT_CHANGED','车辆分配或目标出租方来源已变化');
 if(change.leg==='RETURN'){
  ensure(assignment.changeId===outbound.change.id&&assignment.deliveryHandoverId===outbound.change.deliveryHandoverId,409,'SCENE_OUTBOUND_REQUIRED');
  if(s.amendmentProof)await(await import('./amendment-proof')).verifyAmendedReturn(tx,s,priorVersion,booking.id,outbound.id);
  else ensure(priorVersion?.quoteId===outbound.id&&s.effectiveReturnAt===undefined,409,'SCENE_OUTBOUND_REQUIRED');
 }
 return {change,order,booking,q,s,outbound,candidate,assignment};
}
export type ScenarioLegSource=Awaited<ReturnType<typeof requireScenarioLegSource>>;
