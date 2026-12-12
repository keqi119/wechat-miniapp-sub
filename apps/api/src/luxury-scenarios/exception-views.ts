import {HttpException} from '@nestjs/common';
import {readSettlementRecovery} from './settlement-amounts-backend';
import {requireResolvedSceneSigning} from './exception-evidence';
import {hasRestorationChoice} from './exception-amendments';
import {assembleException} from './exception-facts';
import {ensure} from '../common/errors';
import {luxuryAppId,requireBusinessKind} from '../business-scope/policy';
import {requireOrderScope} from '../business-scope/repository';
import type {CustomerBusinessScope} from '../business-scope/types';
import {currentFacts,type CaseFact} from './exception-facts';

export async function lockExceptionBooking(tx:any,bookingId:string,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const found=await tx.luxuryScenarioBooking.findFirst({where:{id:bookingId,...(scope?{customerId:scope.customerId}:{})}});
 ensure(found,404,'NOT_FOUND');
 await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${found.orderId} FOR UPDATE`;
 const order=scope?await requireOrderScope(tx,scope,found.orderId):await tx.order.findUnique({where:{id:found.orderId}});
 ensure(order?.originAppId===luxuryAppId&&order.businessKind==='LUXURY_MAINCAR'&&order.customerId===found.customerId,404,'NOT_FOUND');
 await tx.$queryRaw`SELECT id FROM "LuxuryScenarioBooking" WHERE id=${bookingId} FOR UPDATE`;
 const booking=await tx.luxuryScenarioBooking.findUniqueOrThrow({where:{id:bookingId}});return {order,booking};
}
export async function lockCase(tx:any,id:string,scope?:CustomerBusinessScope){
 const c=await tx.luxuryFulfillmentCase.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
 ensure(c,404,'NOT_FOUND');
 const parent=await lockExceptionBooking(tx,c.bookingId,scope);
 ensure(c.orderId===parent.order.id&&c.customerId===parent.booking.customerId,409,'EXCEPTION_SOURCE_CHANGED');
 await tx.$queryRaw`SELECT id FROM "LuxuryFulfillmentCase" WHERE id=${id} FOR UPDATE`;
 const record=await tx.luxuryFulfillmentCase.findUniqueOrThrow({where:{id}});
 const history:CaseFact[]=await tx.luxuryExceptionFact.findMany({where:{caseId:id},orderBy:{revision:'asc'}});
 ensure(history.length===record.revision,409,'EXCEPTION_SOURCE_CHANGED');return {...parent,record,facts:currentFacts(id,history)};
}
export function settlementDto(row:any){
 return {availableActions:[] as string[],blockers:[] as {code:string;message:string}[],recovery:row.recoveryAcceptanceJson??null,id:row.id,caseId:row.caseId,status:row.status,revision:row.revision,factRevision:row.factRevision,sourceHash:row.sourceHash,calculation:row.calculationJson,customerResponse:row.customerResponse??null,disputedLineKeys:row.disputedLineKeys??[],reviewedAt:row.reviewedAt??null,confirmedAt:row.confirmedAt??null,executedAt:row.executedAt??null};
}
export async function caseDto(tx:any,id:string,scope?:CustomerBusinessScope,staff?:{id:string;role:string}){
 const ctx=await lockCase(tx,id,scope);
 const rows=await tx.luxurySettlement.findMany({where:{caseId:id,...(scope?{status:{in:['REVIEWED','CUSTOMER_CONFIRMED','EXECUTED']}}:{})},orderBy:{createdAt:'asc'}});
 const ended=ctx.facts.some(f=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind));
 const now=Date.now(),open=!ctx.booking.closedAt&&now<+ctx.booking.serviceEndAt&&!ended;
 const availableActions:string[]=[],blockers:{code:string;message:string}[]=[];
 let restorationOpen=false;
 try{restorationOpen=await hasRestorationChoice(tx,ctx,now);}
 catch(e){if(!(e instanceof HttpException))throw e;const error=(e.getResponse() as any).error;blockers.push({code:error.code,message:error.message});}
 const operator=staff&&['ADMIN','OPERATIONS'].includes(staff.role);
 let terminationCommand=null;
 if(operator){
  try{terminationCommand=await(await import('./termination-exit')).scenarioTerminationAction(tx,ctx);if(terminationCommand)availableActions.push('termination');}
  catch(e){if(!(e instanceof HttpException))throw e;const error=(e.getResponse() as any).error;blockers.push({code:error.code,message:error.message});}
  if(now>=+ctx.booking.endAt)availableActions.push('responsibilities','settlements');
  if(restorationOpen)availableActions.push('temporary-offers','ready-notices');
  if(open&&ctx.facts.some(f=>f.kind==='TEMPORARY_ACCEPTED'&&!ctx.facts.some(r=>r.kind==='TEMPORARY_DELIVERY'&&r.sourceJson.responseId===f.id)))availableActions.push('temporary-delivery');
  if(now>=+ctx.booking.serviceEndAt&&!ended){
   try{
    await requireResolvedSceneSigning(tx,ctx.booking);
    const source=await assembleException(tx,ctx,now);
    if(source.calculationJson.stopSource==='NATURAL_EXPIRY')availableActions.push('natural-expiry');
   }catch(e){if(!(e instanceof HttpException))throw e;const error=(e.getResponse() as any).error;blockers.push({code:error.code,message:error.message});}
  }
 }
 const actionsFor=(f:CaseFact)=>{
  if(!scope||!restorationOpen)return [];
  if(f.kind==='READY_NOTICE'&&!ctx.facts.some(r=>r.kind==='CUSTOMER_DEFERRED'&&r.sourceJson.notice?.id===f.id))return ['defer-handover'];
  if(f.kind==='TEMPORARY_OFFER'&&!ctx.facts.some(r=>r.sourceJson.offerId===f.id&&['TEMPORARY_ACCEPTED','TEMPORARY_DECLINED'].includes(r.kind)))return ['temporary-response'];
  return [];
 };
 const settlements=[];
 for(const row of rows){
  const dto=settlementDto(row);
  if(scope||staff&&['FINANCE','ADMIN'].includes(staff.role)){
   try{
    if(!scope&&staff&&row.status==='PROPOSED'){
     const {assertIndependentStaffReview}=await import('../partners/capabilities');await assertIndependentStaffReview(tx,staff.id,[row.createdBy]);
     const {requireCurrentSettlementSource}=await import('./exception-service');await requireCurrentSettlementSource(tx,ctx,row);dto.availableActions.push('review');
    }
    if(scope&&row.status==='REVIEWED'&&!row.customerRespondedAt){
     const {requireCurrentSettlementSource}=await import('./exception-service');await requireCurrentSettlementSource(tx,ctx,row);
     dto.recovery=await readSettlementRecovery(tx,row);dto.availableActions.push('recovery-preview','respond');
    }
    if(scope&&row.calculationJson.qualifiesForExit&&!ctx.facts.some(f=>f.kind==='EXIT_REQUESTED')&&open){
     await requireResolvedSceneSigning(tx,ctx.booking);
     if((await assembleException(tx,ctx,now)).calculationJson.qualifiesForExit)dto.availableActions.push('exit-request');
    }
   }catch(e){if(!(e instanceof HttpException))throw e;const error=(e.getResponse() as any).error;dto.blockers.push({code:error.code,message:error.message});}
  }
  settlements.push(dto);availableActions.push(...dto.availableActions);blockers.push(...dto.blockers);
 }
 availableActions.push(...ctx.facts.flatMap(actionsFor));
 return {terminationCommand,availableActions:[...new Set(availableActions)],blockers,id,bookingId:ctx.booking.id,revision:ctx.record.revision,orderId:ctx.order.id,facts:ctx.facts.map(f=>({availableActions:actionsFor(f),id:f.id,kind:f.kind,sourceHash:f.sourceHash,revision:f.revision,...(scope?publicFact(f):{source:f.sourceJson})})),settlements};
}
function publicFact(f:CaseFact){
 const s=f.sourceJson;
 switch(f.kind){
  case 'TEMPORARY_OFFER':return {vehicleId:s.vehicleId,offerVersionId:s.offerVersionId,monthlyFen:s.monthlyFen,title:s.title};
  case 'READY_NOTICE':return {vehicleId:s.vehicleId,place:s.place,notifiedAt:s.notifiedAt,notificationId:s.notificationId};
  case 'CUSTOMER_DEFERRED':return {startAt:s.startAt,endAt:s.endAt,noticeId:s.notice.id};
  case 'RESPONSIBILITY':return {responsibility:s.kind,startAt:s.startAt,endAt:s.endAt};
  case 'TERMINATION_EXIT':return {effectiveAt:s.effectiveAt,terminationId:s.terminationId};
  case 'NATURAL_EXPIRY':return {effectiveAt:s.effectiveAt};
  case 'EXIT_REQUESTED':return {settlementId:s.settlementId};
  default:return {offerId:s.offerId};
 }
}
