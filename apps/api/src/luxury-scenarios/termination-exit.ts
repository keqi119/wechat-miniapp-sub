import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import {assertCurrentTermination,readTermination} from '../orders/termination';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import {commandInput} from '../luxury-maincar/types';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {lockCase} from './exception-views';
import {confirmedSource,currentFacts,type CaseFact} from './exception-facts';
import {calculateRemedyTimeline} from './exception-timeline';
import {readSignedRemedyChanges} from './exception-amendments';
import {inspectTerminalReturn,releaseTerminalReturn,startedSceneReturn} from './terminal-return';
import {appendCaseFact} from './exception-service';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const input=commandInput.extend({exitFactHash:digest,terminationId:z.string().min(1).max(200),effectiveFactHash:digest}).strict();
type Refs=Pick<z.infer<typeof input>,'exitFactHash'|'terminationId'|'effectiveFactHash'>;

export function isNoPenaltyExit(kind:string,proposal:any,customerId:string){
 if(kind==='UNILATERAL')return proposal.holderId===customerId&&['SAFETY_OR_UNUSABLE','TOTAL_LOSS','STATUTORY','SERIOUS_BREACH'].includes(proposal.ground);
 return kind==='AGREED06'&&['NO_FAULT','OWNER_BREACH','PLATFORM_BREACH','STATUTORY'].includes(proposal.reasonKind);
}
async function verifiedBasis(tx:any,b:any,caseId:string,facts:CaseFact[],refs:Refs){
 const exit=facts.find(f=>f.kind==='EXIT_REQUESTED'&&f.actorId===b.customerId&&f.sourceHash===refs.exitFactHash);
 const e=exit?.sourceJson,f=e?.eligibilitySource;
 ensure(exit&&f&&f.caseId===caseId&&f.orderId===b.orderId&&f.bookingId===b.id&&f.customerId===b.customerId&&canonicalHash(f)===e.eligibilityHash&&f.physicalFacts.asOf<=e.requestedAt&&
  calculateRemedyTimeline(f.physicalFacts,f.extensions,f.possessions).qualifiesForExit,409,'EXIT_REQUEST_SOURCE');
 const prior=await tx.luxurySettlement.findFirst({where:{id:e.settlementId,sourceHash:e.settlementHash,caseId,orderId:b.orderId,customerId:b.customerId}});
 ensure(prior?.reviewedAt&&prior.calculationJson.qualifiesForExit&&canonicalHash(prior.sourceJson)===e.settlementHash,409,'EXIT_REQUEST_SOURCE');
 const t=await readTermination(tx,refs.terminationId),eff=t.facts.find((v:any)=>v.kind==='EFFECTIVE');
 ensure(t.record.orderId===b.orderId&&t.record.customerId===b.customerId&&t.record.sourceSnapshot.scope==='ACTUAL_SERVICE'&&eff?.factHash===refs.effectiveFactHash&&+eff.occurredAt>=e.requestedAt&&+eff.occurredAt<=Date.now(),409,'SCENE_TERMINATION_SOURCE');
 ensure(isNoPenaltyExit(t.record.kind,t.record.proposal,b.customerId),409,'SCENE_TERMINATION_PENALTY');
 await assertCurrentTermination(tx,t);
 if(eff.payload.basis==='VERIFIED_ELECTRONIC06'){
  const archive=t.facts.find((v:any)=>v.kind==='ARCHIVED'&&v.payload.taskId===eff.payload.taskId&&v.payload.archiveVersionId===eff.payload.archiveVersionId);
  ensure(t.record.kind==='AGREED06'&&archive&&!archive.payload.sourceReview,409,'SCENE_TERMINATION_ARCHIVE_REQUIRED');
  await loadElectronicArchiveProof(tx,eff.payload.archiveVersionId);
 }else{
  const review=t.facts.find((v:any)=>v.kind==='VERIFIED'&&v.id===eff.payload.reviewFactId&&v.factHash===eff.payload.reviewFactHash);
  ensure(review&&(t.record.kind==='UNILATERAL'&&eff.payload.basis==='VERIFIED_GROUND_AND_NOTICE'||t.record.kind==='AGREED06'&&eff.payload.basis==='EARLIER_THREE_PARTY_AGREEMENT'),409,'SCENE_TERMINATION_SOURCE');
 }
 return {bookingId:b.id,orderId:b.orderId,customerId:b.customerId,caseId,exitFactId:exit.id,exitFactHash:exit.sourceHash,eligibilityHash:e.eligibilityHash,
  terminationId:t.record.id,terminationSourceHash:t.record.sourceHash,effectiveFactId:eff.id,effectiveFactHash:eff.factHash,effectiveAt:+eff.occurredAt};
}

