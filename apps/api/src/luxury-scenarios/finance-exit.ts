import {unperformedBillSource} from './finance-unperformed';
import {isMonthlyMainCar,monthlyBillingPolicy} from '../luxury-subscription/monthly-policy';
import {quarterlyUsageView} from '../usage/quarterly';
import {resolveUsagePricing} from '../usage/pricing';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {luxuryAppId} from '../business-scope/policy';
import {exitAmountSource} from '../orders/termination-amount-source';
import {terminationSource,terminationCustody} from '../orders/termination-source';
import {readTermination} from '../orders/termination';
import {cancellation04Money} from '../orders/cancellation04-source';
import {remainingRentCents} from '../service-calendar/rules';
import {archiveCommand} from '../offline-documents/command';
import {requireCurrentStaff} from '../auth/staff-session';
import {refundStaff} from '../billing/refund-execution';
import {readBillBalance,billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {reduceServiceBill} from '../billing/adjustments';
import {depositDeadline} from './deadlines';
import {currentFacts,confirmedSource} from './exception-facts';
import {lockCase} from './exception-views';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {audit} from '../common/data';
import {HttpException} from '@nestjs/common';

/** Clears only sourced scene responsibility, after the agreed disposition has
 * actually been performed. Other return responsibilities stay with operations. */
export async function recheckSegmentResponsibilities(tx:any,orderId:string,actorId:string){
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});if(!isSegmentedMainCar(order))return {clearedSegmentIds:[]};
 const segments=await tx.luxuryServiceSegment.findMany({where:{orderId,customerId:order.customerId,status:'RETURNED',responsibilitySettlementRequired:true}}),clearedSegmentIds:string[]=[];
 for(const segment of segments){
  const bookings=await tx.luxuryScenarioBooking.findMany({where:{orderId,customerId:order.customerId,termsSourceId:segment.id}});if(!bookings.length)continue;
  const finalHandover=segment.returnHandoverId?await tx.handover.findUnique({where:{id:segment.returnHandoverId}}):null;
  if(finalHandover?.type==='RETURN'&&['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(finalHandover.segmentReturnReason)&&!bookings.some((b:any)=>b.finalHandoverId===finalHandover.id))continue;
  const sources:any[]=[];let blocked=false,hasDisposition=false;
  for(const booking of bookings){
   if(!booking.closedAt){blocked=true;break;}
   const early=await tx.luxurySceneEarlyReturnSettlement.findUnique({where:{bookingId:booking.id}}),actual=await tx.auditLog.findFirst({where:{action:'SCENE_SEGMENT_FINAL_RETURN',resourceType:'luxury-scenarios',resourceId:booking.id}});
   if(actual?.data?.source?.actualReturnAt<+booking.endAt&&booking.reason==='CUSTOMER_SCENE'){
    if(!early||early.status!=='EXECUTED'||!early.customerConfirmedAt||!early.reviewedAt||early.sourceHash!==canonicalHash(early.source)||early.source.physicalHash!==actual.data.sourceHash){blocked=true;break;}
    sources.push({earlyReturnSettlementId:early.id,sourceHash:early.sourceHash});hasDisposition=true;
   }
   const c=await tx.luxuryFulfillmentCase.findUnique({where:{bookingId:booking.id}});if(!c)continue;
   const facts=currentFacts(c.id,await tx.luxuryExceptionFact.findMany({where:{caseId:c.id},orderBy:{revision:'asc'}})),responsibility=facts.filter(f=>f.kind==='RESPONSIBILITY');if(!responsibility.length)continue;
   const latest=await tx.luxurySettlement.findFirst({where:{caseId:c.id,status:{not:'INVALIDATED'}},orderBy:{createdAt:'desc'}});
   if(!latest||latest.status!=='EXECUTED'||!latest.confirmedAt||!latest.reviewedAt||latest.disputedLineKeys.length||!latest.calculationJson.stopSource||responsibility.some(f=>!(latest.sourceJson.factSources??[]).some((x:any)=>x.id===f.id&&x.hash===f.sourceHash))){blocked=true;break;}
   sources.push({settlementId:latest.id,sourceHash:latest.sourceHash,facts:responsibility.map(f=>({id:f.id,sourceHash:f.sourceHash}))});hasDisposition=true;
  }
  if(blocked||!hasDisposition)continue;
  const bills=await tx.bill.findMany({where:{orderId,customerId:order.customerId,status:{not:'VOID'}},include:billBalanceInclude});
  if(bills.some((b:any)=>{const v=balanceFromBill(b);return !['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(b.type)&&(v.payableAmount||v.cashRefundDueAmount)||b.payments.some((p:any)=>p.reconciliationRequired||['CREATING','PENDING'].includes(p.status));}))continue;
  const payouts=await tx.compensationPayout.findMany({where:{orderId,customerId:order.customerId}});
  if(payouts.some((p:any)=>p.amount>p.cancelledAmount&&(p.status!=='CONFIRMED'||!p.paidAt||!p.receiptKey||!p.reviewedBy)))continue;
  const refunds=await(await import('../billing/refund-obligations')).refundObligationReadiness(tx,orderId);if(refunds.items.some((v:any)=>v.remainingAmount||v.requiresRefundSourceReview))continue;
  await tx.luxuryServiceSegment.update({where:{id:segment.id},data:{responsibilitySettlementRequired:false,revision:{increment:1}}});
  await audit(tx,actorId,'SEGMENT_RESPONSIBILITY_SETTLED','orders',orderId,{segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,chargedMonths:segment.chargedMonths,sources,refunds:refunds.items.map((v:any)=>({id:v.id,sourceHash:v.sourceHash,completedAmount:v.completedAmount}))});clearedSegmentIds.push(segment.id);
 }
 if(clearedSegmentIds.length)await tx.luxurySubscription.update({where:{orderId},data:{revision:{increment:1}}});
 return {clearedSegmentIds};
}
export async function segmentedExitFacts(tx:any,order:any){
 const {subscriptionSource}=await import('../luxury-subscription/read'),{subscriptionMoneyFacts}=await import('../luxury-subscription/finance'),{subscription:s}=await subscriptionSource(tx,order.id),money=await subscriptionMoneyFacts(tx,s),blockers=[...money.blockers];
 const final=await tx.luxurySubscriptionSettlement.findFirst({where:{subscriptionId:s.id,status:'EXECUTED',terminalKey:s.id}});
 let acceptedAt:Date|null=null;
 if(!final||!s.closedAt||final.sourceHash!==canonicalHash(final.source))blockers.push('SUBSCRIPTION_FINAL_SETTLEMENT_REQUIRED');
 else try{acceptedAt=await(await import('../luxury-subscription/finance-settlement')).requireSettlementAcceptance(tx,final);}
 catch(error){if(!(error instanceof HttpException)||![403,409].includes(error.getStatus()))throw error;blockers.push('SUBSCRIPTION_FINAL_SETTLEMENT_REQUIRED');}
 if(order.currentAssignmentId||await tx.luxuryServiceSegment.count({where:{subscriptionId:s.id,OR:[{responsibilitySettlementRequired:true},{status:{in:['REQUESTED','CONFIRMED','CANCEL_REQUESTED','ACTIVE']}}]}}))blockers.push('SUBSCRIPTION_RETURN_OR_RESPONSIBILITY_REQUIRED');
 if(await tx.usagePeriod.count({where:{orderId:order.id,status:{notIn:['SETTLED','CANCELLED']}}}))blockers.push('LUXURY_USAGE_UNSETTLED');
 if(money.debts.length)blockers.push('LUXURY_BILL_UNSETTLED');
 if(money.depositAvailableAmount)blockers.push('LUXURY_REFUND_DUE');
 return {depositCash:money.depositAvailableAmount,depositDeadline:final?{...((await import('./deadlines')).settlementDeadline(acceptedAt,7)),triggerAt:acceptedAt}:null,sourceHash:final?.sourceHash??null,amountConfirmation:final?{id:final.id,confirmedAt:acceptedAt}:null,blockers:[...new Set(blockers)]};
}

export function verifiedLuxuryOrder(order:any){
 if(order.businessKind!=='LUXURY_MAINCAR'||order.originAppId!==luxuryAppId||order.contractMode!=='ELECTRONIC')return false;
 const snapshot=assertMainCarSnapshot(order.finalPlanSnapshot.mainCarSnapshot);
 ensure(snapshot.snapshotHash===order.finalPlanSnapshot.mainCarSnapshot.snapshotHash,409,'MAINCAR_SOURCE_CHANGED');
 return true;
}
export async function monthlyExitFreeze(tx:any,bill:any){
 if(bill.type!=='SUBSCRIPTION')return null;
 const facts=await tx.luxuryExceptionFact.findMany({where:{fulfillmentCase:{orderId:bill.orderId},kind:'EXIT_REQUESTED'},include:{fulfillmentCase:{include:{booking:true}}},orderBy:{id:'asc'}});
 if(!facts.length)return null;
 if(bill.luxurySegmentId){
  const order=await tx.order.findUnique({where:{id:bill.orderId}});
  if(isMonthlyMainCar(order)){
   const {subscriptionSource}=await import('../luxury-subscription/read'),{monthlyExitStart}=await import('../luxury-subscription/monthly-termination');
   const {subscription}=await subscriptionSource(tx,order.id);
   ensure(bill.customerId===subscription.customerId,409,'EXIT_REQUEST_SOURCE');
   for(const f of facts){
    const segmentId=f.fulfillmentCase.booking?.termsSourceId;
    ensure(segmentId&&f.fulfillmentCase.customerId===bill.customerId&&f.actorId===bill.customerId&&
     f.sourceJson.eligibilityHash===canonicalHash(f.sourceJson.eligibilitySource),409,'EXIT_REQUEST_SOURCE');
    const segment=await tx.luxuryServiceSegment.findUnique({where:{id:segmentId}});
    const start=await monthlyExitStart(tx,subscription,segment,bill);
    if(start!==null&&start>=f.sourceJson.requestedAt)return {exitFactId:f.id,exitFactHash:f.sourceHash,periodStartAt:start,requestedAt:f.sourceJson.requestedAt};
   }
   return null;
  }
 }
 const period=await tx.usagePeriod.findFirst({where:{orderId:bill.orderId,sequence:bill.sequence}});
 ensure(period,409,'EXIT_REQUEST_SOURCE');
 const start=+period.startDate-8*3600000;
 for(const f of facts){
  if(bill.luxurySegmentId&&f.fulfillmentCase.booking?.termsSourceId!==bill.luxurySegmentId)continue;
  ensure(f.fulfillmentCase.customerId===bill.customerId&&f.actorId===bill.customerId&&f.sourceJson.eligibilityHash===canonicalHash(f.sourceJson.eligibilitySource),409,'EXIT_REQUEST_SOURCE');
  if(start>=f.sourceJson.requestedAt)return {exitFactId:f.id,exitFactHash:f.sourceHash,periodStartAt:start,requestedAt:f.sourceJson.requestedAt};
 }
 return null;
}
export async function guardUnperformedMonthly(tx:any,bill:any){
 if(bill.type!=='SUBSCRIPTION')return;
 const order=await tx.order.findUnique({where:{id:bill.orderId},select:{businessKind:true}});
 if(order?.businessKind!=='LUXURY_MAINCAR')return;
 ensure(!await monthlyExitFreeze(tx,bill),409,'UNPERFORMED_BILLING_STOPPED','未履行服务期的收费已暂停');
}
async function actualExitStatement(tx:any,ctx:any){
  const source=await terminationSource(tx,ctx.order.id),t=await tx.orderTermination.findFirst({where:{orderId:ctx.order.id},orderBy:{version:'desc'}});
  const chain=t?await readTermination(tx,t.id):null,custody=await terminationCustody(tx,ctx.order);
  const statement=await exitAmountSource(tx,source,chain,custody,await cancellation04Money(tx,ctx.order.id));
 return {statement,custody};
}
export async function unperformedAction(tx:any,ctx:any,row:any){
 if(row.status!=='EXECUTED')return null;
 const exit=ctx.facts.find((f:any)=>f.kind==='EXIT_REQUESTED');
 if(!exit||await tx.luxurySettlementLine.count({where:{settlement:{caseId:row.caseId},kind:'UNPERFORMED_SERVICE_REDUCTION'}}))return null;
 const {statement,custody}=await actualExitStatement(tx,ctx);
 if(statement?.terminationId&&!(await(await import('./termination-exit')).verifiedScenarioTermination(tx,ctx.booking)))return null;
 if(!statement?.confirmation||statement.scenario!=='ACTUAL_RETURN'||statement.responses?.openObjection||!custody)return null;
 return {exitFactHash:exit.sourceHash,exitAmountHash:statement.hash};
}
export async function executeUnperformed(tx:any,actor:any,id:string,raw:unknown){
 const i=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),exitFactHash:z.string().regex(/^[a-f0-9]{64}$/),exitAmountHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:z.string().min(8).max(128)}).strict().parse(raw);
 await requireCurrentStaff(tx,actor,'luxury-settlements',true);await refundStaff(tx,actor);
 const ref=await tx.luxurySettlement.findUniqueOrThrow({where:{id}}),ctx=await lockCase(tx,ref.caseId);
 return archiveCommand(tx,actor,id,'UNPERFORMED_SERVICE_REDUCTION',i,async()=>{
  const row=await tx.luxurySettlement.findUniqueOrThrow({where:{id}});
  ensure(row.status==='EXECUTED'&&row.revision===i.revision&&row.sourceHash===i.sourceHash,409,'SETTLEMENT_SOURCE_CHANGED');
  const exit=ctx.facts.find(f=>f.kind==='EXIT_REQUESTED'&&f.sourceHash===i.exitFactHash);
  ensure(exit&&exit.sourceJson.eligibilityHash===canonicalHash(exit.sourceJson.eligibilitySource)&&exit.sourceJson.remedies.includes('REFUND_UNPERFORMED_PREPAYMENT'),409,'EXIT_REQUEST_SOURCE');
  const entitlement=await tx.luxurySettlement.findFirst({where:{id:exit.sourceJson.settlementId,caseId:row.caseId,sourceHash:exit.sourceJson.settlementHash}});
  ensure(entitlement?.calculationJson.qualifiesForExit,409,'EXIT_REQUEST_SOURCE');
  const {statement,custody}=await actualExitStatement(tx,ctx);
  ensure(statement?.confirmation&&statement.hash===i.exitAmountHash&&statement.scenario==='ACTUAL_RETURN'&&!statement.responses?.openObjection&&custody,409,'EXIT_AMOUNT_CONFIRMATION_REQUIRED');
  if(statement.terminationId){const end=await(await import('./termination-exit')).verifiedScenarioTermination(tx,ctx.booking);ensure(end?.terminationId===statement.terminationId&&end?.exitFactHash===i.exitFactHash&&!statement.amounts.compensationAmount,409,'SCENE_TERMINATION_SOURCE');}
  const {s}=await confirmedSource(tx,ctx.booking),scope={orderId:row.orderId,customerId:row.customerId};
  for(const p of statement.periods){
   const unused=p.billingPolicy===monthlyBillingPolicy?p.unusedAmount:
    remainingRentCents([{index:p.sequence,startDay:p.startDate,endDayExclusive:p.endDate}],[p.amount],new Date(statement.amounts.stopAt));
   if(!unused)continue;
   const b=await tx.bill.findFirstOrThrow({where:{...scope,type:'SUBSCRIPTION',sequence:p.sequence}});
   const allocation=await unperformedBillSource(tx,b,p,statement.amounts.stopAt,unused),amount=allocation.additionalReductionFen;
   const key=canonicalHash(['UNPERFORMED',exit.id,b.id]);
   const prior=await tx.luxurySettlementLine.findFirst({where:{...scope,lineKey:key,kind:'UNPERFORMED_SERVICE_REDUCTION'}});
   if(prior){ensure(prior.amount===amount&&prior.sourceJson?.exitAmountHash===statement.hash,409,'SETTLEMENT_CORRECTION_REQUIRED');continue;}
   ensure(b.amount===p.amount&&(!b.serviceStageId||b.serviceStageId===p.stageId),409,'EXIT_BILL_SOURCE');
   const before=await readBillBalance(tx,b.id);
   const newRefundDueFen=Math.max(0,before.netCashAppliedAmount-(before.effectiveReceivableAmount-amount))-before.cashRefundDueAmount;
   const line=await tx.luxurySettlementLine.create({data:{...scope,kind:'UNPERFORMED_SERVICE_REDUCTION',lineKey:key,settlementId:id,amount,sourceJson:{exitFactId:exit.id,exitFactHash:exit.sourceHash,allocation,balanceBefore:before,newRefundDueFen,exitAmountHash:statement.hash,stopAt:statement.amounts.stopAt,billId:b.id,periodSequence:p.sequence}}});
   if(amount)await reduceServiceBill(tx,{...row,confirmedAt:new Date(statement.confirmation.confirmedAt)},line,b.id,amount,s.mainOwnerId);
   const balance=await readBillBalance(tx,b.id);
   if(!balance.effectiveReceivableAmount&&['DRAFT','REVIEWED'].includes(b.status))await tx.bill.update({where:{id:b.id},data:{status:'VOID'}});
  }
  return {id,sourceHash:row.sourceHash,exitAmountHash:statement.hash};
 });
}
export async function luxuryExitFacts(tx:any,order:any,statement:any,custody:any){
 if(isSegmentedMainCar(order))return segmentedExitFacts(tx,order);
 const blockers=new Set<string>();
 if(!statement?.confirmation||!custody)blockers.add('EXIT_AMOUNT_CONFIRMATION_REQUIRED');
 if(statement?.responses?.openObjection||statement?.amounts.compensationAmount||statement?.occupancyClaim?.disputedAmount||statement?.occupancyClaim?.amount)blockers.add('EXIT_FINANCE_SOURCE_REVIEW_REQUIRED');
 const scope={orderId:order.id,customerId:order.customerId};
 const bills=await tx.bill.findMany({where:scope,include:billBalanceInclude}),at:number[]=[];
 const account=await tx.usageAccount.findFirst({where:scope});
 const periods=account?await tx.usagePeriod.findMany({where:{accountId:account.id},orderBy:{sequence:'asc'}}):[];
 const quarter=account?await quarterlyUsageView(tx,order,account,periods,resolveUsagePricing(order,account)):null;
 const live=periods.filter((p:any)=>p.status!=='CANCELLED');
 if(!live.length||live.some((p:any)=>p.status!=='SETTLED'||!p.settledAt)||!quarter?.settlement?.settledAt)blockers.add('LUXURY_USAGE_UNSETTLED');
 else at.push(+quarter.settlement.settledAt,...live.map((p:any)=>+p.settledAt));
 let depositCash=0;
 for(const b of bills){
  const bal=balanceFromBill(b),deposit=['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(b.type);
  if(deposit)depositCash+=bal.netCashAppliedAmount;
  if(!deposit&&b.status!=='VOID'&&(bal.payableAmount||bal.cashRefundDueAmount))blockers.add('LUXURY_BILL_UNSETTLED');
  if(b.payments.some((p:any)=>['CREATING','PENDING'].includes(p.status)||p.reconciliationRequired||p.refunds.some((r:any)=>['PROCESSING','PENDING_APPROVAL'].includes(r.status)&&!deposit)))blockers.add('LUXURY_FUNDS_REVIEW');
  if(!deposit)for(const p of b.payments){if(p.succeededAt)at.push(+p.succeededAt);for(const r of p.refunds)if(r.succeededAt)at.push(+r.succeededAt);}
 }
 for(const c of await tx.luxuryFulfillmentCase.findMany({where:scope})){
  const facts=currentFacts(c.id,await tx.luxuryExceptionFact.findMany({where:{caseId:c.id},orderBy:{revision:'asc'}}));
  const latest=await tx.luxurySettlement.findFirst({where:{caseId:c.id,status:{not:'INVALIDATED'}},orderBy:{createdAt:'desc'}});
  if(!latest||latest.status!=='EXECUTED'||latest.disputedLineKeys.length||!latest.calculationJson.stopSource||facts.some(f=>f.kind==='RESPONSIBILITY'&&!(latest.sourceJson.factSources??[]).some((s:any)=>s.id===f.id&&s.hash===f.sourceHash)))blockers.add('LUXURY_SETTLEMENT_REQUIRED');
  if(latest?.executedAt)at.push(+latest.executedAt);
 }
 for(const p of await tx.compensationPayout.findMany({where:scope})){
  if(p.status==='CANCELLED'&&p.amount===p.cancelledAmount)continue;
  if(p.status!=='CONFIRMED'||!p.paidAt||!p.receiptKey||!p.reviewedBy)blockers.add('LUXURY_PAYOUT_DUE');else at.push(+p.paidAt);
 }
 const endAt=statement?.effectiveAt?new Date(statement.effectiveAt):null;
 if(statement?.confirmation)at.push(+new Date(statement.confirmation.confirmedAt));
 const deadline=depositDeadline(endAt,custody?.receivedAt??null,blockers.size||!at.length?null:new Date(Math.max(...at)));
 return {depositCash,depositDeadline:deadline,blockers:[...blockers]};
}
