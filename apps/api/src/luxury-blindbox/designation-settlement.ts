import type {Prisma} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {refundCashState} from '../billing/refund-proof';
import {dueWorkingDay} from '../billing/working-days';
import {assertOfferHolds,designationHoldKind} from './designation-offer-state';
import {lockOfferVehicles,releaseHeldOffer} from './designation-offer-release';
import {checkedObligations,issueDesignationRefund} from './designation-refunds';
import {assessUsage,type PerformanceInput} from './designation-performance';
import {readDesignationLate} from './designation-late';
import {performanceFor} from './designation-performance-source';
import {canReplaceAssessment,measureCancellation,type AssessmentInput,type CustomerInput,type ReviewInput} from './designation-cancellation-policy';
import {checkEvidence,current,intact,settlementSource,type Fact,type Scope,type Settlement} from './designation-settlement-source';

type Tx=Prisma.TransactionClient;
type Command={kind:'REQUEST'|'OPINION';body:CustomerInput}|{kind:'ASSESS';body:AssessmentInput|PerformanceInput}|{kind:'REVIEW';body:ReviewInput};

async function cancelBooking(tx:Tx,v:Settlement,staff:string,now:Date){
 const {offer,d,f,s}=v;
 current(v.bookable&&offer.revision===1&&d.revision===1);
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{id:d.custodyId,orderId:d.orderId,
  customerId:d.customerId,returnedAt:null,assignmentId:f.prior.assignmentId,assignment:{status:'ACTIVE',endAt:null,
  order:{currentAssignmentId:f.prior.assignmentId}}}});
 current(custody&&f.prior.custodyId===custody.id);
 const legs=assertOfferHolds(offer,await tx.vehicleHold.findMany({where:{designationOfferId:offer.id}}));
 intact(legs.length===s.legs.length&&legs.every(l=>s.legs.some(x=>x.holdId===l.holdId&&x.vehicleId===l.stock.id&&x.role===l.role)));
 await lockOfferVehicles(tx,legs.map(l=>l.stock.id));
 for(const leg of legs){
  const released=await tx.vehicleHold.updateMany({where:{id:leg.holdId,kind:designationHoldKind,orderId:d.orderId,
   vehicleId:leg.stock.id,designationOfferId:offer.id,capacityRole:leg.role,status:'HELD',expiresAt:null},
   data:{releasedAt:now,status:'RELEASED'}});
  const freed=await tx.vehicle.updateMany({where:{id:leg.stock.id,holdId:leg.holdId,reservedOrderId:null},
   data:{holdId:null,revision:{increment:1}}});
  current(freed.count===1&&released.count===1);
 }
 const reason='交车前取消，费用请查看本次结算单';
 await tx.luxuryBlindBoxDesignationOffer.update({where:{id:offer.id,status:'CONFIRMED',revision:1},
  data:{status:'CANCELLED',revision:2,releasedBy:staff,releasedAt:now,releaseReason:reason}});
 await tx.luxuryBlindBoxDesignation.update({where:{id:d.id,status:'CONFIRMED',revision:1},
  data:{status:'CANCELLED',revision:2,closedBy:staff,closedAt:now,closeReason:reason}});
}
async function assess(tx:Tx,v:Settlement,actor:string,body:AssessmentInput|PerformanceInput,now:Date){
 current(v.unapplied===(body.cause==='UNAPPLIED')&&v.stage!=='REVIEW'&&!v.cash.hasConflict);
 const after=await performanceFor(tx,v,now);
 current(!!after===('handoverHash' in body));
 const value='handoverHash' in body?assessUsage(body,after!.facts,after!.quote,v.s.quoteHash,v.s.lines,v.p.amount):
  measureCancellation(body,v.s.lines,v.p.amount);
 if(v.approved)ensure(canReplaceAssessment(v.approved.measure,value),409,'BLIND_BOX_CANCELLATION_ADJUSTMENT',
  '已确认的应退金额不能减少。请核对各行新增退款或争议处理结果');
 const files=await checkEvidence(tx,actor,body);
 if(!v.latest&&!after){
  if(v.unapplied){
   current(v.p.reconciliationRequired);
   if(v.offer.status==='HELD'&&v.checkout.status==='REVIEW')
    await releaseHeldOffer(tx,v.offer,now,actor,'收款未确认预约，核实未交车并安排退款');
  }else await cancelBooking(tx,v,actor,now);
 }
 return {note:body.reason,files,assessment:body,...(after?{performance:after.facts}:{})};
}
async function review(tx:Tx,v:Settlement,actor:string,body:ReviewInput,now:Date){
 const last=v.latest;
 current(v.stage==='REVIEW'&&last?.fact.assessment&&body.sourceHash===last.event.sourceHash);
 await assertIndependentStaffReview(tx,actor,[last.event.actorId],'DUAL_APPROVAL');
 if(body.decision==='APPROVE'){
  const after=await performanceFor(tx,v,now);
  current(!v.cash.hasConflict&&(v.unapplied?v.p.reconciliationRequired:after?!!last.fact.performance:
   v.d.status==='CANCELLED'&&v.offer.status==='CANCELLED'));
  const files=await checkEvidence(tx,last.event.actorId,last.fact.assessment);
  intact(canonicalHash(files)===canonicalHash(last.fact.files));
 }
 const reduction={billId:v.bill.id,paymentId:v.p.id,customerId:v.p.customerId,orderId:v.bill.orderId,checkoutHash:v.checkout.sourceHash,
  amount:v.unapplied?0:last.measure!.refundFen};
 return {note:body.note,proposalHash:last.event.sourceHash,...(body.decision==='APPROVE'?{reduction}:{})};
}
export async function recordSettlement(tx:Tx,scope:Scope,actor:string,action:Command,now:Date){
 const actorType=action.kind==='REQUEST'||action.kind==='OPINION'?'CUSTOMER':'ADMIN';
 const {paymentId,orderId}=scope,{idempotencyKey}=action.body;
 const commandHash=canonicalHash({scope,action,actor,actorType});
 const v=await settlementSource(tx,scope);
 if(actorType==='CUSTOMER')ensure(v.p.customerId===actor,404,'NOT_FOUND');
 const where={actorType,actorId:actor,idempotencyKey};
 const replay=await tx.luxuryBlindBoxDesignationSettlement.findUnique({where:{actorType_actorId_idempotencyKey:where}});
 const result=(e:{id:string;revision:number;kind:string})=>({id:e.id,revision:e.revision,kind:e.kind});
 if(replay){
  ensure(replay.commandHash===commandHash,409,'IDEMPOTENCY_MISMATCH','请刷新后核对先前办理结果');
  return result(replay);
 }
 ensure(v.revision===action.body.revision,409,'BLIND_BOX_CANCELLATION_CHANGED','有新的结算记录，请刷新后核对');
 await checkedObligations(tx,v);
 const kind=action.kind==='REVIEW'?action.body.decision:action.kind,revision=v.revision+1;
 if(kind==='REQUEST')current(v.bookable&&v.stage==='BOOKED');
 if(kind==='OPINION')current(v.stage!=='BOOKED');
 const extra=action.kind==='ASSESS'?await assess(tx,v,actor,action.body,now):
  action.kind==='REVIEW'?await review(tx,v,actor,action.body,now):{note:action.body.note};
 const source:Fact={version:'B07-R4',kind,actor,revision,binding:v.binding,previous:v.history.at(-1)?.event.sourceHash??null,
  commandHash,at:now.toISOString(),...extra};
 const created=await tx.luxuryBlindBoxDesignationSettlement.create({data:{...where,kind,revision,orderId,paymentId,
  billId:v.p.billId,customerId:v.p.customerId,createdAt:now,commandHash,source,sourceHash:canonicalHash(source)}});
 if(kind==='APPROVE')await issueDesignationRefund(tx,await settlementSource(tx,scope));
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_'+kind,'luxury-blind-box-settlements',created.id,
  {orderId,revision,sourceHash:created.sourceHash},actorType);
 if(kind==='ASSESS'||kind==='APPROVE')await notify(tx,v.p.customerId,'指定换车结算进度',
  kind==='APPROVE'?'本次费用已复核，请在指定换车记录查看应退与到账情况。':'本次换车的费用明细和凭证已更新，可在指定换车记录查看并提出意见。',
  'bills',v.p.billId);
 return result(created);
}

