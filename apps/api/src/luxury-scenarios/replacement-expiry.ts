import type {Prisma} from '@prisma/client';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {commandInput} from '../luxury-maincar/types';
import {archiveCommand} from '../offline-documents/command';
import {sceneServiceEndAt,readSceneServiceSource as readServiceStage} from './service-source';
import {lockExceptionBooking} from './exception-views';
import {requireNoEffectiveExtension} from './natural-expiry';
import {requireScenarioAgreement} from './contracts';
import {requireReplacementTerminationResolved} from './replacement-termination-signing';
import {replacementWorkOrderProof} from './replacement-work-order-proof';
import {readScenarioLegFunding} from './finance';
import {requireScenarioLegSource} from './source';
import {startedSceneReturn,inspectTerminalReturn,releaseTerminalReturn} from './terminal-return';

const action='SCENE_REPLACEMENT_NATURAL_EXPIRY',resourceType='LuxuryScenarioBooking';
async function origin(tx:any,order:any,b:any,ret:any){
 ensure(b.reason==='PROVIDER_REPLACEMENT'&&b.workOrderId&&order.businessKind==='LUXURY_MAINCAR'&&order.id===b.orderId&&order.customerId===b.customerId&&ret.scenarioId===b.id,409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 ensure(Date.now()>=+b.serviceEndAt,409,'SCENE_EXPIRY_NOT_DUE','订阅服务期尚未届满');
 const returning=await requireScenarioLegSource(tx,ret.id),out=await requireScenarioLegSource(tx,returning.outbound.changeId);
 const {q,s}=out;
 ensure(out.booking.id===b.id&&s.reason===b.reason&&out.change.status==='APPLIED'&&out.change.leg==='OUTBOUND'&&s.termsSourceId===b.termsSourceId&&s.price.serviceEndAt===+b.serviceEndAt,409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 const legal=await requireScenarioAgreement(tx,out),returned=await requireScenarioAgreement(tx,returning);
 await readScenarioLegFunding(tx,out.change.id);
 const w=await tx.assetWorkOrder.findUniqueOrThrow({where:{id:b.workOrderId},include:{sourceServiceRequest:true}});
 const workOrder=replacementWorkOrderProof(w,order,s.workOrder);
 const {stage,snapshot}=await readServiceStage(tx,order,b.termsSourceId);
 ensure(stage.orderId===order.id&&stage.customerId===order.customerId&&['ACTIVE','ENDED','RETURNED'].includes(stage.status)&&stage.snapshotHash===s.termsSourceHash&&sceneServiceEndAt(snapshot)===+b.serviceEndAt,409,'SCENE_EXPIRY_SOURCE');
 ensure(Number.isSafeInteger(stage.sequence)&&stage.sequence>0,409,'SCENE_EXPIRY_SOURCE');
 await requireNoEffectiveExtension(tx,order,{orderId:order.id,customerId:order.customerId,sequence:stage.sequence});
 const basis={schema:'LUXURY_REPLACEMENT_EXPIRY_V1',bookingId:b.id,orderId:order.id,customerId:b.customerId,workOrder,effectiveAt:+b.serviceEndAt,stageId:stage.id,stageHash:stage.snapshotHash,originalContractId:out.change.originalContractId,originalArchiveVersionId:out.change.originalArchiveVersionId,outboundChangeId:out.change.id,outboundQuoteId:q.id,outboundQuoteHash:q.commercialHash,outboundContractId:legal.contractId,outboundArchiveVersionId:legal.archiveVersionId,returnChangeId:ret.id,returnQuoteId:returning.q.id,returnQuoteHash:returning.q.commercialHash,returnArchiveVersionId:returned.archiveVersionId,amendmentProof:returning.s.amendmentProof??null};
 return {basis,origin:{out:out.change,quote:q,s}};
}
async function requireClearTermination(tx:Prisma.TransactionClient,orderId:string,customerId:string){
 const terminations=await tx.orderTermination.findMany({where:{orderId,customerId},select:{id:true}});
 if(!terminations.length)return;
 const {readTermination}=await import('../orders/termination');
 for(const termination of terminations){
  const signed=await readTermination(tx,termination.id);
  ensure(!signed.facts.some((fact:any)=>fact.kind==='EFFECTIVE'),409,'SCENE_TERMINATION_SOURCE');
  await requireReplacementTerminationResolved(tx,signed.record);
 }
}
async function pendingReplacement(tx:Prisma.TransactionClient,ctx:any){
 const {order,booking:b}=ctx;
 ensure(b.reason==='PROVIDER_REPLACEMENT'&&!b.closedAt&&order.status==='ACTIVE',409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 ensure(Date.now()>=+b.serviceEndAt,409,'SCENE_EXPIRY_NOT_DUE','订阅服务期尚未届满');
 const started=await startedSceneReturn(tx,ctx);
 ensure(started,409,'SCENE_TERMINAL_CUSTODY','请先核对返程实物接收事实');
 const checked=await origin(tx,order,b,started.ret);
 await requireClearTermination(tx,order.id,b.customerId);
 const funding=await readScenarioLegFunding(tx,started.ret.id);ensure(funding.ready,409,'SCENE_FINANCE_SOURCE_REQUIRED');
 return checked;
}
export async function replacementExpiryActions(tx:any,b:any,ret:any){
 const result={adminAvailableActions:[] as string[],adminBlockers:[] as {code:string;message:string}[]};
 if(b.reason!=='PROVIDER_REPLACEMENT'||b.closedAt||ret?.status!=='SWAP_RETURNED')return result;
 try{
  const ctx={booking:b,order:await tx.order.findUniqueOrThrow({where:{id:b.orderId}})},checked=await pendingReplacement(tx,ctx);
  await inspectTerminalReturn(tx,ctx,checked.origin,'RESTORE_MAINCAR');
  result.adminAvailableActions.push('replacement-expiry');
 }catch(e){
  if(!(e instanceof HttpException)||e.getStatus()!==409)throw e;
  const {code,message}=(e.getResponse() as any).error;result.adminBlockers.push({code,message});
 }
 return result;
}
export async function recordReplacementExpiry(tx:any,actor:StaffActor,id:string,raw:unknown){
 await requireCurrentStaff(tx,actor,'luxury',true);
 const i=commandInput.parse(raw),ctx=await lockExceptionBooking(tx,id);
 return archiveCommand(tx,actor,'scene:'+id,action,i,async()=>{
  ensure(i.revision===ctx.booking.revision,409,'REVISION_CONFLICT');
  const checked=await pendingReplacement(tx,ctx);
  const released=await releaseTerminalReturn(tx,ctx,actor.id,checked.origin,'RESTORE_MAINCAR');
  ensure('terminalReceipt' in released,409,'SCENE_TERMINAL_CUSTODY');
  const source={...checked.basis,...released},sourceHash=canonicalHash(source);
  const row=await tx.auditLog.create({data:{actorId:actor.id,actorType:'ADMIN',action,resourceType,resourceId:id,data:{source,sourceHash}}});
  const booking=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id}});
  return {bookingId:id,closedAt:booking.closedAt,terminalFactId:row.id,terminalFactHash:sourceHash,terminalReceipt:source.terminalReceipt};
 });
}
export async function readReplacementExpiry(tx:any,order:any,b:any,ret:any,pin:any){
 const rows=await tx.auditLog.findMany({where:{action,resourceType,resourceId:b.id},take:2});
 const entry=rows[0],source=entry?.data?.source;
 ensure(b.closedAt&&rows.length===1&&entry.actorType==='ADMIN'&&entry.actorId&&source&&canonicalHash(source)===entry.data.sourceHash,409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 await requireClearTermination(tx,order.id,b.customerId);
 const checked=await origin(tx,order,b,ret),{terminalReceipt,releasedHoldIds,cancelledTaskIds,...basis}=source;
 ensure(canonicalHash(basis)===canonicalHash(checked.basis)&&canonicalHash(terminalReceipt)===canonicalHash(pin)&&Array.isArray(releasedHoldIds)&&releasedHoldIds.length===1&&Array.isArray(cancelledTaskIds),409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 const hold=await tx.vehicleHold.findFirst({where:{id:releasedHoldIds[0],kind:'LUXURY_SCENE',capacityRole:'RETURN',scenarioId:b.id,orderId:order.id,vehicleId:ret.targetVehicleId,quoteId:ret.activeQuoteId,changeId:ret.id,status:'RELEASED'}});
 ensure(hold?.releasedAt&&await tx.fieldHandoverTask.count({where:{id:{in:cancelledTaskIds},orderId:order.id,changeId:ret.id,quoteId:ret.activeQuoteId,type:'SWAP_DELIVERY',status:'CANCELLED'}})===cancelledTaskIds.length,409,'SCENE_REPLACEMENT_EXPIRY_SOURCE');
 return {factId:entry.id,sourceHash:entry.data.sourceHash};
}
