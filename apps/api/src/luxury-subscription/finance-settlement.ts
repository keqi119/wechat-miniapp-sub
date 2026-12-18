import {isCurrentLuxuryCommercialPolicy} from '../luxury-maincar/segmented-policy';
import {isR4BreachOrder} from './customer-claims-policy';
import {breachClaimForSettlement,legalResolutionInput} from './customer-claims';
import {readCompletedSegmentCustody} from './scene-return';
import {evidence04,verifyEvidence04} from '../orders/cancellation04-source';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {isMonthlyMainCar,monthlyMaturitySettlement,prepaidMonthMs} from './monthly-policy';
import {previewExitRent,applyExitRent} from './monthly-exit-value';
import {previewExitMileage} from './monthly-exit-mileage';
import {monthlySource} from './monthly-source';
import {subscriptionSource} from './read';
import {subscriptionMoneyFacts,readSubscriptionFinancials} from './finance';
import {subscriptionSettlementAmounts,SubscriptionSettlementKind} from './finance-policy';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {settlementDeadline} from '../luxury-scenarios/deadlines';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {refundCashState} from '../billing/refund-proof';
import {recordLuxuryPointsBill} from '../luxury-points/financial-sources';
import {finalizeSubscriptionOrder,subscriptionClosureReadiness} from './finance-finalize';
const kind=z.enum(['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED','CUSTOMER_BREACH']);
const command=z.object({revision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(128)});
const hashed=command.extend({sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
/** Customer consent and an independently checked effective resolution are distinct evidence sources. */
export async function requireSettlementAcceptance(tx:any,row:any):Promise<Date|null>{
 ensure(row.sourceHash===canonicalHash(row.source),409,'SUBSCRIPTION_SETTLEMENT_CHANGED');
 if(row.customerConfirmedAt)return row.customerConfirmedAt;
 if(row.kind==='MATURITY'&&row.source.amounts.refundAmount===0)return null;
 ensure(row.kind==='CUSTOMER_BREACH'&&row.resolutionReviewedAt&&row.resolutionReviewedBy&&row.resolutionCreatedBy&&row.resolutionHash===canonicalHash(row.resolution)&&row.resolution.sourceHash===row.sourceHash&&canonicalHash(row.resolution.amounts)===canonicalHash(row.source.amounts)&&row.resolution.amount===row.source.amounts.totalDebtAmount,409,'SUBSCRIPTION_SETTLEMENT_ACCEPTANCE_REQUIRED');
 await verifyEvidence04(tx,row.resolution.evidence);
 await assertIndependentStaffReview(tx,row.resolutionReviewedBy,[row.resolutionCreatedBy,...row.resolution.evidence.map((e:any)=>e.adminId).filter(Boolean)],'SUBSCRIPTION_RESOLUTION_INDEPENDENT');
 return row.resolutionReviewedAt;
}
export async function respondOrResolveSubscriptionSettlement(tx:any,orderId:string,id:string,actor:any,action:'RESPOND'|'RESOLVE'|'RESOLVE_REVIEW',raw:unknown){
 const i:any=(action==='RESPOND'?hashed.extend({decision:z.enum(['ACCEPTED','OBJECTED']),reason:z.string().trim().min(1).max(2000)}).strict():action==='RESOLVE'?legalResolutionInput.extend({sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict():hashed).parse(raw);
 await lockOrder(tx,orderId);return archiveCommand(tx,actor,'subscription-settlement:'+id,action,i,async()=>{
  const r=await rowSource(tx,orderId,id);ensure(r.kind==='CUSTOMER_BREACH'&&['PROPOSED','REVIEWED'].includes(r.status)&&r.revision===i.revision&&r.sourceHash===i.sourceHash&&!r.customerConfirmedAt&&!r.resolutionReviewedAt,409,'REVISION_CONFLICT');
  const v=await previewSubscriptionSettlement(tx,orderId,r.kind);ensure(!v.blockers.length&&v.sourceHash===r.sourceHash,409,'SUBSCRIPTION_SETTLEMENT_CHANGED');let data:any={revision:{increment:1}};
  if(action==='RESPOND'){ensure(actor.role==='CUSTOMER'&&r.customerId===actor.id,404,'NOT_FOUND');data={...data,customerDecision:i.decision,customerReason:i.reason,customerRespondedAt:new Date(),...(i.decision==='ACCEPTED'?{customerConfirmedAt:new Date()}:{})};}
  else if(action==='RESOLVE'){ensure(r.status==='REVIEWED'&&Date.parse(i.effectiveAt)<=Date.now()&&i.amount===r.source.amounts.totalDebtAmount,409,'SUBSCRIPTION_RESOLUTION_AMOUNT','有效解决依据须明确覆盖本版全部费用、冲抵与应退金额；金额变化须先更正对应来源再重新核定');const evidence=await evidence04(tx,i.evidenceFileIds,actor.id,r.customerId),resolution={sourceHash:r.sourceHash,amounts:r.source.amounts,amount:i.amount,basis:i.basis,reference:i.reference,authority:i.authority,effectiveAt:i.effectiveAt,note:i.note,evidence};data={...data,resolution,resolutionHash:canonicalHash(resolution),resolutionCreatedBy:actor.id};}
  else{ensure(r.status==='REVIEWED'&&r.resolution&&r.resolutionHash===canonicalHash(r.resolution)&&r.resolution.sourceHash===r.sourceHash&&canonicalHash(r.resolution.amounts)===canonicalHash(r.source.amounts),409,'SUBSCRIPTION_RESOLUTION_REQUIRED');await verifyEvidence04(tx,r.resolution.evidence);await assertIndependentStaffReview(tx,actor.id,[r.resolutionCreatedBy,...r.resolution.evidence.map((e:any)=>e.adminId).filter(Boolean)],'SUBSCRIPTION_RESOLUTION_INDEPENDENT');data={...data,resolutionReviewedBy:actor.id,resolutionReviewedAt:new Date()};}
  const updated=await tx.luxurySubscriptionSettlement.update({where:{id},data});await audit(tx,actor.id,'SUBSCRIPTION_SETTLEMENT_'+action,'orders',orderId,{settlementId:id,sourceHash:r.sourceHash,resolutionHash:updated.resolutionHash,decision:updated.customerDecision});return subscriptionSettlementView(updated,actor);
 });
}
export async function previewSubscriptionSettlement(tx:any,orderId:string,selected:SubscriptionSettlementKind){
 kind.parse(selected);
 const {order,subscription:s}=await subscriptionSource(tx,orderId),money=await subscriptionMoneyFacts(tx,s),segments=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id},orderBy:{sequence:'asc'},...(isMonthlyMainCar(order)?{include:{responsibilitySettlement:true}}:{})});
 const blockers=[...money.blockers],prior=await tx.luxurySubscriptionSettlement.findFirst({where:{subscriptionId:s.id,terminalKey:s.id,status:'EXECUTED'}});
 if(s.closedAt||prior)blockers.push('SUBSCRIPTION_ALREADY_SETTLED');
 if(segments.some((v:any)=>['ACTIVE','CONFIRMED','CANCEL_REQUESTED','REQUESTED'].includes(v.status))||order.currentAssignmentId)blockers.push('SUBSCRIPTION_PHYSICAL_RETURN_REQUIRED');
 if(segments.some((v:any)=>v.responsibilitySettlementRequired))blockers.push('SEGMENT_RESPONSIBILITY_SETTLEMENT_REQUIRED');
 const periods=await tx.usagePeriod.findMany({where:{orderId,status:{not:'CANCELLED'}},orderBy:{sequence:'asc'}});
 if(periods.some((p:any)=>p.status!=='SETTLED'))blockers.push('SUBSCRIPTION_USAGE_UNSETTLED');
 const asOf=new Date(),monthly=isMonthlyMainCar(order)?monthlySource(s,segments,asOf).balance:null;
 if(monthly&&selected==='MATURITY'&&!monthly.startedAt)blockers.push('SUBSCRIPTION_NOT_STARTED');
 if(monthly?.status==='RETURN_REVIEW'&&['MATURITY','MINIMUM_FULFILLED'].includes(selected))blockers.push('SUBSCRIPTION_RETURN_REVIEW_REQUIRED');
 const usedMonths=monthly?monthly.usedMs/prepaidMonthMs:segments.filter((v:any)=>v.status==='RETURNED').reduce((n:number,v:any)=>n+v.chargedMonths,0);
 if(selected==='MATURITY'&&s.validUntil>asOf)blockers.push('SUBSCRIPTION_NOT_EXPIRED');
 if(selected==='MINIMUM_FULFILLED'&&(usedMonths<s.minimumPaidMonths||money.minimumShortfallAmount>0))blockers.push('MINIMUM_NOT_FULFILLED');
 // Monthly plans retain the deposit throughout pauses, even after three fully paid months.
 if(monthly&&selected==='MINIMUM_FULFILLED'&&monthly.status!=='EXHAUSTED'){
  blockers.push(monthly.status==='EXPIRED'?'SUBSCRIPTION_MATURITY_REQUIRED':'SUBSCRIPTION_TERM_NOT_EXHAUSTED');
 }
 if(['MATURITY','MINIMUM_FULFILLED'].includes(selected)){
  const terminations=await tx.orderTermination.findMany({where:{orderId,customerId:s.customerId},select:{id:true}});
  if(await tx.terminationFact.findFirst({where:{terminationId:{in:terminations.map((t:any)=>t.id)},kind:'EFFECTIVE'}}))blockers.push('TERMINATION_SETTLEMENT_REQUIRED');
 }
 let termination:any=null,remainingUnperformedRentAmount=0,breachClaim:any=null;
 if(selected==='CUSTOMER_BREACH'){breachClaim=await breachClaimForSettlement(tx,order);termination=breachClaim.termination;for(const v of segments.filter((v:any)=>v.actualDeliveryAt)){if(v.status!=='RETURNED')blockers.push('TERMINATION_RECEIPT_REQUIRED');else await readCompletedSegmentCustody(tx,order,v);}}
 const claims=isCurrentLuxuryCommercialPolicy(order)?await tx.luxuryCustomerChargeClaim.findMany({where:{orderId}}):[];
 if(claims.some((c:any)=>c.kind==='ACCIDENT'&&!['EXECUTED','REJECTED'].includes(c.status)||c.kind==='SERIOUS_BREACH'&&c.id!==breachClaim?.id&&!['EXECUTED','REJECTED'].includes(c.status)))blockers.push('CUSTOMER_CHARGE_UNRESOLVED');
 if(['VOLUNTARY_TERMINATION','PROVIDER_TERMINATION'].includes(selected)){
  const row=await tx.orderTermination.findFirst({where:{orderId,customerId:s.customerId},orderBy:{version:'desc'}});
  const {readTermination}=await import('../orders/termination'),chain=row?await readTermination(tx,row.id):null,fact=chain?.facts.find((f:any)=>f.kind==='EFFECTIVE');
  if(!fact)blockers.push('TERMINATION_EFFECT_REQUIRED');
  else{
   ensure(!row.proposal.breach,409,'CUSTOMER_BREACH_SETTLEMENT_REQUIRED','严重违约解除须按对应结算类别核定，不能转为普通解除');
   const {terminationSource,terminationCustody,terminationAmountsForSource}=await import('../orders/termination-source'),source=await terminationSource(tx,orderId),custody=await terminationCustody(tx,order);
   ensure(row.sourceSnapshot.customerId===s.customerId&&row.sourceSnapshot.orderId===orderId&&source.sourceHash===row.sourceHash,409,'TERMINATION_SOURCE_CHANGED');
   if(segments.some((v:any)=>v.actualDeliveryAt)&&!custody)blockers.push('TERMINATION_RECEIPT_REQUIRED');
   const amounts=await terminationAmountsForSource(tx,source,custody?.receivedAt??fact.occurredAt,row.proposal.reasonKind??'STATUTORY',row.proposal.earlierAgreement?.stopAt);
   remainingUnperformedRentAmount=amounts.remainingRentAmount;
   termination={id:row.id,sourceHash:row.sourceHash,effectiveFactId:fact.id,effectiveFactHash:fact.factHash,reasonKind:row.proposal.reasonKind??'STATUTORY',amounts,receipt:custody?{id:custody.id,hash:custody.hash,receivedAt:custody.receivedAt.toISOString()}:null};
   if((selected==='VOLUNTARY_TERMINATION')!==(row.proposal.reasonKind==='PERSONAL'))blockers.push('TERMINATION_REASON_MISMATCH');
  }
 }
 const monthlyExit=monthly&&!breachClaim?await previewExitRent(tx,order,s,termination,blockers):undefined;
 const exitMileage=monthlyExit&&selected==='VOLUNTARY_TERMINATION'&&!blockers.length?
  await previewExitMileage(tx,order,termination,periods):undefined;
 const calculation=subscriptionSettlementAmounts({kind:selected,monthlyFeeAmount:s.monthlyFeeAmount,minimumPaidMonths:s.minimumPaidMonths,paidRentAmount:money.paidRentAmount,commitmentCreditAmount:money.commitmentCreditAmount,remainingUnperformedRentAmount,depositAvailableAmount:money.depositAvailableAmount,priorTerminal:false,
  ...(breachClaim?{breachChargeAmount:breachClaim.amount}:{}),
  ...(breachClaim?.basis==='R4_SIGNED_DEPOSIT'?{signedDepositAmount:s.depositRequiredAmount}:{})});
 const existingRentDebt=money.debts.filter((b:any)=>b.type==='SUBSCRIPTION').reduce((n:number,b:any)=>n+b.amount,0),existingDebtAmount=money.debts.reduce((n:number,b:any)=>n+b.amount,0);
 const newChargeAmount=selected==='MATURITY'?Math.max(0,calculation.chargeAmount-existingRentDebt):
  calculation.chargeAmount+(exitMileage?.summary.exitMileageAmount??0);
 const totalDebt=existingDebtAmount+newChargeAmount;
 ensure(Number.isSafeInteger(totalDebt)&&totalDebt<=2147483647,409,'SUBSCRIPTION_AMOUNT_OVERFLOW');
 const maturity=monthly&&selected==='MATURITY'?monthlyMaturitySettlement({
  months:s.availableMonths,monthlyFeeAmount:s.monthlyFeeAmount,paidRentAmount:money.paidRentAmount,
  commitmentCreditAmount:money.commitmentCreditAmount,existingRentDebtAmount:existingRentDebt,
  otherDebtAmount:existingDebtAmount-existingRentDebt,depositAvailableAmount:money.depositAvailableAmount}):null;
 const depositAppliedAmount=Math.min(totalDebt,money.depositAvailableAmount),amounts={...calculation,chargeAmount:newChargeAmount,existingDebtAmount,totalDebtAmount:totalDebt,depositAppliedAmount,additionalPaymentAmount:totalDebt-depositAppliedAmount,refundAmount:money.depositAvailableAmount-depositAppliedAmount,...maturity,...monthlyExit?.summary,...exitMileage?.summary};
 const source={version:1,...(monthlyExit?{monthlyExit}:{}),...(exitMileage?{exitMileage}:{}),policyVersion:'LUXURY_MAINCAR_SEGMENTED_V1',...(monthly?{billingPolicy:order.finalPlanSnapshot.mainCarSnapshot.billingPolicy,startedAt:monthly.startedAt?.toISOString()??null,validUntil:monthly.validUntil?.toISOString()??null,usedMs:monthly.usedMs}:{}),kind:selected,orderId,customerId:s.customerId,subscriptionId:s.id,subscriptionSnapshotHash:s.snapshotHash,subscriptionRevision:s.revision,termination,...(selected==='CUSTOMER_BREACH'?{breachClaim}:{}),segments:segments.map((v:any)=>({id:v.id,revision:v.revision,status:v.status,chargedMonths:v.chargedMonths,actualReturnAt:v.actualReturnAt?.toISOString()??null,returnHandoverId:v.returnHandoverId})),money,amounts,usedMonths,remainingUnperformedRentAmount};
 return {orderId,revision:s.revision,kind:selected,sourceHash:canonicalHash(source),source,amounts,blockers:[...new Set(blockers)]};
}
export function subscriptionSettlementView(row:any,actor?:any){
 const amounts=row.source.amounts,financial=actor&&['ADMIN','FINANCE'].includes(actor.role),customer=actor?.role==='CUSTOMER';
 const automaticMaturity=row.kind==='MATURITY'&&amounts.refundAmount===0;
 const separateCharge=amounts.chargeAmount-(amounts.exitMileageAmount??0);
 const lineItems=[...(amounts.exitMileageAmount?[{kind:'EXIT_MILEAGE',billId:row.chargeBillId??null,
  description:'末月实用 '+amounts.exitMileageUsedKm+' 公里，折算额度 '+amounts.exitMileageAllowanceKm+
   ' 公里，已计超额 '+amounts.exitMileageBilledKm+' 公里，本次新增 '+amounts.exitMileageAddedKm+' 公里',
  amount:amounts.exitMileageAmount}]:[]),...(row.source.monthlyExit?.lines??[]).map((line:any)=>({kind:'RENT_REFUND',billId:line.billId,
  description:'第'+line.month+'订阅月未用月费原路退回',amount:-line.amount})),...(row.source.money?.debts??[]).map((d:any)=>({kind:'EXISTING_BILL',billId:d.billId,description:d.description??d.type,amount:d.amount})),...(separateCharge?[{kind:row.kind==='MATURITY'?'MINIMUM_SHORTFALL':'TERMINATION_COMPENSATION',billId:row.chargeBillId??null,description:row.kind==='MATURITY'?'年度最低付费承诺差额':row.kind==='CUSTOMER_BREACH'?(row.source.breachClaim?.basis==='R4_SIGNED_DEPOSIT'?'严重违约履约保证金扣收（不叠加普通解约补偿或未履行最低承诺）':'严重违约违约金（不叠加普通解约补偿或未履行最低承诺）'):'全约提前解除补偿',amount:separateCharge}]:[]),...(amounts.depositAppliedAmount?[{kind:'DEPOSIT_APPLICATION',billId:null,description:'保证金冲抵',amount:-amounts.depositAppliedAmount}]:[]),...(amounts.refundAmount?[{kind:'DEPOSIT_REFUND',billId:null,description:'应退保证金余额',amount:amounts.refundAmount}]:[])];
 return {id:row.id,orderId:row.orderId,revision:row.revision,kind:row.kind,status:row.status,sourceHash:row.sourceHash,amounts,lineItems,automaticMaturity,confirmedAt:row.customerConfirmedAt,reviewedAt:row.reviewedAt,executedAt:row.executedAt,chargeBillId:row.chargeBillId,customerDecision:row.customerDecision,customerReason:row.customerReason,resolution:row.resolution?{basis:row.resolution.basis,reference:row.resolution.reference,reviewedAt:row.resolutionReviewedAt}:null,deadline:settlementDeadline(row.customerConfirmedAt??row.resolutionReviewedAt,7),canRespond:customer&&row.kind==='CUSTOMER_BREACH'&&['PROPOSED','REVIEWED'].includes(row.status)&&!row.customerConfirmedAt&&!row.resolutionReviewedAt,canResolve:financial&&row.kind==='CUSTOMER_BREACH'&&row.status==='REVIEWED'&&!row.customerConfirmedAt&&!row.resolutionReviewedAt,canReviewResolution:financial&&row.kind==='CUSTOMER_BREACH'&&row.status==='REVIEWED'&&!!row.resolution&&!row.resolutionReviewedAt&&row.resolutionCreatedBy!==actor.id,canConfirm:customer&&['PROPOSED','REVIEWED'].includes(row.status)&&!row.customerConfirmedAt&&!row.resolutionReviewedAt,canReview:financial&&row.status==='PROPOSED'&&row.createdBy!==actor.id,canExecute:financial&&row.status==='REVIEWED'&&(!!row.customerConfirmedAt||!!row.resolutionReviewedAt||automaticMaturity)};
}
export async function readSubscriptionFinance(tx:any,orderId:string,actor?:any){
 const {subscription:s}=await subscriptionSource(tx,orderId);ensure(actor?.role!=='CUSTOMER'||s.customerId===actor.id,404,'NOT_FOUND');
 const financials=await readSubscriptionFinancials(tx,s);
 return {orderId,revision:s.revision,financials,closure:await subscriptionClosureReadiness(tx,orderId),previewBlockers:financials.financialBlockers,settlements:(await tx.luxurySubscriptionSettlement.findMany({where:{subscriptionId:s.id},orderBy:{createdAt:'desc'}})).map((r:any)=>subscriptionSettlementView(r,actor))};
}
export async function proposeSubscriptionSettlement(tx:any,orderId:string,actor:any,raw:unknown){
 const i=hashed.extend({kind}).strict().parse(raw);await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'subscription-finance:'+orderId,'PROPOSE',i,async()=>{
  const v=await previewSubscriptionSettlement(tx,orderId,i.kind);ensure(v.revision===i.revision&&v.sourceHash===i.sourceHash,409,'SUBSCRIPTION_SETTLEMENT_CHANGED');ensure(!v.blockers.length,409,v.blockers[0]??'SUBSCRIPTION_SETTLEMENT_BLOCKED');
  const row=await tx.luxurySubscriptionSettlement.create({data:{subscriptionId:v.source.subscriptionId,orderId,customerId:v.source.customerId,kind:i.kind,source:v.source,sourceHash:v.sourceHash,createdBy:actor.id}});
  await notify(tx,v.source.customerId,'订阅结算待核对','请核对各项费用、保证金冲抵及应退余额。','orders',orderId);
  return subscriptionSettlementView(row,actor);
 });
}
async function rowSource(tx:any,orderId:string,id:string){
 const row=await tx.luxurySubscriptionSettlement.findFirst({where:{id,orderId}});ensure(row&&row.sourceHash===canonicalHash(row.source),404,'NOT_FOUND');return row;
}
export async function reviewSubscriptionSettlement(tx:any,orderId:string,id:string,actor:any,raw:unknown){
 const i=command.strict().parse(raw);await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'subscription-settlement:'+id,'REVIEW',i,async()=>{const r=await rowSource(tx,orderId,id);ensure(r.status==='PROPOSED'&&r.revision===i.revision,409,'REVISION_CONFLICT');await assertIndependentStaffReview(tx,actor.id,[r.createdBy],'INDEPENDENT_FINANCE_REQUIRED');const v=await previewSubscriptionSettlement(tx,orderId,r.kind);ensure(!v.blockers.length&&v.sourceHash===r.sourceHash,409,'SUBSCRIPTION_SETTLEMENT_CHANGED');return subscriptionSettlementView(await tx.luxurySubscriptionSettlement.update({where:{id},data:{status:'REVIEWED',reviewedBy:actor.id,reviewedAt:new Date(),revision:{increment:1}}}),actor);});
}
export async function confirmSubscriptionSettlement(tx:any,orderId:string,id:string,actor:any,raw:unknown){
 const i=hashed.parse(raw);await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'subscription-settlement:'+id,'CONFIRM',i,async()=>{const r=await rowSource(tx,orderId,id);ensure(actor.role==='CUSTOMER'&&r.customerId===actor.id,404,'NOT_FOUND');ensure(['PROPOSED','REVIEWED'].includes(r.status)&&r.revision===i.revision&&r.sourceHash===i.sourceHash&&!r.customerConfirmedAt,409,'REVISION_CONFLICT');const v=await previewSubscriptionSettlement(tx,orderId,r.kind);ensure(!v.blockers.length&&v.sourceHash===r.sourceHash,409,'SUBSCRIPTION_SETTLEMENT_CHANGED');return subscriptionSettlementView(await tx.luxurySubscriptionSettlement.update({where:{id},data:{customerConfirmedAt:new Date(),...(r.kind==='CUSTOMER_BREACH'?{customerDecision:'ACCEPTED',customerReason:'确认本版全部结算金额',customerRespondedAt:new Date()}:{}),revision:{increment:1}}}),actor);});
}
export async function executeSubscriptionSettlement(tx:any,orderId:string,id:string,actor:any,raw:unknown){
 const i=hashed.parse(raw);await lockOrder(tx,orderId);
 return archiveCommand(tx,actor,'subscription-settlement:'+id,'EXECUTE',i,async()=>{
  let r=await rowSource(tx,orderId,id);ensure(r.status==='REVIEWED'&&(r.customerConfirmedAt||r.kind==='CUSTOMER_BREACH'&&r.resolutionReviewedAt||r.kind==='MATURITY'&&r.source.amounts.refundAmount===0)&&r.revision===i.revision&&r.sourceHash===i.sourceHash,409,'REVISION_CONFLICT');
  await assertIndependentStaffReview(tx,r.reviewedBy,[r.createdBy],'INDEPENDENT_FINANCE_REQUIRED');
  const acceptedAt=await requireSettlementAcceptance(tx,r);
  const v=await previewSubscriptionSettlement(tx,orderId,r.kind);ensure(!v.blockers.length&&v.sourceHash===r.sourceHash,409,'SUBSCRIPTION_SETTLEMENT_CHANGED');
  const {order,subscription:s}=await subscriptionSource(tx,orderId),targets=[...v.source.money.debts];let chargeBillId:string|null=null;
  if(v.amounts.chargeAmount){const seq=await tx.bill.aggregate({where:{orderId,type:'LUXURY_SUBSCRIPTION_SETTLEMENT'},_max:{sequence:true}}),b=await tx.bill.create({data:{orderId,customerId:s.customerId,type:'LUXURY_SUBSCRIPTION_SETTLEMENT',sequence:(seq._max.sequence??0)+1,amount:v.amounts.chargeAmount,status:'PENDING',dueDate:new Date(new Date().toISOString().slice(0,10)),createdBy:actor.id,reviewedBy:r.reviewedBy,reviewedAt:r.reviewedAt,description:r.kind==='MATURITY'?'年度最低付费承诺未付差额':r.kind==='CUSTOMER_BREACH'?(isR4BreachOrder(order)?'严重违约履约保证金扣收（合同固定金额，按核定金额结算）':'严重违约违约金（两个签约月费，按核定金额）'):v.amounts.exitMileageAmount?
   '提前解除补偿 '+v.amounts.compensationAmount+' 分，末月新增超里程 '+v.amounts.exitMileageAddedKm+' 公里 × '+
    v.amounts.exitMileagePriceAmount+' 分/公里':'全约提前解除补偿'}});chargeBillId=b.id;targets.push({billId:b.id,type:b.type,amount:b.amount,status:b.status});}
  r=await tx.luxurySubscriptionSettlement.update({where:{id},data:{status:'EXECUTED',terminalKey:r.kind==='MINIMUM_FULFILLED'?null:s.id,executedAt:new Date(),chargeBillId,revision:{increment:1}}});
  await applyExitRent(tx,order,r,actor.id,acceptedAt);
  for(const target of targets){
   let remaining=target.amount;
   for(const d of v.source.money.deposits){
    if(!remaining)break;
    const p=await tx.payment.findUniqueOrThrow({where:{id:d.paymentId},include:{refunds:true}}),applications=await tx.depositApplication.findMany({where:{sourcePaymentId:p.id},include:depositApplicationInclude}),old=await tx.refundObligation.findMany({where:{paymentId:p.id},include:{refunds:true}}),available=depositPaymentCapacity(p,applications)-old.reduce((n:number,o:any)=>n+Math.max(0,o.amount-refundCashState(o.refunds).reserved),0),part=Math.min(remaining,available);
    if(!part)continue;
    const source={orderId,customerId:s.customerId,settlementId:id,settlementHash:r.sourceHash,targetBillId:target.billId,sourcePaymentId:p.id,sourceDepositBillId:d.billId,amount:part};
    const {settlementHash,...fields}=source;
    await tx.depositApplication.create({data:{...fields,source,sourceHash:canonicalHash(source)}});remaining-=part;
   }
   const bill=await tx.bill.findUniqueOrThrow({where:{id:target.billId},include:billBalanceInclude}),bal=balanceFromBill(bill);
   await tx.bill.update({where:{id:bill.id},data:{status:bal.payableAmount?'PENDING':'PAID'}});
   if(process.env.LUXURY_POINTS_ACCRUAL_ENABLED==='true'&&!bal.payableAmount)await recordLuxuryPointsBill(tx,bill.id,new Date());
  }
  for(const d of v.source.money.deposits){
   const p=await tx.payment.findUniqueOrThrow({where:{id:d.paymentId},include:{refunds:true}}),applications=await tx.depositApplication.findMany({where:{sourcePaymentId:p.id},include:depositApplicationInclude});
   let amount=depositPaymentCapacity(p,applications);const old=await tx.refundObligation.findMany({where:{paymentId:p.id},include:{refunds:true}});
   amount-=old.reduce((n:number,o:any)=>n+Math.max(0,o.amount-refundCashState(o.refunds).reserved),0);if(amount<=0)continue;ensure(acceptedAt,409,'SUBSCRIPTION_REFUND_CONFIRMATION_REQUIRED');
   const source={originalPaymentAmount:p.amount,settlementId:id,settlementHash:r.sourceHash,paymentId:p.id,billId:d.billId,refs:{baselineRefundIds:p.refunds.filter((x:any)=>x.status==='SUCCEEDED').map((x:any)=>x.id)}},sourceKey=canonicalHash(source);
   const o=await tx.refundObligation.create({data:{orderId,customerId:s.customerId,ownerId:order.finalPlanSnapshot.lessorSnapshot.ownerId,paymentId:p.id,amount,sourceKind:'SUBSCRIPTION_DEPOSIT',sourceId:id,sourceKey,debtKey:sourceKey,source,sourceHash:sourceKey,factAt:acceptedAt,amountConfirmedAt:acceptedAt,triggerAt:acceptedAt,workingDays:7,policyVersion:'LUXURY_MAINCAR_SEGMENTED_V1'}});
   const deadline=settlementDeadline(acceptedAt,7)!;if(deadline.dueAt)await tx.refundObligationDeadline.create({data:{obligationId:o.id,dueAt:new Date(deadline.dueAt),calculation:deadline}});
  }
  if(v.source.breachClaim)await tx.luxuryCustomerChargeClaim.update({where:{id:v.source.breachClaim.id},data:{status:'EXECUTED',revision:{increment:1}}});
  await tx.luxurySubscription.update({where:{id:s.id},data:{status:r.kind==='MINIMUM_FULFILLED'?'FULFILLED':r.kind==='MATURITY'?'EXPIRED':'TERMINATED',...(r.kind==='MINIMUM_FULFILLED'?{}:{closedAt:new Date()}),revision:{increment:1}}});
  await finalizeSubscriptionOrder(tx,orderId,actor.id);
  await audit(tx,actor.id,'SUBSCRIPTION_SETTLEMENT_EXECUTED','orders',orderId,{settlementId:id,sourceHash:r.sourceHash,amounts:v.amounts,cashReceiptCreated:false});
  await notify(tx,s.customerId,'订阅结算已核定','结算已逐项记录费用、保证金抵扣及待退余额。如有异议，请从本订单联系服务人员核对。','orders',orderId);
  return subscriptionSettlementView(r,actor);
 });
}
