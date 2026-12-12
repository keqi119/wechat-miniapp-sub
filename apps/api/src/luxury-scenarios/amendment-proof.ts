import {sceneEndDisposition} from './service-source';
import {shanghaiDay} from '../usage/rules';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {requireScenarioAgreement} from './contracts';
import {requireScenarioLegSource} from './source';
import {extensionCharge,mainCarPromiseChanged,sceneAmendmentKind} from './amendment-policy';
import {isCurrentLuxuryCommercialPolicy} from '../luxury-maincar/segmented-policy';
import {frozenRestorationCalendar,requireRestorationCalendar} from './scheduling-policy';

export async function requireSceneAmendmentSource(tx:any,changeId:string){
 const change=await tx.orderChange.findUnique({where:{id:changeId}});
 ensure(change?.kind===sceneAmendmentKind&&change.scenarioId&&change.leg===null,409,'SCENE_AMENDMENT_SOURCE');
 const q=await tx.delayQuote.findUnique({where:{id:change.activeQuoteId??''},include:{contract:{include:{electronicTask:{include:{parties:true}}}}}}),s=q?.snapshot;
 const out=await requireScenarioLegSource(tx,s?.outboundChangeId??'');
 const {order,booking}=out,prior=await tx.orderTermsVersion.findUnique({where:{id:change.priorTermsVersionId??''}});
 const assignment=await tx.vehicleAssignment.findUnique({where:{id:change.originalAssignmentId??''}});
 const pin=s?.luxuryFulfillmentAmendment;
 ensure(s?.schema==='LUXURY_SCENE_AMENDMENT_V1'&&s.agreementMode==='OWN_SIGNED'&&q.changeId===change.id&&canonicalHash(s)===q.commercialHash&&change.orderId===order.id&&change.customerId===order.customerId&&change.scenarioId===booking.id&&pin?.schema==='LUXURY_FULFILLMENT_AMENDMENT_V1'&&pin.orderId===order.id&&pin.customerId===order.customerId&&pin.bookingId===booking.id&&pin.priorQuoteId===out.q.id&&pin.priorQuoteHash===out.q.commercialHash&&change.originalContractId===out.change.originalContractId&&change.originalArchiveVersionId===out.change.originalArchiveVersionId,409,'SCENE_AMENDMENT_SOURCE');
 ensure(assignment?.id===s.originalAssignmentId&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&assignment.changeId===out.change.id&&assignment.deliveryHandoverId===out.change.deliveryHandoverId&&assignment.vehicleId===out.change.targetVehicleId&&prior?.orderId===order.id&&hash(prior.snapshot)===change.priorTermsHash&&hash(change.priorTerms)===change.priorTermsHash&&s.priorTermsVersionId===prior.id&&s.priorTermsHash===change.priorTermsHash,409,'SCENE_AMENDMENT_SOURCE');
 const originalProof=await requireScenarioAgreement(tx,out);
 ensure(out.change.status==='APPLIED'&&s.outboundContractId===originalProof.contractId&&s.outboundArchiveVersionId===originalProof.archiveVersionId,409,'SCENE_AMENDMENT_SOURCE');
 const previousDue=prior.snapshot.sceneAmendment?.bookingId===booking.id?prior.snapshot.sceneAmendment.effectiveReturnAt:+booking.endAt;
 ensure(s.previousReturnAt===previousDue&&typeof s.reasonNote==='string'&&s.reasonNote.trim(),409,'SCENE_AMENDMENT_SOURCE');
 if(pin.kind==='RETURN_EXTENSION'){
  if(booking.reason==='CUSTOMER_SCENE'){
   await frozenRestorationCalendar(tx,booking.mainCarSnapshotJson,out.s);
   requireRestorationCalendar(booking.mainCarSnapshotJson,out.s.scheduling,pin.returnAt,+booking.serviceEndAt);
  }
  ensure(pin.previousReturnAt===previousDue&&pin.dailyUpgradeFen===out.s.price.dailyUpgradeFen&&canonicalHash(extensionCharge(booking,previousDue,pin.returnAt,pin.dailyUpgradeFen,s.extensionCharge.fromAt))===canonicalHash(s.extensionCharge),409,'SCENE_AMENDMENT_SOURCE');
 }else{
  const offer=await tx.mainCarOfferVersion.findUnique({where:{id:s.replacementPromise?.offerVersionId??''}});
  ensure(isCurrentLuxuryCommercialPolicy(booking.mainCarSnapshotJson)===isCurrentLuxuryCommercialPolicy(s.replacementPromise),409,'SCENE_REPLACEMENT_PROMISE_CHANGED');
  ensure(offer?.publishedBy&&offer.publishedAt&&offer.snapshot?.snapshotHash===pin.newMainCarSnapshotHash&&canonicalHash(offer.snapshot)===canonicalHash(s.replacementPromise)&&mainCarPromiseChanged(booking.mainCarSnapshotJson,offer.snapshot),409,'SCENE_AMENDMENT_SOURCE');
  ensure(pin.kind==='PERMANENT_MAINCAR_CHANGE'&&assertMainCarSnapshot(s.replacementPromise).snapshotHash===pin.newMainCarSnapshotHash&&pin.newMainCarSnapshotHash!==booking.mainCarSnapshotHash&&s.replacementPromise.monthlyFeeAmount===prior.snapshot.monthlyFeeAmount&&s.replacementPromise.vehicleIds.includes(assignment.vehicleId),409,'SCENE_AMENDMENT_SOURCE');
 }
 const candidate=s.candidates.find((c:any)=>c.role==='OUTBOUND'),through=pin.kind==='RETURN_EXTENSION'?pin.returnAt:+booking.serviceEndAt;
 const lessor={...out.candidate.lessorSnapshot,leaseRange:{...out.candidate.lessorSnapshot.leaseRange,endDate:shanghaiDay(new Date(through-1))}};
 ensure(candidate?.vehicleId===assignment.vehicleId&&canonicalHash(candidate)===canonicalHash({...out.candidate,lessorSnapshot:lessor})&&canonicalHash(s.targetLessorSnapshot)===canonicalHash(lessor),409,'SCENE_AMENDMENT_SOURCE');
 return {...out,change,q,s,assignment,outbound:out.q,candidate};
}
export async function requireSignedSceneAmendment(tx:any,quoteId:string){
 const q=await tx.delayQuote.findUnique({where:{id:quoteId}});
 ensure(q,409,'SCENE_AMENDMENT_SOURCE');
 const src=await requireSceneAmendmentSource(tx,q.changeId);
 ensure(src.change.status==='APPLIED'&&src.q.id===quoteId,409,'SCENE_AMENDMENT_SOURCE');
 const proof=await requireScenarioAgreement(tx,src),version=await tx.orderTermsVersion.findUnique({where:{quoteId:q.id}}),task=src.q.contract.electronicTask;
 const at=Math.max(+task.archivedAt,+task.legalCompletedAt);
 ensure(task.archivedAt&&task.legalCompletedAt&&version?.orderId===src.order.id&&version.hash===src.q.commercialHash&&version.offlineArchiveVersionId===proof.archiveVersionId&&+version.effectiveAt===at&&+src.change.actualCompletedAt===at&&canonicalHash(version.snapshot)===canonicalHash(amendedTerms(src)),409,'SCENE_AMENDMENT_SOURCE');
 return {...src,proof,version};
}
export function amendedTerms(src:Awaited<ReturnType<typeof requireSceneAmendmentSource>>){
 const pin=src.s.luxuryFulfillmentAmendment,permanent=pin.kind==='PERMANENT_MAINCAR_CHANGE';
 return {...src.change.priorTerms,commercialHash:src.q.commercialHash,amendmentContractId:src.q.contract.id,lessorSnapshot:src.candidate.lessorSnapshot,...(permanent?{effectiveMainCarSnapshot:src.s.replacementPromise}:{}),luxuryFulfillmentAmendment:pin,sceneAmendment:{bookingId:src.booking.id,changeId:src.change.id,quoteId:src.q.id,commercialHash:src.q.commercialHash,assignmentId:src.assignment.id,effectiveReturnAt:permanent?src.s.previousReturnAt:pin.returnAt,effectiveReturnDisposition:permanent?'PERMANENT_MAINCAR_CHANGE':pin.returnAt===+src.booking.serviceEndAt?sceneEndDisposition(src.s):'RESTORE_MAINCAR'}};
}
export async function verifyAmendmentTermsNode(tx:any,node:any,prior:any){
 const {change,version,order,q}=node,src=await requireSignedSceneAmendment(tx,q.id);
 ensure(src.order.id===order.id&&src.change.id===change.id&&change.priorTermsVersionId===prior.priorId&&change.priorTermsHash===hash(prior.prior)&&src.assignment.id===prior.assignmentId&&src.assignment.vehicleId===prior.vehicleId&&version.version===prior.index+1&&version.hash===q.commercialHash&&q.confirmedAt<=version.effectiveAt&&+change.actualCompletedAt===+version.effectiveAt&&version.offlineArchiveVersionId===src.proof.archiveVersionId&&canonicalHash(version.snapshot)===canonicalHash(amendedTerms(src)),409,'SCENE_AMENDMENT_SOURCE');
 return {prior:version.snapshot,priorId:version.id,vehicleId:prior.vehicleId,assignmentId:prior.assignmentId,archiveVersionId:src.proof.archiveVersionId};
}

