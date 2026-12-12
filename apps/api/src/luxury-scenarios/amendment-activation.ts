import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {bindCapacity,releaseSceneHold} from './capacity';
import {requireScenarioAgreement} from './contracts';
import {amendedTerms,requireSceneAmendmentSource,requireSignedSceneAmendment} from './amendment-proof';
import {verifyLiveAmendment} from './amendment-service';

export async function activateSignedSceneAmendment(tx:any,changeId:string,taskId:string){
 const src=await requireSceneAmendmentSource(tx,changeId),{q,s,change,booking,order}=src;
 await tx.$queryRaw`SELECT id FROM "LuxuryScenarioBooking" WHERE id=${booking.id} FOR UPDATE`;
 const proof=await requireScenarioAgreement(tx,src,true),task=q.contract.electronicTask;
 ensure(proof.taskId===taskId&&task.archivedAt&&task.legalCompletedAt,409,'SCENE_AMENDMENT_SOURCE');
 if(change.status==='APPLIED'){
  await requireSignedSceneAmendment(tx,q.id);
  return proof;
 }
 if(change.status==='REJECTED')return proof;
 ensure(change.status==='AWAITING_SIGNATURE',409,'SCENE_AMENDMENT_SOURCE');
 const effectiveAt=new Date(Math.max(+task.archivedAt,+task.legalCompletedAt));
 await tx.delayQuote.update({where:{id:q.id},data:{approvedArchiveVersionId:proof.archiveVersionId}});
 await tx.contract.update({where:{id:proof.contractId},data:{status:'SIGNED',signedFileId:proof.finalFileId,signingLeaseUntil:null}});
 if(+effectiveAt>=+booking.serviceEndAt||s.extensionCharge&&(+effectiveAt>=s.extensionCharge.toAt||s.extensionCharge.amountFen>0&&+effectiveAt>s.extensionCharge.fromAt)){
  await tx.orderChange.update({where:{id:changeId},data:{status:'REJECTED',revision:{increment:1}}});
  await tx.luxuryScenarioBooking.update({where:{id:booking.id},data:{revision:{increment:1}}});
  await audit(tx,'electronic-verified','SCENE_AMENDMENT_SIGNED_OUTSIDE_WINDOW','luxury-scenarios',booking.id,{changeId,quoteId:q.id,effectiveAt,archiveVersionId:proof.archiveVersionId},'SYSTEM');
  return proof;
 }
 const {ret,rq,hold,tasks,terms:previous}=await verifyLiveAmendment(tx,src,false);
 const snapshot=amendedTerms(src);
 const terms=await tx.orderTermsVersion.create({data:{orderId:order.id,quoteId:q.id,version:previous.version+1,snapshot,hash:q.commercialHash,effectiveAt,offlineArchiveVersionId:proof.archiveVersionId}});
 await tx.order.update({where:{id:order.id},data:{effectiveTermsVersionId:terms.id,revision:{increment:1}}});
 await tx.orderChange.update({where:{id:change.id},data:{status:'APPLIED',actualCompletedAt:effectiveAt,appliedAt:new Date(),revision:{increment:1}}});
 for(const t of tasks){
  const stopped=await tx.fieldHandoverTask.updateMany({where:{id:t.id,status:'ASSIGNED',version:t.version,currentHandoverId:null},data:{status:'CANCELLED',version:{increment:1},updatedBy:q.createdBy}});
  ensure(stopped.count===1,409,'SCENE_RETURN_ALREADY_STARTED');
 }
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${hold.vehicleId} FOR UPDATE`;
 if(rq.status==='PUBLISHED')await tx.delayQuote.update({where:{id:rq.id},data:{status:'SUPERSEDED'}});
 const disposition=snapshot.sceneAmendment.effectiveReturnDisposition;
 if(disposition==='RESTORE_MAINCAR'){
  // Existing OrderChange hashes use the database-normalized JSON representation.
  const priorTermsHash=hash(terms.snapshot),amendmentProof={quoteId:q.id,commercialHash:q.commercialHash,contractId:proof.contractId,archiveVersionId:proof.archiveVersionId,termsVersionId:terms.id};
  const next={...rq.snapshot,amendmentProof,priorTermsHash,priorTermsVersionId:terms.id,effectiveReturnAt:snapshot.sceneAmendment.effectiveReturnAt,effectiveReturnDisposition:disposition};
  const r=await tx.delayQuote.create({data:{changeId:ret.id,revision:rq.revision+1,snapshot:next,commercialHash:canonicalHash(next),fundsSnapshot:rq.fundsSnapshot,status:'PUBLISHED',createdBy:q.createdBy}});
  await tx.orderChange.update({where:{id:ret.id},data:{status:'AWAITING_CONFIRMATION',activeQuoteId:r.id,priorTerms:terms.snapshot,priorTermsVersionId:terms.id,priorTermsHash,revision:{increment:1}}});
  const target=next.candidates.find((c:any)=>c.role==='RETURN');
  ensure(target?.vehicleId===hold.vehicleId,409,'SCENE_RETURN_CAPACITY_REQUIRED');
  await bindCapacity(tx,booking,ret.id,r.id,null,{old:[hold],candidates:[target]});
 }else{
  await releaseSceneHold(tx,hold);
  await tx.orderChange.update({where:{id:ret.id},data:{status:'CANCELLED',revision:{increment:1}}});
 }
 await tx.luxuryScenarioBooking.update({where:{id:booking.id},data:{revision:{increment:1},...(disposition==='PERMANENT_MAINCAR_CHANGE'?{closedAt:effectiveAt}:{})}});
 await(await import('./finance-extension')).ensureSignedExtensionCharge(tx,q.id);
 await audit(tx,'electronic-verified','SCENE_AMENDMENT_APPLIED','luxury-scenarios',booking.id,{changeId,quoteId:q.id,termsVersionId:terms.id,archiveVersionId:proof.archiveVersionId,actualAssignmentId:src.assignment.id,previousReturnQuoteId:rq.id,releasedHoldId:hold.id,disposition},'SYSTEM');
 return proof;
}
