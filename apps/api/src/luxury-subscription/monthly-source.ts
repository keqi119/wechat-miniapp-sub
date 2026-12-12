import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {shanghaiDay} from '../usage/rules';
import {annualExpiry,dayValue,startAt} from './rules';
import {monthlyBillingPolicy,monthlyTermMonths,monthlyUseBalance,prepaidMonthMs,type MonthlyUsePeriod} from './monthly-policy';

export function isMonthlySubscription(s:any){
 return s?.snapshot?.mainCarSnapshot?.billingPolicy===monthlyBillingPolicy;
}

/** The signed subscription is immutable. Its operational expiry is anchored by the first delivery. */
export function monthlyReservation(s:any,start:string,elapsedMs:number,expiry:Date|null){
 const term=monthlyTermMonths(s.availableMonths),remainingMs=term*prepaidMonthMs-elapsedMs;
 const anchor=+startAt(start),limit=expiry?+expiry:Infinity;
 ensure(isMonthlySubscription(s)&&Number.isSafeInteger(elapsedMs)&&elapsedMs>=0&&remainingMs>0&&anchor<limit,
  409,'SUBSCRIPTION_DURATION','可用时长已用完或预约超出年度有效期');
 // Date-only columns are planning boundaries. Charging and releases use the timestamp below.
 const plannedEnd=new Date(Math.min(anchor+remainingMs,limit));
 const endDate=shanghaiDay(new Date(+plannedEnd+86400000-1));
 return {schema:'LUXURY_SERVICE_SEGMENT_V1',billingPolicy:monthlyBillingPolicy,subscriptionSnapshotHash:s.snapshotHash,
  monthlyFeeAmount:s.monthlyFeeAmount,startDate:start,endDate,months:Math.ceil(remainingMs/prepaidMonthMs),
  elapsedMs,remainingMs,validUntil:expiry?.toISOString()??null};
}

export function assertMonthlyReservation(row:any,s:any){
 const v=row.snapshot;
 const expected=monthlyReservation(s,dayValue(row.startDate),v.elapsedMs,v.validUntil===null?null:s.validUntil);
 ensure(Object.entries(expected).every(([k,value])=>v[k]===value)&&row.months===v.months&&dayValue(row.endDate)===v.endDate,
  409,'SEGMENT_SOURCE_CHANGED','月付预约时长或签约版本已变化');
}

export function monthlySegmentEndAt(row:any,validUntil:Date){
 ensure(row.actualDeliveryAt&&row.snapshot?.billingPolicy===monthlyBillingPolicy&&row.snapshot.remainingMs>0,
  409,'MONTHLY_USE_SOURCE','需核对本段实际交付与可用余额');
 return new Date(Math.min(+row.actualDeliveryAt+row.snapshot.remainingMs,+validUntil));
}

export const monthlyInventorySelect={snapshot:true,snapshotHash:true,actualDeliveryAt:true,subscription:{select:{validUntil:true}}} as const;

/** A delivered monthly vehicle may remain assigned after midnight on its planned last day. */
export function scheduledSegmentEnd(row:any,nominal:Date){
 if(!row.actualDeliveryAt||row.snapshot?.billingPolicy!==monthlyBillingPolicy)return nominal;
 ensure(canonicalHash(row.snapshot)===row.snapshotHash&&row.subscription?.validUntil,409,'MONTHLY_USE_SOURCE','请核对月付主驾实交信息与年度截止');
 return monthlySegmentEndAt(row,row.subscription.validUntil);
}

export function monthlyPauseDecision(segment:any,revision:number,actorId:string,now:Date){
 ensure(segment.status==='ACTIVE'&&segment.revision===revision&&segment.actualDeliveryAt&&segment.deliveryHandoverId&&
  !segment.actualReturnAt&&!segment.returnHandoverId&&segment.returnRequestedAt&&segment.requestedReturnDate&&
  +segment.returnRequestedAt>=+segment.actualDeliveryAt&&+segment.returnRequestedAt<=+now&&
  !segment.pauseApprovedAt&&!segment.pauseApprovedBy&&actorId?.trim(),409,'MONTHLY_PAUSE_REQUEST','请核对最新的客户暂停申请、实车在用及审批状态');
 return {pauseApprovedBy:actorId,pauseApprovedAt:now};
}

