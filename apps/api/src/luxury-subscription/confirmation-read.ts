import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {frozenMainCarSource} from '../luxury-maincar/electronic-source';
import {isCurrentLuxuryCommercialPolicy} from '../luxury-maincar/segmented-policy';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {readSegmentPeriodAllowance} from '../usage/segmented';
import {monthlySource} from './monthly-source';
import {monthlyFunding} from './monthly-rent';
import {isMonthlyMainCar} from './monthly-policy';
import {subscriptionSource,assertSegmentSource} from './read';
import {subscriptionMoneyFacts} from './finance';
import {buildConfirmationForms} from './confirmation-model';
import {isSegmentedOrder} from './rules';
import {readTermination} from '../orders/termination';
import {effectiveSceneRemedy} from '../luxury-scenarios/amendment-proof';

export function redactConfirmationSource(value:any):any{
 const sensitive=new Set<string>(),keys=new Set(['identityNumber','phone','mobile']);
 const collect=(v:any):void=>{if(!v||v instanceof Date)return;if(Array.isArray(v)){v.forEach(collect);return;}if(typeof v==='object')for(const [k,item] of Object.entries(v)){if(keys.has(k)&&typeof item==='string'&&item)sensitive.add(item);collect(item);}};
 collect(value);
 // Contact details can also occur inside frozen free text. Match only known values,
 // never a generic numeric pattern that could change money, VINs or record IDs.
 const alternatives=[...sensitive].sort((a,b)=>b.length-a.length).map(v=>v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 const pattern=alternatives.length?new RegExp(alternatives.join('|'),'g'):null;
 const redact=(v:any):any=>typeof v==='string'?pattern?v.replace(pattern,match=>'已脱敏 ***'+match.slice(-4)):v:v instanceof Date?v:Array.isArray(v)?v.map(redact):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,item])=>[k,redact(item)])):v;
 return redact(value);
}

