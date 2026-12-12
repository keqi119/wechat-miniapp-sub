import {assertSubscriptionContinuationAllowed} from './termination-guard';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {billBalanceInclude} from '../billing/bill-balance';
import {billFundsReady} from '../billing/receipt-state';
import {readSubscriptionFinancials} from './finance';
import {isMonthlyMainCar,monthlyBillingPolicy,prepaidMonthMs} from './monthly-policy';
import {isMonthlySubscription,assertMonthlyReservation} from './monthly-source';
import {monthlyFunding,monthlyRentBills} from './monthly-rent';
import {isSegmentedOrder,segmentCapacity,dayValue,activeSegmentStates,annualExpiry,segmentCalendar} from './rules';

export async function subscriptionSource(tx:any,orderId:string){
 const order=await tx.order.findUnique({where:{id:orderId}});
 ensure(isSegmentedOrder(order),404,'NOT_FOUND','分段主驾订阅不存在');
 const main=assertMainCarSnapshot(order.finalPlanSnapshot.mainCarSnapshot) as any;
 const subscription=await tx.luxurySubscription.findUnique({where:{orderId}});
 ensure(subscription&&subscription.customerId===order.customerId,409,'SUBSCRIPTION_NOT_EFFECTIVE','合同尚未生效，年度资格未建立');
 ensure(canonicalHash(subscription.snapshot)===subscription.snapshotHash&&subscription.snapshot.mainCarSnapshot?.snapshotHash===main.snapshotHash&&subscription.monthlyFeeAmount===main.monthlyFeeAmount&&subscription.depositRequiredAmount===main.depositAmount&&subscription.minimumPaidMonths===3&&subscription.availableMonths===main.months,409,'SUBSCRIPTION_SOURCE_CHANGED','订阅资格与签约冻结规则不一致');
 ensure(subscription.snapshot.schema==='LUXURY_SUBSCRIPTION_V1'&&subscription.snapshot.contractEffectiveAt===subscription.contractEffectiveAt.toISOString()&&isMonthlyMainCar(order)===isMonthlySubscription(subscription),409,'SUBSCRIPTION_SOURCE_CHANGED','签约来源或计费方式发生变化');
 if(isMonthlyMainCar(order)){
  const first=await tx.luxuryServiceSegment.findFirst({where:{subscriptionId:subscription.id,orderId,customerId:order.customerId,actualDeliveryAt:{not:null}},orderBy:{sequence:'asc'}});
  ensure(subscription.snapshot.validUntil===null&&order.finalPlanSnapshot.months===subscription.availableMonths&&
   +annualExpiry(first?.actualDeliveryAt??subscription.contractEffectiveAt)===+subscription.validUntil,409,'SUBSCRIPTION_SOURCE_CHANGED','年度截止与首次实际交付不一致');
 }else ensure(subscription.snapshot.validUntil===subscription.validUntil.toISOString()&&+annualExpiry(subscription.contractEffectiveAt)===+subscription.validUntil,409,'SUBSCRIPTION_SOURCE_CHANGED','年度有效期与生效合同不一致');
 return {order,main,subscription};
}
export async function currentSegment(tx:any,orderId:string,type?:'DELIVERY'|'RETURN'){
 return tx.luxuryServiceSegment.findFirst({where:{orderId,status:type==='DELIVERY'?'CONFIRMED':type==='RETURN'?'ACTIVE':{in:['ACTIVE','CONFIRMED']}},orderBy:{sequence:'asc'}});
}
export function assertSegmentSource(segment:any,subscription:any){
 ensure(segment?.subscriptionId===subscription.id&&segment.orderId===subscription.orderId&&segment.customerId===subscription.customerId&&canonicalHash(segment.snapshot)===segment.snapshotHash&&segment.snapshot.subscriptionSnapshotHash===subscription.snapshotHash&&segment.snapshot.months===segment.months&&segment.snapshot.startDate===dayValue(segment.startDate)&&segment.snapshot.endDate===dayValue(segment.endDate)&&segment.snapshot.monthlyFeeAmount===subscription.monthlyFeeAmount,409,'SEGMENT_SOURCE_CHANGED','本次启用来源已变化');
 if(isMonthlySubscription(subscription))return assertMonthlyReservation(segment,subscription);
 ensure(!segment.snapshot.billingPolicy&&segment.snapshot.schema==='LUXURY_SERVICE_SEGMENT_V1'&&segmentCalendar(dayValue(segment.startDate),segment.months).at(-1)!.endDayExclusive===dayValue(segment.endDate),409,'SEGMENT_SOURCE_CHANGED','本段须为完整服务月');
}
export async function readSegmentFunding(tx:any,order:any,selected?:any){
 const s=await tx.luxurySubscription.findUnique({where:{orderId:order.id}}),segment=selected??await currentSegment(tx,order.id,'DELIVERY');
 const monthly=isMonthlyMainCar(order),months=monthly?1:segment?.months??order.finalPlanSnapshot.months;
 const bills=monthly&&s?await monthlyRentBills(tx,s):await tx.bill.findMany({where:{orderId:order.id,customerId:order.customerId,type:'SUBSCRIPTION',...(segment?{luxurySegmentId:segment.id}:{sequence:{gte:1,lte:months}})},include:billBalanceInclude,orderBy:{sequence:'asc'}});
 let firstReady=bills.length===months&&bills.every((bill:any)=>bill.amount===order.finalPlanSnapshot.monthlyFeeAmount&&billFundsReady(bill));
 if(monthly&&s){
  ensure(s.customerId===order.customerId&&s.orderId===order.id&&isMonthlySubscription(s)&&s.monthlyFeeAmount===order.finalPlanSnapshot.monthlyFeeAmount,409,'MONTHLY_RENT_SOURCE');
  const rows=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id,orderId:s.orderId,customerId:s.customerId},orderBy:{sequence:'asc'},include:{responsibilitySettlement:true}});
  const {balance,payment}=monthlyFunding(s,rows,bills,new Date());
  firstReady=!!segment&&rows.some((v:any)=>v.id===segment.id&&v.status==='CONFIRMED')&&!s.closedAt&&
   ['NOT_STARTED','PAUSED'].includes(balance.status)&&payment.prepaidRemainingMs>0;
 }
 let depositReady=false;
 if(s){const finance=await readSubscriptionFinancials(tx,s);depositReady=finance.depositAvailableAmount>=s.depositRequiredAmount;}
 else {const deposits=await tx.bill.findMany({where:{orderId:order.id,customerId:order.customerId,type:'DEPOSIT'},include:billBalanceInclude});depositReady=deposits.length>0&&deposits.reduce((n:number,b:any)=>n+(billFundsReady(b)?b.amount:0),0)>=order.finalPlanSnapshot.depositAmount;}
 return {ready:firstReady&&depositReady,firstReady,depositReady,first:null,bills};
}
export async function segmentView(tx:any,segment:any,order:any,admin=false){
 const bills=await tx.bill.findMany({where:{orderId:segment.orderId,customerId:segment.customerId,luxurySegmentId:segment.id},select:{id:true,type:true,sequence:true,amount:true,paidAmount:true,status:true,dueDate:true},orderBy:{sequence:'asc'}});
 const returned=segment.returnHandoverId?await tx.handover.findUnique({where:{id:segment.returnHandoverId},select:{segmentReturnReason:true}}):null;
 const recovery=segment.returnHandoverId?await tx.luxuryRecoveryCompletion?.findUnique({where:{handoverId:segment.returnHandoverId}}):null;
 const responsibilityFinanceAvailable=!recovery&&segment.status==='RETURNED'&&['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(returned?.segmentReturnReason)?await(await import('./responsibility-source')).ordinaryResponsibilityAvailable(tx,order.id,segment.id):false;
 const vehicle=segment.vehicleId?await tx.vehicle.findUnique({where:{id:segment.vehicleId},select:{title:true}}):null;
 const canCancel=['REQUESTED','CONFIRMED'].includes(segment.status)||admin&&segment.status==='CANCEL_REQUESTED',canConfirm=admin&&segment.status==='REQUESTED'&&!order.currentAssignmentId;
 const monthly=isMonthlyMainCar(order),canApprovePause=monthly&&admin&&segment.status==='ACTIVE'&&!!segment.returnRequestedAt&&!segment.pauseApprovedAt;
 return {id:segment.id,sequence:segment.sequence,revision:segment.revision,status:segment.status,requestedStartDate:dayValue(segment.requestedStartDate),startDate:dayValue(segment.startDate),endDate:dayValue(segment.endDate),months:segment.months,chargedMonths:segment.chargedMonths,vehicleId:segment.vehicleId,vehicleTitle:vehicle?.title??null,actualDeliveryAt:segment.actualDeliveryAt,actualReturnAt:segment.actualReturnAt,deliveryHandoverId:segment.deliveryHandoverId,returnHandoverId:segment.returnHandoverId,requestedReturnDate:segment.requestedReturnDate?dayValue(segment.requestedReturnDate):null,returnRequestReason:segment.returnRequestReason,returnRequestedAt:segment.returnRequestedAt,responsibilitySettlementRequired:segment.responsibilitySettlementRequired,returnReason:recovery?.status==='COMPLETED'?'CUSTOMER_BREACH':returned?.segmentReturnReason??null,responsibilityFinanceAvailable,canCancel,canConfirm,
  ...(monthly?{canApprovePause,pauseApprovedAt:segment.pauseApprovedAt??null}:{}),
  availableActions:[...(canCancel?['CANCEL']:[]),...(canConfirm?['CONFIRM']:[]),...(canApprovePause?['APPROVE_PAUSE']:[]),...(segment.status==='CONFIRMED'?['DELIVERY']:[]),...(segment.status==='ACTIVE'?[...(!monthly||!segment.pauseApprovedAt?['REQUEST_RETURN']:[]),'RETURN']:[])],bills,fundingReady:segment.status==='CONFIRMED'?(await readSegmentFunding(tx,order,segment)).ready:segment.status==='ACTIVE'};
}
export async function readSubscriptionView(tx:any,orderId:string,admin=false){
 const {order,main,subscription:s}=await subscriptionSource(tx,orderId),segments=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id,orderId,customerId:s.customerId},orderBy:{sequence:'asc'},...(isMonthlyMainCar(order)?{include:{responsibilitySettlement:true}}:{})});
 const monthly=isMonthlyMainCar(order);
 for(const segment of segments){assertSegmentSource(segment,s);if(!monthly&&segment.status==='RETURNED'&&segment.chargedMonths===0){const settlement=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId:segment.id}});ensure(settlement?.status==='EXECUTED'&&settlement.customerConfirmedAt&&settlement.reviewedBy&&settlement.sourceHash===canonicalHash(settlement.source)&&settlement.source.amounts.chargedMonths===0,409,'SEGMENT_RESPONSIBILITY_SOURCE','零用量须有已确认的责任结算');}}
 const state=monthly?monthlyFunding(s,segments,await monthlyRentBills(tx,s),new Date()):null;
 // JSONB command replays round binary fractions. Keep these legacy display fields stable,
 // with sub-millisecond precision. Billing and eligibility always use the integer balances.
 const displayMonths=(ms:number)=>Number((ms/prepaidMonthMs).toFixed(12));
 const capacity=state?{usedMonths:displayMonths(state.balance.usedMs),reservedMonths:0,remainingMonths:displayMonths(state.balance.remainingMs),
  billingPolicy:monthlyBillingPolicy,monthlyUse:state.balance,monthlyPayment:state.payment}:segmentCapacity(s.availableMonths,segments);
 const financial=await readSubscriptionFinancials(tx,s),views=await Promise.all(segments.map((segment:any)=>segmentView(tx,segment,order,admin)));
 const blockers:string[]=[];
 try{await assertSubscriptionContinuationAllowed(tx,order);}catch(error:any){const e=error.getResponse?.()?.error;if(['SUBSCRIPTION_TERMINATION_PENDING','SUBSCRIPTION_TERMINATED'].includes(e?.code))blockers.push(e.message);else throw error;}
 if(s.closedAt||['EXPIRED','TERMINATED'].includes(s.status)||(!monthly||state?.balance.startedAt)&&s.validUntil<=new Date())blockers.push('订阅资格已结束');
 if(state?.balance.inCustody){
  const active=segments.find((x:any)=>x.status==='ACTIVE');
  blockers.push(!state.balance.remainingMs?'本期时长已结束，请办理还车':active?.pauseApprovedAt?'暂停已获批，待平台实际收车后暂停计时':
   active?.returnRequestedAt?'暂停申请待平台审批，实际收车前继续计时':'请先申请暂停并完成实际收车');
 }
 if(state?.balance.status==='RETURN_REVIEW')blockers.push('还车事实或暂停审批待核对');
 if(segments.some((x:any)=>x.responsibilitySettlementRequired))blockers.push('前段责任及费用待核定');
 if(state?state.balance.remainingMs<=0:capacity.remainingMonths<1)blockers.push('剩余可用时长不足');
 if(segments.some((x:any)=>['REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(x.status)))blockers.push('已有待办理的启用预约');
 return {id:s.id,orderId,revision:s.revision,status:s.status,contractEffectiveAt:s.contractEffectiveAt,validUntil:state?state.balance.validUntil:s.validUntil,monthlyFeeAmount:s.monthlyFeeAmount,minimumPaidMonths:s.minimumPaidMonths,availableMonths:s.availableMonths,depositRequiredAmount:s.depositRequiredAmount,...capacity,...financial,monthlyAllowanceKm:main.mileagePolicy.monthlyAllowanceKm,excessMileagePriceAmount:main.excessMileagePriceAmount,scarceVehicle:!!main.segmentedPolicy?.scarceVehicle,currentSegment:views.find((x:any)=>['ACTIVE','CONFIRMED'].includes(x.status))??null,segments:views,canRequestSegment:blockers.length===0,blockers};
}
