import {segmentChainBaseline} from './service-source';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {swapReceiptMeteringSource} from '../vehicle-changes/swap-receipt';
import {assertOfflineSwapHandoverSource} from '../vehicle-changes/offline-physical-source';
import {requireScenarioLegSource,type ScenarioLegSource} from './source';
import {requireScenarioAgreement} from './contracts';

export function scenarioAppliedTerms(src:ScenarioLegSource,proof:{contractId:string;archiveVersionId:string}){
 const {change,s,q}=src,prior=change.priorTerms;
 return {...prior,vehicleId:change.targetVehicleId,lessorSnapshot:s.targetLessorSnapshot,commercialTerms:{...prior.commercialTerms,vehicleIdentification:s.targetVehicleIdentification},commercialHash:q.commercialHash,amendmentContractId:proof.contractId,scenarioLeg:{scenarioId:change.scenarioId,leg:change.leg,quoteId:q.id,archiveVersionId:proof.archiveVersionId}};
}
type Node={order:any;version:any;change:any;q:any};
type Prior={prior:any;priorId:string|null;vehicleId:string;assignmentId:string|null;index:number;contractId:string;archiveVersionId:string};
export type VerifiedTermsNode={prior:any;priorId:string;vehicleId:string;assignmentId:string;archiveVersionId:string};
export async function verifyScenarioChainNode(tx:any,node:Node,prior:Prior):Promise<VerifiedTermsNode>{
 const {order,change,q,version}=node,src=await requireScenarioLegSource(tx,change.id),proof=await requireScenarioAgreement(tx,src),old=src.assignment;
 ensure(change.status==='APPLIED'&&change.orderId===order.id&&change.activeQuoteId===q.id&&change.originalContractId===prior.contractId&&change.originalArchiveVersionId===prior.archiveVersionId&&change.priorTermsVersionId===prior.priorId&&hash(prior.prior)===change.priorTermsHash&&version.version===prior.index+1&&version.quoteId===q.id&&version.hash===q.commercialHash&&version.offlineArchiveVersionId===proof.archiveVersionId&&old.vehicleId===prior.vehicleId&&(!prior.assignmentId||prior.assignmentId===old.id)&&old.status==='CLOSED'&&old.returnHandoverId===change.returnHandoverId,409,'SCENE_TERMS_CHAIN_CHANGED');
 if(src.s.serviceScope==='SEGMENT'&&!old.changeId){
  const baseline=await segmentChainBaseline(tx,order,src.booking.termsSourceId,null);
  ensure(baseline.assignmentId===old.id&&baseline.vehicleId===old.vehicleId,409,'SCENE_INITIAL_DELIVERY_CHANGED');
 }else if(prior.index===0){
  const initial=await tx.handover.findUnique({where:{id:old.deliveryHandoverId}}),stage=await tx.orderServiceStage.findFirst({where:{orderId:order.id,kind:'INITIAL',sequence:1}});
  ensure(!old.changeId&&initial?.type==='DELIVERY'&&initial.status==='COMPLETED'&&initial.orderId===order.id&&initial.customerId===order.customerId&&initial.vehicleId===old.vehicleId&&initial.assignmentId===old.id&&initial.actualAt?.getTime()===old.startAt.getTime()&&initial.readingKm===old.startReadingKm&&stage?.assignmentId===old.id&&stage.vehicleId===old.vehicleId&&stage.customerId===order.customerId&&canonicalHash(stage.snapshot)===stage.snapshotHash&&stage.snapshot.source.agreement.originalContractId===prior.contractId&&stage.snapshot.source.agreement.originalArchiveVersionId===prior.archiveVersionId,409,'SCENE_INITIAL_DELIVERY_CHANGED');
  await requireOnlineConfirmation(tx,initial);
 }
 const metering=await swapReceiptMeteringSource(tx,{assignment:old,vehicleId:old.vehicleId,endHandoverId:old.returnHandoverId,endAt:old.endAt,endReadingKm:old.endReadingKm});
 const h=await tx.handover.findUnique({where:{id:change.deliveryHandoverId??''}}),a=h?.assignmentId&&await tx.vehicleAssignment.findUnique({where:{id:h.assignmentId}});
 ensure(metering&&a?.changeId===change.id&&a.customerId===order.customerId&&a.orderId===order.id&&a.deliveryHandoverId===h.id&&a.vehicleId===h.vehicleId&&a.startAt.getTime()===h.actualAt.getTime()&&a.startReadingKm===h.readingKm&&h.vehicleId===change.targetVehicleId&&h.type==='SWAP_DELIVERY'&&h.status==='COMPLETED'&&h.completedAt&&h.actualAt>=old.endAt&&h.actualAt.getTime()===version.effectiveAt.getTime()&&change.actualCompletedAt?.getTime()===version.effectiveAt.getTime(),409,'SCENE_DELIVERY_CHANGED');
 const holds=await tx.vehicleHold.findMany({where:{scenarioId:change.scenarioId,kind:'LUXURY_SCENE',capacityRole:change.leg,changeId:change.id,quoteId:q.id,orderId:order.id,vehicleId:h.vehicleId,status:'CONSUMED'}});
 ensure(holds.length===1&&holds[0].releasedAt,409,'SCENE_CAPACITY_EVIDENCE_REQUIRED');
 assertOfflineSwapHandoverSource(h,change,q);await requireOnlineConfirmation(tx,h);
 ensure(canonicalHash(version.snapshot)===canonicalHash(scenarioAppliedTerms(src,proof)),409,'SCENE_TERMS_CHAIN_CHANGED');
 return {prior:version.snapshot,priorId:version.id,vehicleId:h.vehicleId,assignmentId:a.id,archiveVersionId:proof.archiveVersionId};
}