// Only the responsibility workflow clears the pending flag after settling refunds and compensation.
function settledProviderReturn(row:any,asOf:Date){
 const r=row.responsibilitySettlement,source=r?.source,p=source?.physical?.physical;
 if(!p||!row.actualReturnAt||row.responsibilitySettlementRequired!==false||r.status!=='EXECUTED'||
  r.orderId!==row.orderId||r.customerId!==row.customerId||r.segmentId!==row.id||
  !r.reviewedBy||!r.customerConfirmedAt||!r.reviewedAt||!r.executedAt||
  +r.customerConfirmedAt>+r.executedAt||+r.reviewedAt>+r.executedAt||+r.executedAt>+asOf||
  r.sourceHash!==canonicalHash(source)||source.physicalHash!==canonicalHash(source.physical)||
  p.billingPolicy!==monthlyBillingPolicy||p.reason!=='PROVIDER_FAULT'||p.segmentId!==row.id||
  p.segmentSnapshotHash!==row.snapshotHash||p.returnHandoverId!==row.returnHandoverId||
  p.actualReturnAt!==row.actualReturnAt.toISOString())return null;
 const amount=source.amounts?.compensationAmount;
 if(amount!==0&&!(Number.isSafeInteger(amount)&&amount>0&&r.payoutStatus==='CONFIRMED'&&r.payoutPaidAt&&
  +r.payoutPaidAt<=+asOf&&r.payoutReviewedBy&&r.payoutReceiptKey))return null;
 return r.id;
}

/** Only completed, scoped handover writes supply these facts. Requests and approvals never close custody. */
export function monthlySource(s:any,segments:any[],asOf:Date){
 const months=monthlyTermMonths(s.availableMonths),periods:MonthlyUsePeriod[]=[];
 let elapsedMs=0;
 for(const row of segments){
  ensure(row.orderId===s.orderId&&row.customerId===s.customerId&&row.subscriptionId===s.id&&
   canonicalHash(row.snapshot)===row.snapshotHash&&!!row.actualDeliveryAt===!!row.deliveryHandoverId&&
   !!row.actualReturnAt===!!row.returnHandoverId&&!!row.actualDeliveryAt===['ACTIVE','RETURNED'].includes(row.status)&&
   !!row.actualReturnAt===(row.status==='RETURNED')&&!!row.pauseApprovedAt===!!row.pauseApprovedBy,409,'MONTHLY_USE_SOURCE');
  assertMonthlyReservation(row,s);
  if(row.status==='CANCELLED')continue;
  ensure(row.snapshot.elapsedMs===elapsedMs&&(row.snapshot.validUntil===null)===(periods.length===0),409,'MONTHLY_USE_SOURCE','续用余额与前次实车交还不一致');
  if(!row.actualDeliveryAt)continue;
  ensure(+row.actualDeliveryAt>=+s.contractEffectiveAt&&shanghaiDay(row.actualDeliveryAt)===row.snapshot.startDate&&
   (!row.pauseApprovedAt||row.returnRequestedAt&&+row.returnRequestedAt>=+row.actualDeliveryAt&&+row.pauseApprovedAt>=+row.returnRequestedAt),409,'MONTHLY_USE_SOURCE');
  periods.push({segmentId:row.id,deliveryHandoverId:row.deliveryHandoverId,deliveredAt:row.actualDeliveryAt,
   returnHandoverId:row.returnHandoverId,returnedAt:row.actualReturnAt,pauseApprovalId:row.pauseApprovedBy?row.id:null,
   pauseApprovedAt:row.pauseApprovedAt,providerSettlementId:settledProviderReturn(row,asOf)});
  if(row.actualReturnAt)elapsedMs+=Math.min(+row.actualReturnAt,+s.validUntil)-+row.actualDeliveryAt;
 }
 const input={months,periods,asOf},balance=monthlyUseBalance(input);
 ensure(!balance.startedAt||+annualExpiry(balance.startedAt)===+s.validUntil,409,'SUBSCRIPTION_SOURCE_CHANGED','年度截止须从首次实际交车起算');
 return {input,balance};
}

export function monthlyUsageSlices(segment:any,deliveredAt:Date,validUntil:Date){
 const end=+monthlySegmentEndAt({...segment,actualDeliveryAt:deliveredAt},validUntil);
 const rows:{startsAt:Date;endsAt:Date;elapsedBeforeMs:number}[]=[];
 let cursor=+deliveredAt,offset=segment.snapshot.elapsedMs%prepaidMonthMs;
 while(cursor<end){
  const next=Math.min(end,cursor+prepaidMonthMs-offset);
  rows.push({startsAt:new Date(cursor),endsAt:new Date(next),elapsedBeforeMs:offset});
  cursor=next;offset=0;
 }
 ensure(rows.length&&rows.length<=segment.months,409,'USAGE_SEGMENT_SOURCE');
 return rows;
}

/** Subtract rounded cumulative shares, so pausing repeatedly cannot grant extra allowance. */
export function monthlySliceAllowance(base:number,elapsedBeforeMs:number,durationMs:number){
 ensure([base,elapsedBeforeMs,durationMs].every(v=>Number.isSafeInteger(v)&&v>=0)&&base<=2147483647&&
  elapsedBeforeMs+durationMs<=prepaidMonthMs,409,'MONTHLY_ALLOWANCE_SOURCE');
 const month=BigInt(prepaidMonthMs),share=(ms:number)=>(BigInt(base)*BigInt(ms)+month-1n)/month;
 return Number(share(elapsedBeforeMs+durationMs)-share(elapsedBeforeMs));
}