export async function verifiedScenarioTermination(tx:any,booking:any){
 const c=await tx.luxuryFulfillmentCase.findUnique({where:{bookingId:booking.id},include:{facts:{orderBy:{revision:'asc'}}}});
 if(!c)return null;
 const facts=currentFacts(c.id,c.facts),end=facts.find(f=>f.kind==='TERMINATION_EXIT');
 if(!end)return null;
 ensure(c.orderId===booking.orderId&&c.customerId===booking.customerId&&c.revision===c.facts.length,409,'SCENE_TERMINATION_SOURCE');
 const source=await verifiedBasis(tx,booking,c.id,facts,end.sourceJson);
 ensure(Object.entries(source).every(([k,v])=>end.sourceJson[k]===v),409,'SCENE_TERMINATION_SOURCE');
 return {...source,factId:end.id,factHash:end.sourceHash};
}

export async function recordScenarioTermination(tx:any,actor:StaffActor,caseId:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=input.parse(raw),ctx=await lockCase(tx,caseId);
 return archiveCommand(tx,actor,caseId,'SCENE_TERMINATION_EXIT',i,async()=>{
  ensure(i.revision===ctx.record.revision,409,'REVISION_CONFLICT');
  ensure(!ctx.booking.closedAt&&!ctx.facts.some(f=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind)),409,'SCENE_TERMINATION_SOURCE');
  const {source,origin,remedy,assignment}=await terminationCommandSource(tx,ctx,i);
  const released=await releaseTerminalReturn(tx,ctx,actor.id,{...origin,termination:source},remedy.disposition);
  return appendCaseFact(tx,ctx,actor,'TERMINATION_EXIT',{...source,assignmentId:assignment.id,...released});
 });
}

async function terminationCommandSource(tx:any,ctx:any,i:Refs){
 const caseId=ctx.record.id;
 const source=await verifiedBasis(tx,ctx.booking,caseId,ctx.facts,i);
 const origin=await confirmedSource(tx,ctx.booking),remedy=await readSignedRemedyChanges(tx,ctx.booking,origin.quote,Date.now());
 ensure(remedy.disposition==='RESTORE_MAINCAR'&&!remedy.stops.length,409,'SCENE_TERMINATION_SOURCE');
 const started=ctx.order.currentAssignmentId?null:await startedSceneReturn(tx,ctx);
 const assignment=started?.a??await tx.vehicleAssignment.findFirst({where:{id:ctx.order.currentAssignmentId??'',orderId:ctx.order.id,customerId:ctx.booking.customerId,changeId:origin.out.id,status:'ACTIVE',vehicleId:origin.out.targetVehicleId}});
 ensure(assignment&&ctx.order.vehicleId===assignment.vehicleId,409,'SCENE_TERMINATION_CUSTODY');
 const unknown=await tx.compensationPayout.count({where:{orderId:source.orderId,customerId:source.customerId,status:{in:['RECORDED','UNKNOWN']}}});
 const refunds=await tx.refund.count({where:{customerId:source.customerId,payment:{bill:{orderId:source.orderId}},OR:[{status:'PROCESSING'},{status:'PENDING_APPROVAL',dispatchedAt:{not:null}}]}});
 ensure(!unknown&&!refunds,409,'SCENE_TERMINATION_FUNDS_PENDING');
 return {source,origin,remedy,assignment};
}

export async function scenarioTerminationAction(tx:any,ctx:any){
 const exit=ctx.facts.find((f:CaseFact)=>f.kind==='EXIT_REQUESTED');
 if(!exit||ctx.booking.closedAt||ctx.facts.some((f:CaseFact)=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind)))return null;
 const t=await tx.orderTermination.findFirst({where:{orderId:ctx.order.id,customerId:ctx.booking.customerId},orderBy:{version:'desc'}});
 if(!t)return null;
 const chain=await readTermination(tx,t.id),eff=chain.facts.find((f:any)=>f.kind==='EFFECTIVE');
 if(!eff)return null;
 const refs={exitFactHash:exit.sourceHash,terminationId:t.id,effectiveFactHash:eff.factHash};
 const {origin,remedy}=await terminationCommandSource(tx,ctx,refs);
 await inspectTerminalReturn(tx,ctx,origin,remedy.disposition);
 return refs;
}