export async function confirmationStaff(tx:any,req:any){
 const actor=await requireCurrentStaff(tx,req.admin,'luxury-settlements',false),session=req.session?.id&&await tx.adminSession.findUnique({where:{id:req.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');
 ensure(['ADMIN','OPERATIONS','FINANCE'].includes(actor.role),403,'FORBIDDEN');return actor;
}
/** Strictly read-only. In particular, do not invoke archive prepare, usage initialization or settlement preview commands. */
export async function readConfirmationForms(tx:any,orderId:string,role='OPERATIONS'){
 const order=await tx.order.findUnique({where:{id:orderId}});ensure(order,404,'NOT_FOUND','订单不存在');
 ensure(isSegmentedOrder(order)&&isCurrentLuxuryCommercialPolicy(order),409,'CONFIRMATION_PRODUCT_UNSUPPORTED','此确认表适用于分段主驾订阅的对应文书版本');
 assertMainCarSnapshot(order.finalPlanSnapshot.mainCarSnapshot);
 frozenMainCarSource(order);
 const scope={orderId,customerId:order.customerId},subscription=await tx.luxurySubscription.findUnique({where:{orderId}});
 if(subscription)await subscriptionSource(tx,orderId);
 const contracts=await tx.contract.findMany({where:scope,select:{id:true,kind:true,templateVersion:true,documentHash:true,status:true,createdAt:true,electronicTask:{select:{archiveVersion:{select:{contractNumber:true,version:true,partiesSnapshot:true}}}}},orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const segments=await tx.luxuryServiceSegment.findMany({where:scope,...(isMonthlyMainCar(order)?{include:{responsibilitySettlement:true}}:{}),orderBy:{sequence:'asc'}});
 if(subscription)for(const s of segments)assertSegmentSource(s,subscription);
 const scenes=await tx.luxuryScenarioBooking.findMany({where:scope,include:{confirmedOutboundQuote:true,changes:{orderBy:{createdAt:'asc'}},fulfillmentCase:{include:{facts:{orderBy:{revision:'asc'}},settlements:{orderBy:{createdAt:'asc'}}}}},orderBy:[{createdAt:'asc'},{id:'asc'}]});
 for(const s of scenes)if(s.confirmedOutboundQuote)ensure(s.confirmedOutboundQuote.id===s.confirmedOutboundQuoteId&&s.confirmedOutboundQuote.commercialHash===s.confirmedOutboundQuoteHash&&s.confirmedOutboundQuote.commercialHash===canonicalHash(s.confirmedOutboundQuote.snapshot),409,'CONFIRMATION_SOURCE_CHANGED','场景报价来源不一致，请核对');
 for(const s of scenes)if(s.changes.some((c:any)=>c.kind==='LUXURY_SCENE_AMENDMENT'&&c.status==='APPLIED')){
  s.effectiveRemedy=await effectiveSceneRemedy(tx,s);ensure(s.effectiveRemedy?.amendmentProof,409,'CONFIRMATION_SOURCE_CHANGED','已执行场景变更缺少经核验的生效补充协议');
 }
 const periods=await tx.usagePeriod.findMany({where:{orderId},include:{segments:{orderBy:{startAt:'asc'}},mileages:{where:{customerId:order.customerId},orderBy:{createdAt:'asc'}}},orderBy:{sequence:'asc'}});
 for(const p of periods)if(p.pricingSnapshot)p.verifiedAllowanceKm=await readSegmentPeriodAllowance(tx,p,p.pricingSnapshot);
 const settlements=await tx.luxurySubscriptionSettlement.findMany({where:scope,orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const claims=await tx.luxuryCustomerChargeClaim.findMany({where:scope,orderBy:[{createdAt:'asc'},{id:'asc'}]});
 for(const r of [...settlements,...claims])ensure(r.sourceHash===canonicalHash(r.source),409,'CONFIRMATION_SOURCE_CHANGED','费用冻结来源不一致，请核对');
 const handovers=await tx.handover.findMany({where:scope,orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const recoveries=await tx.luxuryRecoveryCompletion.findMany({where:scope,orderBy:{createdAt:'asc'}});
 const terminations=await tx.orderTermination.findMany({where:scope,orderBy:{version:'asc'}});
 for(const t of terminations)t.facts=(await readTermination(tx,t.id)).facts;
 const rawBills=await tx.bill.findMany({where:scope,include:billBalanceInclude,orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const bills=rawBills.map((b:any)=>({id:b.id,luxurySegmentId:b.luxurySegmentId,scenarioId:b.scenarioId,type:b.type,amount:b.amount,status:b.status,description:b.description,dueDate:b.dueDate,balance:balanceFromBill(b)}));
 const payments=rawBills.flatMap((b:any)=>b.payments.filter((p:any)=>p.status==='SUCCEEDED').map((p:any)=>({id:p.id,billId:b.id,amount:p.amount,status:p.status,succeededAt:p.succeededAt,reconciliationRequired:p.reconciliationRequired})));
 const refunds=rawBills.flatMap((b:any)=>b.payments.flatMap((p:any)=>p.refunds.map((r:any)=>({id:r.id,paymentId:p.id,amount:r.amount,status:r.status,succeededAt:r.succeededAt}))));
 const applications=await tx.depositApplication.findMany({where:scope,select:{id:true,amount:true,targetBillId:true,sourcePaymentId:true,settlementId:true,createdAt:true},orderBy:{createdAt:'asc'}});
 const vehicleIds=[...new Set([order.vehicleId,...segments.map((s:any)=>s.vehicleId),...handovers.map((h:any)=>h.vehicleId),...scenes.flatMap((s:any)=>s.confirmedOutboundQuote?.snapshot?.candidates?.map((c:any)=>c.vehicleId)??[])].filter(Boolean))];
 const vehicles=await tx.vehicle.findMany({where:{id:{in:vehicleIds}},select:{id:true,title:true,vin:true,plateNumber:true,...(order.finalPlanSnapshot.mainCarSnapshot.documentRelease==='R8'?{year:true}:{})},orderBy:{id:'asc'}});
 const money=subscription?await subscriptionMoneyFacts(tx,subscription):null;
 const snapshot=order.finalPlanSnapshot.mainCarSnapshot;
 const direct=snapshot.documentRelease==='R8';
 const checkout=direct?await tx.mainCarCheckout.findFirst({where:{...scope,id:orderId,phase:'APPROVED'},
  select:{id:true,orderId:true,customerId:true,createdAt:true,requestedStartDate:true,reviewedAt:true,handoverAt:true,
   activatedAt:true,monthlyFen:true,depositFen:true,subscriptionMonths:true,offerVersionId:true}}):null;
 if(direct)ensure(checkout&&checkout.monthlyFen===snapshot.monthlyFeeAmount&&checkout.depositFen===snapshot.depositAmount&&
  checkout.subscriptionMonths===snapshot.months&&checkout.offerVersionId===snapshot.offerVersionId,
  409,'CONFIRMATION_SOURCE_CHANGED','直订订单与已签约车辆方案不一致，请核对原单');
 const now=new Date();
 const funding=direct&&subscription&&isMonthlyMainCar(order)?monthlyFunding(subscription,segments,
  rawBills.filter((b:any)=>b.type==='SUBSCRIPTION').sort((a:any,b:any)=>a.sequence-b.sequence),now):null;
 const monthly=funding?.balance??(subscription&&isMonthlyMainCar(order)?monthlySource(subscription,segments,now).balance:null);
 const data={...(checkout?{checkout}:{}),...(funding?{funding:funding.payment}:{}),...(monthly?{monthly}:{}),order,contracts,subscription,segments,scenes,periods,settlements,claims,handovers,recoveries,terminations,bills,payments,refunds,applications,vehicles,money,disclosure:role==='FINANCE'?'MASKED':'FULL'};
 return buildConfirmationForms(role==='FINANCE'?redactConfirmationSource(data):data);
}
