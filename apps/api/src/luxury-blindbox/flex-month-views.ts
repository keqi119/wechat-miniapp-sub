import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing} from '../usage/pricing';
import {monthlyGaps} from './flex-gaps';
import {flexMillis,flexRule,type FlexBalance} from './flex-policy';
import type {DrawUse} from './segment-source';
import {drawUsageBoundary,flexClockRow} from './usage-clock';

function valid(ok:unknown):asserts ok{
 ensure(ok,409,'DRAW_MONTH_SOURCE','请核对订阅月对应的实际交接、里程和计时依据');
}
// Check each clock against the first instant at which that much actual use was
// reached. A gap between a completed return and the next VIN never accrues use.
export function monthStart(proof:Pick<DrawUse,'assignments'>,sequence:number,now:Date){
 let skipped=(sequence-1)*flexMillis.period;
 for(const leg of proof.assignments){
  const length=+(leg.endAt??now)-+leg.startAt;
  valid(length>=0);
  if(skipped<length||!leg.endAt&&skipped===length){
   valid(leg.deliveryHandoverId);
   return {anchor:+leg.startAt+skipped,deliveryId:leg.deliveryHandoverId};
  }
  skipped-=length;
 }
 valid(false);
}

export async function flexMonthViews(tx:Prisma.TransactionClient,proof:DrawUse,b:FlexBalance){
 const {order,r}=proof;
 const periods=await tx.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},
  include:{account:true,segments:{orderBy:{startAt:'asc'}}}});
 if(!b.firstAt){valid(!periods.length);return [];}
 const pricing=freezeUsagePricing(order.finalPlanSnapshot);
 valid(pricing.policyVersion===flexRule&&periods.length&&periods.length<=b.paidMonths);
 const meters=new Map<string,number>();
 return periods.map((p,index)=>{
  valid(p.sequence===index+1&&p.status!=='CANCELLED'&&p.account.orderId===order.id&&p.account.customerId===order.customerId&&
   p.account.policyVersion===flexRule&&canonicalHash(p.account.pricingSnapshot)===canonicalHash(pricing));
  const {anchor,deliveryId}=monthStart(proof,p.sequence,new Date(b.asOf));
  const expected=flexClockRow(r.id,deliveryId,anchor,p.sequence,pricing);
  const span=drawUsageBoundary(p);
  valid(span&&span.start===anchor&&canonicalHash(expected.pricingSnapshot)===canonicalHash(p.pricingSnapshot));
  valid(canonicalHash(p.drawGaps??[])===canonicalHash(monthlyGaps(proof.assignments,anchor)));
  let verifiedKm=0,readingPending=false;
  for(const row of p.segments){
   const a=proof.assignments.find(a=>a.id===row.assignmentId);
   valid(a&&a.vehicleId===row.vehicleId&&+row.startAt===Math.max(+a.startAt,span.start));
   const initial=row.startReadingKm??meters.get(a.id);
   if(initial==null||row.endReadingKm===null||!['READY','FROZEN'].includes(row.status)){
    readingPending=true;meters.delete(a.id);continue;
   }
   valid(row.endReadingKm>=initial&&
    (row.endHandoverId?row.endHandoverId===a.returnHandoverId&&row.endReadingKm===a.endReadingKm:row.readingId));
   verifiedKm+=row.endReadingKm-initial;
   meters.set(a.id,row.endReadingKm);
  }
  const usedMs=Math.min(flexMillis.period,Math.max(0,b.usedMs-index*flexMillis.period));
  return {month:p.sequence,from:anchor,to:span.end,usedMs,allowance:pricing.baseAllowanceKm,
   verifiedKm,readingPending:readingPending||!p.segments.length,drives:p.segments.length};
 });
}