async function view(tx:Tx,v:Settlement,staff:boolean){
 const {p,s,offer,stage,latest,history,revision,unapplied,cash}=v;
 const now=new Date(),usage=await performanceFor(tx,v,now),performance=usage?.summary;
 const late=usage?await readDesignationLate(tx,v,usage,now):null;
 const rows=await checkedObligations(tx,v);
 const authorizedFen=rows.reduce((a,r)=>a+r.amount,0);
 const obligations=rows.map(r=>{
  const state=refundCashState(r.refunds),due=dueWorkingDay(r.triggerAt,r.workingDays);
  return {amountFen:r.amount,confirmedAt:r.amountConfirmedAt.toISOString(),refundedFen:state.normalRefunded,
   dueAt:due.dueAt,...(staff?{id:r.id,refundIds:r.refunds.map(item=>item.id),availableFen:Math.max(0,r.amount-state.reserved)}:{})};
 });
 const events=history.map(({event:e,fact:a,measure})=>({
  revision:e.revision,kind:e.kind,note:a.note,at:a.at,...(a.proposalHash?{proposalHash:a.proposalHash}:{}),
  ...(measure&&a.assessment?{assessment:{...measure,sourceHash:e.sourceHash,cause:a.assessment.cause,basisId:'basisId' in a.assessment?a.assessment.basisId:a.performance!.returnId}}:{}),
 }));
 return {paymentId:p.id,billId:p.billId,offerId:offer.id,revision,transferStarted:!unapplied&&!!v.checkout.transfers.length,...(performance?{performance}:{}),...(late?{late}:{}),stage,unapplied,amountFen:p.amount,paidAt:p.succeededAt,
  reviewRequired:p.reconciliationRequired,startsAt:offer.startsAt,endsAt:offer.endsAt,lines:s.lines,events,obligations,
  canRequest:v.bookable&&stage==='BOOKED',canComment:stage!=='BOOKED',assessment:latest?events[latest.event.revision-1].assessment:null,
  canAssess:staff&&stage!=='REVIEW'&&(v.bookable||unapplied||!!latest||!!performance)&&!cash.hasConflict&&authorizedFen<p.amount,
  canReview:staff&&stage==='REVIEW',authorizedFen,refundedFen:cash.normalRefunded,
  pendingFen:p.refunds.filter(r=>r.status==='PENDING_APPROVAL'||r.status==='PROCESSING').reduce((n,r)=>n+r.amount,0)};
}
export async function financeSettlementScope(tx:Tx,paymentId:string){
 const checkout=await tx.luxuryBlindBoxDesignationCheckout.findFirst({where:{bill:{payments:{some:{id:paymentId,status:'SUCCEEDED'}}}},
  select:{orderId:true,offer:{select:{designationId:true}}}});
 ensure(checkout,404,'NOT_FOUND','未找到对应换车收款');
 return {orderId:checkout.orderId,designationId:checkout.offer.designationId,paymentId};
}
export async function readFinanceSettlement(tx:Tx,paymentId:string){
 const scope=await financeSettlementScope(tx,paymentId);
 const v=await settlementSource(tx,scope);
 return {...await view(tx,v,true),canAssess:false};
}
export async function readSettlements(tx:Tx,orderId:string,designationId:string,staff:boolean){
 const d=await tx.luxuryBlindBoxDesignation.findFirst({where:{id:designationId,orderId}});
 ensure(d,404,'NOT_FOUND');
 const payments=await tx.payment.findMany({where:{customerId:d.customerId,appId:d.appId,status:'SUCCEEDED',
  bill:{orderId,designationCheckout:{offer:{designationId}}}},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true}});
 const items=[];
 for(const {id:paymentId} of payments)items.push(await view(tx,await settlementSource(tx,{orderId,designationId,paymentId}),staff));
 return {orderId,designationId,items};
}
