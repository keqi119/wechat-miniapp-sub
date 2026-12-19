import type {Prisma,VehicleAssignment} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing} from '../usage/pricing';
import {openSegments} from '../vehicle-changes/assignments';
import {flexAccount} from './flex-account';
import {flexMillis,flexRule,type FlexBalance} from './flex-policy';
import {verifiedDrawUse} from './segment-source';
import {shanghaiDay} from '../usage/rules';
import {gapWindow,monthlyGaps} from './flex-gaps';
import {drawUsageBoundary,flexClockRow} from './usage-clock';

type Tx=Prisma.TransactionClient;
function valid(value:unknown):asserts value{
 ensure(value,409,'DRAW_MONTH_SOURCE','请先核对累计用车时长、里程和原签每月额度');
}

export async function fundedDelivery(tx:Tx,orderId:string,at:Date,resumed=false){
 const proof=await verifiedDrawUse(tx,orderId,at);
 const {balance}=await flexAccount(tx,proof,at,false);
 ensure((resumed?balance.state==='PAUSED'&&balance.earliestResumeAt&&+at>=balance.earliestResumeAt:balance.state==='RETURNED')&&balance.totalLeftMs&&balance.paidLeftMs&&!balance.unpaidUsedMs&&balance.expiresAt&&+at<balance.expiresAt,
  409,'DRAW_ADVANCE_REQUIRED','请先核对当前订阅月的预付余额和实际交还');
 // Only used inside the delivery transaction. The replay above also verified
 // the order's signed subscription and complete physical exchange history.
 return {balance,reservationId:proof.r.id,signed:proof.signed};
}

export async function reconnectMonth(tx:Tx,a:VehicleAssignment,source:Awaited<ReturnType<typeof fundedDelivery>>){
 const {balance,reservationId}=source;
 if(balance.usedMs%flexMillis.period===0)await activeMonth(tx,a,reservationId,balance.paidMonths,+a.startAt);
 else await continuePaidMonth(tx,a,balance);
}

// Create a service month only at actual handover or on a verified through-going
// payment. A pending bill, an empty driveway and a draw open no mileage periods.
export async function activeMonth(tx:Tx,assignment:VehicleAssignment,reservationId:string,sequence:number,anchor:number){
 const {orderId,deliveryHandoverId,customerId}=assignment;
 const account=await tx.usageAccount.findUnique({where:{orderId},include:{order:true,periods:{orderBy:{sequence:'asc'}}}});
 valid(account&&account.policyVersion===flexRule&&account.customerId===customerId&&deliveryHandoverId);
 const pricing=freezeUsagePricing(account.order.finalPlanSnapshot);
 valid(canonicalHash(pricing)===canonicalHash(account.pricingSnapshot));
 const slot=flexClockRow(reservationId,deliveryHandoverId,anchor,sequence,pricing);
 if(account.periods.length===sequence){
  valid(canonicalHash(account.periods[sequence-1].pricingSnapshot)===canonicalHash(slot.pricingSnapshot));
  return;
 }
 const previous=account.periods.at(-1),limit=previous&&drawUsageBoundary(previous);
 valid(sequence>1&&sequence===account.periods.length+1&&limit&&limit.end<=anchor&&anchor>=+assignment.startAt&&
  (!assignment.endAt||+assignment.endAt>anchor));
 await tx.usagePeriod.create({data:{...slot,accountId:account.id,orderId,
  ...(+assignment.startAt===anchor?{startReadingKm:assignment.startReadingKm}:{})}});
}


// Extend only the unsettled period containing the delivery. The signed price,
// the customer’s original mileage allowance and previous readings never change.
export async function continuePaidMonth(tx:Tx,a:VehicleAssignment,balance:FlexBalance){
 const sequence=Math.floor(balance.usedMs/flexMillis.period)+1;
 const p=await tx.usagePeriod.findUnique({where:{orderId_sequence:{orderId:a.orderId,sequence}},include:{account:true}});
 const b=p&&drawUsageBoundary(p);
 valid(p&&b&&p.account.policyVersion===flexRule&&p.account.customerId===a.customerId&&
  !p.settledAt&&!p.billId&&!['CANCELLED','SETTLED'].includes(p.status)&&balance.paidMonths===sequence);
 const legs=await tx.vehicleAssignment.findMany({where:{orderId:a.orderId},orderBy:{startAt:'asc'}});
 valid(legs.at(-1)?.id===a.id&&canonicalHash(monthlyGaps(legs.slice(0,-1),b.start))===canonicalHash(p.drawGaps??[]));
 const gaps=monthlyGaps(legs,b.start);
 const end=gapWindow(gaps.length?gaps:null,b.start).until;
 valid(end===+a.startAt+balance.paidLeftMs);
 if(end===b.end)return;
 valid(end>b.end&&gaps.at(-1)?.back===a.id);
 const endDate=new Date(shanghaiDay(new Date(end)));
 await tx.usagePeriod.update({where:{id:p.id,revision:p.revision},data:{drawGaps:gaps,
  endDate,effectiveEndDate:endDate,revision:{increment:1}}});
}

export async function activateThroughUsage(tx:Tx,orderId:string,now:Date){
 const ref=await tx.luxuryDrawAdvance.findFirst({where:{orderId,bill:{status:'PAID'}},orderBy:{sequence:'desc'}});
 const use=(ref?.source as {kind?:string})?.kind;
 if(!ref||(use!=='ACTIVE'&&use!=='DESIGNATED'))return false;
 const proof=await verifiedDrawUse(tx,orderId,now);
 const {balance}=await flexAccount(tx,proof,now,false);
 if(balance.state!=='ACTIVE'||balance.paidMonths!==ref.sequence)return false;
 const current=proof.assignments.at(-1);
 valid(current&&!current.endAt&&proof.order.currentAssignmentId===current.id);
 const anchor=+now-(balance.usedMs-(ref.sequence-1)*flexMillis.period);
 await activeMonth(tx,current,proof.r.id,ref.sequence,anchor);
 await openSegments(tx,current);
 return true;
}
