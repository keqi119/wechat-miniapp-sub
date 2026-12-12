import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {roundedFen} from '../luxury-scenarios/pricing-types';
import {shanghaiDay} from '../usage/rules';
import {monthlyBillingPolicy,prepaidMonthMs} from './monthly-policy';
import {monthlyRentAccounts,monthlyRentBills} from './monthly-rent';
import {isMonthlySubscription,monthlySource,monthlyUsageSlices} from './monthly-source';
import {assertSegmentSource} from './read';

/** The first instant of this bill, if it originates in this delivery. A carried month already started. */
export async function monthlyExitStart(tx:any,s:any,segment:any,bill:any){
 assertSegmentSource(segment,s);
 ensure(isMonthlySubscription(s)&&segment.actualDeliveryAt&&segment.deliveryHandoverId,409,'EXIT_REQUEST_SOURCE');
 const {live}=monthlyRentAccounts(s,await monthlyRentBills(tx,s));
 const index=live.findIndex(b=>b.id===bill.id&&b.sequence===bill.sequence&&b.amount===bill.amount);
 ensure(index>=0,409,'EXIT_REQUEST_SOURCE');
 const delta=index*prepaidMonthMs-segment.snapshot.elapsedMs;
 if(delta<0)return null;
 return +segment.actualDeliveryAt+delta;
}

type Part={segmentId:string;segmentHash:string;periodId:string;startsAt:string;endsAt:string;stopAt:string;usedMs:number};

/** Match the usage ledger to live bills by cumulative service, never by the metering row sequence.
 * The same rent month can include many actual deliveries. Round only once after aggregating them. */
export async function monthlyTerminationRent(tx:any,s:any,segments:any[],stopAt:Date){
 ensure(isMonthlySubscription(s)&&s.minimumPaidMonths===3&&Number.isFinite(+stopAt),409,'TERMINATION_PRICE_SOURCE');
 monthlySource(s,segments,new Date(Math.max(Date.now(),+stopAt,...segments.map(v=>+(v.actualReturnAt??v.actualDeliveryAt??0)))));
 const {live}=monthlyRentAccounts(s,await monthlyRentBills(tx,s));
 const parts:Part[][]=live.map(()=>[]);
 for(const v of segments){
  assertSegmentSource(v,s);
  if(!v.actualDeliveryAt)continue;
  const slices=monthlyUsageSlices(v,v.actualDeliveryAt,s.validUntil);
  const periods=await tx.usagePeriod.findMany({where:{luxurySegmentId:v.id},orderBy:{segmentSequence:'asc'}});
  ensure(periods.length===slices.length,409,'TERMINATION_PERIOD_SOURCE');
  const offset=Math.floor(v.snapshot.elapsedMs/prepaidMonthMs);
  for(const [i,slice] of slices.entries()){
   const p=periods[i],startsAt=slice.startsAt.toISOString(),endsAt=slice.endsAt.toISOString();
   const fact={billingPolicy:monthlyBillingPolicy,segmentHash:v.snapshotHash,startsAt,endsAt,elapsedBeforeMs:slice.elapsedBeforeMs};
   ensure(p.id&&p.orderId===s.orderId&&p.luxurySegmentId===v.id&&p.segmentSequence===i+1&&
    p.pricingSnapshot?.monthlySlice&&canonicalHash(p.pricingSnapshot.monthlySlice)===canonicalHash(fact),409,'TERMINATION_PERIOD_SOURCE');
   if(v.actualReturnAt&&+v.actualReturnAt<=+slice.startsAt)continue;
   const handback=Math.min(+slice.endsAt,v.actualReturnAt?+v.actualReturnAt:Infinity);
   const end=Math.min(handback,+stopAt);
   const usedMs=Math.max(0,end-+slice.startsAt);
   // Future, never issued months have no receivable and therefore no refund line.
   if(!parts[offset+i]){ensure(!usedMs,409,'TERMINATION_PERIOD_SOURCE','请先核对已用期间的主驾月租账单');continue;}
   parts[offset+i].push({segmentId:v.id,segmentHash:v.snapshotHash,periodId:p.id,startsAt,endsAt:new Date(handback).toISOString(),
    stopAt:new Date(Math.max(+slice.startsAt,end)).toISOString(),usedMs});
  }
 }
 let performed=0;
 const months=live.map((bill,i)=>{
  const spans=parts[i],usedMs=spans.reduce((n,p)=>n+p.usedMs,0);
  ensure(usedMs<=prepaidMonthMs,409,'TERMINATION_PERIOD_SOURCE');
  const unusedAmount=roundedFen(BigInt(bill.amount)*BigInt(prepaidMonthMs-usedMs),BigInt(prepaidMonthMs));
  performed+=bill.amount-unusedAmount;
  const first=spans[0],last=spans.at(-1);
  return {billingPolicy:monthlyBillingPolicy,billId:bill.id,sequence:bill.sequence,month:i+1,amount:bill.amount,usedMs,unusedAmount,
   startDate:first?shanghaiDay(new Date(first.startsAt)):null,endDate:last?shanghaiDay(new Date(last.endsAt)):null,
   stopAt:stopAt.toISOString(),segmentId:bill.luxurySegmentId,parts:spans};
 });
 return {remainingRentAmount:Math.max(0,s.monthlyFeeAmount*s.minimumPaidMonths-performed),months};
}
