import {monthlyBillingPolicy} from './maincar-prepaid.ts';
export const subscriptionPath=(orderId:string)=>'/admin/luxury/subscriptions/'+encodeURIComponent(orderId);
export function readMonthlyMileage(account:Record<string,any>,orderId:string,expected=false){const monthly=account.policyVersion==='LUXURY_MAINCAR_MONTHLY_V1';if(!expected&&!monthly)return false;if(account.orderId!==orderId||!monthly||account.settlementScope!=='MONTH'||!Number.isSafeInteger(account.monthlyAllowanceKm)||account.monthlyAllowanceKm<0||!Array.isArray(account.periods)||account.periods.some((p:any)=>p.orderId!==orderId))throw Error('月度里程资料与本单不一致，请重新读取');return true;}
export type Segment={id:string;sequence:number;revision:number;status:string;requestedStartDate:string;startDate:string;endDate:string;months:number;chargedMonths:number;vehicleId?:string;vehicleTitle?:string;actualDeliveryAt?:string;actualReturnAt?:string;requestedReturnDate?:string;returnRequestReason?:string;returnRequestedAt?:string;deliveryHandoverId?:string;returnHandoverId?:string;responsibilityFinanceAvailable?:boolean;returnReason?:string;canCancel?:boolean;canConfirm?:boolean;canApprovePause?:boolean;pauseApprovedAt?:string|null;availableActions?:string[];bills:Array<{id:string;amount:number;status:string;sequence?:number;dueDate?:string}>;fundingReady:boolean};
export const useLabels={NOT_STARTED:'待首次交付',ACTIVE:'用车中',RETURN_REVIEW:'还车待核对',PAUSED:'已暂停',EXPIRED:'已到期',EXHAUSTED:'时长已用完'};
export type MonthlyUse={status:keyof typeof useLabels;startedAt:string|null;validUntil:string|null;usedMs:number;remainingMs:number;expiredMs:number;currentMonthRemainingMs:number;startedMonths:number};
export type MonthlyPayment={requiredSequence:number|null;requiredAmount:number;nextDueAt:string|null;prepaidRemainingMs:number};
export type Subscription={id:string;orderId:string;revision:number;status:string;contractEffectiveAt:string;validUntil:string|null;monthlyFeeAmount:number;minimumPaidMonths:number;availableMonths:number;depositRequiredAmount:number;usedMonths:number;paidMonths:number;remainingMonths:number;minimumUnpaidMonths:number;monthlyAllowanceKm:number;excessMileagePriceAmount:number;currentSegment:Segment|null;segments:Segment[];canRequestSegment:boolean;blockers:Array<{code:string;message:string}>;billingPolicy?:string;monthlyUse?:MonthlyUse;monthlyPayment?:MonthlyPayment};
const count=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
const dayMs=86_400_000,monthMs=dayMs*30;
const instant=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value));
export function useDuration(ms:number){
 const days=Math.floor(ms/dayMs),hours=Math.floor(ms%dayMs/3_600_000),minutes=Math.floor(ms%3_600_000/60_000);
 return [days&&days+' 天',hours&&hours+' 小时',minutes&&minutes+' 分钟'].filter(Boolean).join(' ')||(ms?'不足 1 分钟':'0 天');
}
function verifyMonthly(s:Subscription){
 const u=s.monthlyUse,p=s.monthlyPayment;
 if(s.billingPolicy!==monthlyBillingPolicy||![3,6,12].includes(s.availableMonths)||s.minimumPaidMonths!==3||!u||!p||
  !Object.hasOwn(useLabels,u.status)||![u.usedMs,u.remainingMs,u.expiredMs,u.startedMonths,u.currentMonthRemainingMs,p.prepaidRemainingMs,p.requiredAmount].every(count)||
  u.usedMs+u.remainingMs+u.expiredMs!==s.availableMonths*monthMs||u.startedMonths>s.availableMonths||
  u.currentMonthRemainingMs>Math.min(monthMs,u.remainingMs)||p.prepaidRemainingMs>u.remainingMs)
  throw Error('按月预付的订阅时长或支付资料不完整，请刷新订单。');
 if(u.validUntil!==s.validUntil||(u.status==='NOT_STARTED'
  ?u.startedAt!==null||u.validUntil!==null||u.usedMs!==0||u.startedMonths!==0
  :!instant(u.validUntil)||!instant(u.startedAt)||Date.parse(u.validUntil)<=Date.parse(u.startedAt)))
  throw Error('首次交付与有效期不一致，请核对交接记录。');
 if((p.nextDueAt!==null&&!instant(p.nextDueAt))||(p.requiredSequence===null?p.requiredAmount!==0:
  !count(p.requiredSequence)||p.requiredSequence<1||p.requiredSequence>s.availableMonths||p.requiredAmount!==s.monthlyFeeAmount))
  throw Error('应付期次或租金不符，请核对本单账单。');
}
export function canApprovePause(s:Subscription,segment:Segment){
 return s.billingPolicy===monthlyBillingPolicy&&s.status==='ACTIVE'&&s.monthlyUse?.status==='ACTIVE'&&s.currentSegment?.id===segment.id&&
  s.currentSegment.revision===segment.revision&&segment.status==='ACTIVE'&&!!segment.actualDeliveryAt&&!!segment.deliveryHandoverId&&!segment.actualReturnAt&&!segment.returnHandoverId&&
  !!segment.returnRequestedAt&&!!segment.requestedReturnDate&&!segment.pauseApprovedAt&&segment.canApprovePause===true&&
  Array.isArray(segment.availableActions)&&segment.availableActions.includes('APPROVE_PAUSE');
}
export function isSegmentedOrder(value:Record<string,any>){return (value.finalPlanSnapshot?.mainCarSnapshot??value.mainCarSnapshot)?.schema==='LUXURY_MAINCAR_SEGMENTED_V1';}
export function readSubscription(value:unknown,orderId:string):Subscription{
 const s=value as Subscription;
 if(!s||s.orderId!==orderId||!s.id||!count(s.revision)||!['ACTIVE','PAUSED','FULFILLED','EXPIRED','TERMINATED'].includes(s.status)||!instant(s.contractEffectiveAt)||!['monthlyFeeAmount','minimumPaidMonths','availableMonths','depositRequiredAmount','paidMonths','minimumUnpaidMonths','monthlyAllowanceKm','excessMileagePriceAmount'].every(k=>count((s as any)[k]))||typeof s.canRequestSegment!=='boolean'||!Array.isArray(s.blockers)||!Array.isArray(s.segments))throw Error('年度订阅资料与本单不一致，请重新读取');
 if(s.billingPolicy!=null)verifyMonthly(s);
 else if(!instant(s.validUntil)||Date.parse(s.validUntil)<=Date.parse(s.contractEffectiveAt)||!count(s.usedMonths)||!count(s.remainingMonths))throw Error('年度订阅资料与本单不一致，请重新读取');
 for(const segment of s.segments){if(!segment?.id||!count(segment.revision)||!count(segment.sequence)||!Number.isInteger(segment.months)||segment.months<1||!['REQUESTED','CONFIRMED','ACTIVE','RETURNED','CANCELLED','CANCEL_REQUESTED'].includes(segment.status)||(segment as any).orderId&&(segment as any).orderId!==orderId||!Array.isArray(segment.bills))throw Error('用车段来源待核对，请重新读取');}
 if(s.currentSegment&&!s.segments.some(segment=>segment.id===s.currentSegment!.id&&segment.revision===s.currentSegment!.revision))throw Error('本次用车段版本待核对，请重新读取');
 return s;
}
export function segmentVehicleBody(segment:{revision:number},vehicle:{id?:string;revision?:number}){if(!count(segment.revision)||!vehicle.id||!count(vehicle.revision))throw Error('请重新核对车辆版本');return {revision:segment.revision,vehicleId:vehicle.id,vehicleRevision:vehicle.revision!};}
export const segmentStatus=(s:string)=>({ACTIVE:'本段用车中',PAUSED:'已暂停，资格保留',FULFILLED:'最低时长已履行',EXPIRED:'资格已到期',TERMINATED:'已解除',REQUESTED:'待确认预约',CONFIRMED:'已确认，待付款交车',RETURNED:'已归还',CANCEL_REQUESTED:'取消待核实成本',CANCELLED:'已取消'} as Record<string,string>)[s]||s;
