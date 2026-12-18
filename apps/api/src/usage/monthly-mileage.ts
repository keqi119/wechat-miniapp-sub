import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {monthlyBillingPolicy,prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {sharedMileageRule} from '../luxury-maincar/monthly-version';
import {monthlyUsageSlices} from '../luxury-subscription/monthly-source';

export function sliceFacts(segment:any,row:ReturnType<typeof monthlyUsageSlices>[number]){
 return {billingPolicy:monthlyBillingPolicy,segmentHash:segment.snapshotHash,startsAt:row.startsAt.toISOString(),
  endsAt:row.endsAt.toISOString(),elapsedBeforeMs:row.elapsedBeforeMs};
}

function verified(value:unknown):asserts value{
 ensure(value,409,'MONTHLY_ALLOWANCE_SOURCE','请核对本订阅月各段实车交还、已结里程及签约额度');
}
const km=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
export type MileageOpening={subscriptionMonth:number;usedBeforeKm:number;allowanceAtStartKm:number};

// A meter row can start part way through the same paid month. Calendar gaps and
// cancelled future rows are deliberately absent from the subscription clock.
function position(p:any,segment:any,sub:any,price:any){
 const snap=p.pricingSnapshot;
 verified(segment?.snapshot&&segment.actualDeliveryAt&&segment.deliveryHandoverId&&segment.orderId===sub.orderId&&
  segment.customerId===sub.customerId&&segment.subscriptionId===sub.id&&segment.id===p.luxurySegmentId&&
  segment.snapshotHash===canonicalHash(segment.snapshot)&&segment.snapshot.subscriptionSnapshotHash===sub.snapshotHash&&
  segment.snapshot.billingPolicy===monthlyBillingPolicy&&p.orderId===sub.orderId&&
  snap?.monthlyMileageRule===sharedMileageRule&&snap.policyVersion===price.policyVersion&&snap.sourceHash===price.sourceHash&&
  snap.baseAllowanceKm===price.baseAllowanceKm&&snap.excessPriceAmount===price.excessPriceAmount);
 const row=monthlyUsageSlices(segment,segment.actualDeliveryAt,sub.validUntil)[p.segmentSequence-1];
 verified(row&&snap.monthlySlice&&canonicalHash(snap.monthlySlice)===canonicalHash(sliceFacts(segment,row)));
 const start=segment.snapshot.elapsedMs+(+row.startsAt-+segment.actualDeliveryAt);
 verified(Number.isSafeInteger(start)&&start>=0&&start%prepaidMonthMs===row.elapsedBeforeMs);
 return {row,start};
}

export async function monthlyMileageOpening(tx:any,p:any,segment:any,sub:any,price:any):Promise<MileageOpening>{
 verified(sub?.snapshotHash===canonicalHash(sub.snapshot)&&sub.snapshot.mainCarSnapshot?.monthlyMileageRule===sharedMileageRule&&
  sub.snapshot.mainCarSnapshot.billingPolicy===monthlyBillingPolicy&&km(price.baseAllowanceKm));
 const {start,row}=position(p,segment,sub,price);
 const monthStart=start-row.elapsedBeforeMs,subscriptionMonth=1+monthStart/prepaidMonthMs;
 if(!row.elapsedBeforeMs)return {subscriptionMonth,usedBeforeKm:0,allowanceAtStartKm:price.baseAllowanceKm};
 const prior=await tx.usagePeriod.findMany({
  where:{orderId:p.orderId,accountId:p.accountId,sequence:{lt:p.sequence},status:{not:'CANCELLED'}},
  orderBy:{sequence:'desc'},include:{luxurySegment:{select:{id:true,orderId:true,customerId:true,subscriptionId:true,
   status:true,months:true,snapshot:true,snapshotHash:true,actualDeliveryAt:true,actualReturnAt:true,
   deliveryHandoverId:true,returnHandoverId:true}}}
 });
 const parts=[];
 let cursor=start,delivery=+segment.actualDeliveryAt,sequence=p.sequence;
 for(const prev of prior){
  if(cursor===monthStart)break;
  const owner=prev.luxurySegment,snap=prev.pricingSnapshot,exit=snap?.earlyReturn;
  verified(prev.accountId===p.accountId&&prev.sequence<sequence&&prev.status==='SETTLED'&&prev.settledAt&&
   owner?.status==='RETURNED'&&owner.actualReturnAt&&+owner.actualReturnAt<=delivery&&owner.returnHandoverId&&
   exit?.handoverId===owner.returnHandoverId&&exit.actualReturnAt===owner.actualReturnAt.toISOString()&&
   canonicalHash(exit)===snap.earlyReturnHash&&exit.allowanceKm===price.baseAllowanceKm);
  const part=position(prev,owner,sub,price),duration=+owner.actualReturnAt-+part.row.startsAt;
  verified(duration>=0&&+owner.actualReturnAt<+part.row.endsAt&&part.start>=monthStart&&part.start+duration===cursor&&
   km(prev.usedKm)&&km(prev.baseUsedKm)&&prev.packUsedKm===0&&km(prev.excessKm)&&prev.baseUsedKm+prev.excessKm===prev.usedKm&&
   prev.excessAmount===prev.excessKm*price.excessPriceAmount&&!!prev.billId===(prev.excessAmount>0));
  parts.push(prev);
  cursor=part.start;delivery=+owner.actualDeliveryAt;sequence=prev.sequence;
 }
 verified(cursor===monthStart);
 // Reconcile every signed-month entry in time order. Total km alone would
 // allow a charge to be moved from one handover to another without detection.
 let usedBeforeKm=0,allowanceAtStartKm=price.baseAllowanceKm;
 for(const prev of parts.reverse()){
  const base=Math.min(prev.usedKm,allowanceAtStartKm),remainingMonthKm=allowanceAtStartKm-base;
  const recorded=prev.pricingSnapshot.monthlyMileage;
  verified(prev.baseUsedKm===base&&recorded?.subscriptionMonth===subscriptionMonth&&recorded.usedBeforeKm===usedBeforeKm&&
   recorded.allowanceAtStartKm===allowanceAtStartKm&&recorded.remainingMonthKm===remainingMonthKm);
  usedBeforeKm+=prev.usedKm;allowanceAtStartKm=remainingMonthKm;
  verified(Number.isSafeInteger(usedBeforeKm));
 }
 return {subscriptionMonth,usedBeforeKm,allowanceAtStartKm};
}