export async function verifyAmendedReturn(tx:any,s:any,prior:any,bookingId:string,outboundQuoteId:string):Promise<void>{
 const p=s.amendmentProof;
 ensure(prior?.id===p?.termsVersionId&&prior.quoteId===p.quoteId&&prior.hash===p.commercialHash&&prior.offlineArchiveVersionId===p.archiveVersionId,409,'SCENE_AMENDMENT_SOURCE');
 const src=await requireSignedSceneAmendment(tx,p.quoteId);
 const terms=amendedTerms(src);
 ensure(src.booking.id===bookingId&&src.outbound.id===outboundQuoteId&&src.proof.archiveVersionId===p.archiveVersionId&&src.proof.contractId===p.contractId&&src.q.commercialHash===p.commercialHash&&canonicalHash(terms)===canonicalHash(prior.snapshot)&&terms.sceneAmendment.effectiveReturnDisposition==='RESTORE_MAINCAR'&&s.effectiveReturnDisposition==='RESTORE_MAINCAR'&&s.effectiveReturnAt===terms.sceneAmendment.effectiveReturnAt,409,'SCENE_AMENDMENT_SOURCE');
}
export async function effectiveSceneRemedy(tx:any,booking:any){
 const version=await tx.orderTermsVersion.findFirst({where:{orderId:booking.orderId,quote:{change:{kind:sceneAmendmentKind,scenarioId:booking.id,status:'APPLIED'}}},orderBy:{version:'desc'}});
 if(!version)return null;
 const src=await requireSignedSceneAmendment(tx,version.quoteId),terms=amendedTerms(src);
 ensure(src.booking.id===booking.id&&version.hash===src.q.commercialHash&&version.offlineArchiveVersionId===src.proof.archiveVersionId&&+version.effectiveAt===+src.change.actualCompletedAt&&canonicalHash(version.snapshot)===canonicalHash(terms),409,'SCENE_AMENDMENT_SOURCE');
 return {effectiveReturnAt:new Date(terms.sceneAmendment.effectiveReturnAt),effectiveReturnDisposition:terms.sceneAmendment.effectiveReturnDisposition,effectiveMainCarSnapshot:terms.effectiveMainCarSnapshot??null,amendmentProof:{changeId:src.change.id,quoteId:src.q.id,commercialHash:src.q.commercialHash,archiveVersionId:src.proof.archiveVersionId,termsVersionId:version.id,contractId:src.proof.contractId,effectiveAt:version.effectiveAt}};
}
