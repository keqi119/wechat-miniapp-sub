import {monthlyMileageOpening,sliceFacts,type MileageOpening} from './monthly-mileage';
import {sharedMileageRule} from '../luxury-maincar/monthly-version';
import {requireReturnConfirmationOrRecovery} from '../luxury-subscription/recovery';
import {isMonthlyMainCar,prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {monthlySliceAllowance,monthlyUsageSlices} from '../luxury-subscription/monthly-source';
import {dateOnly} from '../billing/rules';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing} from './pricing';
import {periods,shanghaiDay,day} from './rules';
import {requireOnlineConfirmation,requireOnlineEvidence} from '../operations/online-handover';
import {currentSwapReceipt,swapReceiptMeteringSource} from '../vehicle-changes/swap-receipt';
export const segmentedMonthlyVersion='LUXURY_MAINCAR_MONTHLY_V1' as const;
export function monthlyReturnAllowance(base:number,fullDays:number,performedDays:number,voluntary:boolean){
 ensure(Number.isSafeInteger(base)&&base>=0&&base<=2147483647&&Number.isInteger(fullDays)&&fullDays>=28&&fullDays<=31&&Number.isInteger(performedDays)&&performedDays>=0&&performedDays<=fullDays,409,'MONTHLY_ALLOWANCE_SOURCE');
 return voluntary?Number((BigInt(base)*BigInt(performedDays)+BigInt(fullDays)-1n)/BigInt(fullDays)):base;
}
function physicalScope(order:any,segment:any,event:any,receipt=false){
 ensure(segment.orderId===order.id&&segment.customerId===order.customerId&&event.orderId===order.id&&event.customerId===order.customerId&&event.luxurySegmentId===segment.id&&event.actualAt&&Number.isFinite(+event.actualAt)&&event.actualAt<=new Date(Date.now()+300000)&&(receipt&&event.type==='SWAP_RETURN'||['CUSTOMER_CONFIRMED','COMPLETED'].includes(event.status))&&event.confirmationMode==='ONLINE_RECORD',409,'USAGE_SEGMENT_SOURCE');
}
export type SegmentReceiptPin={eventId:string;factHash:string;revision:number;assignmentId:string;handoverId:string};
async function verifyReturnEvidence(tx:any,event:any,pin?:SegmentReceiptPin){
 if(!pin){await requireReturnConfirmationOrRecovery(tx,await tx.handover.findUniqueOrThrow({where:{id:event.id}}));return;}
 ensure(event.type==='SWAP_RETURN'&&event.assignmentId===pin.assignmentId&&event.id===pin.handoverId,409,'USAGE_SEGMENT_RECEIPT_SOURCE');
 const e=await currentSwapReceipt(tx,event.changeId,true),latest=await tx.swapReceiptEvent.findFirst({where:{changeId:event.changeId},orderBy:{revision:'desc'}}),a=await tx.vehicleAssignment.findUnique({where:{id:pin.assignmentId}});
 ensure(e?.id===pin.eventId&&e.factHash===pin.factHash&&e.revision===pin.revision&&latest?.id===e.id&&e.orderId===event.orderId&&e.customerId===event.customerId&&e.assignmentId===pin.assignmentId&&e.handoverId===event.id&&+e.receivedAt===+event.actualAt&&e.readingKm===event.readingKm&&a?.status==='CLOSED'&&a.orderId===event.orderId&&a.customerId===event.customerId&&a.returnHandoverId===event.id,409,'USAGE_SEGMENT_RECEIPT_SOURCE');
 await requireOnlineEvidence(tx,await tx.handover.findUniqueOrThrow({where:{id:event.id}}));
 const proof=await swapReceiptMeteringSource(tx,{assignment:a,vehicleId:a.vehicleId,endHandoverId:event.id,endAt:event.actualAt,endReadingKm:event.readingKm});
 ensure(proof?.receipt.eventId===pin.eventId&&proof.receipt.factHash===pin.factHash,409,'USAGE_SEGMENT_RECEIPT_SOURCE');
}

/** Subscription rent months and metering row numbers are independent across pauses. */
export async function initializeMonthlyUsagePeriods(tx:any,order:any,segment:any,event:any,account:any,pricing:any){
 const slices=monthlyUsageSlices(segment,event.actualAt,segment.validUntil);
 const prior=await tx.usagePeriod.findMany({where:{luxurySegmentId:segment.id},orderBy:{segmentSequence:'asc'}});
 if(prior.length){
  ensure(prior.length===slices.length&&prior.every((p:any,i:number)=>p.orderId===order.id&&p.accountId===account.id&&p.segmentSequence===i+1&&
   canonicalHash(p.pricingSnapshot.monthlySlice)===canonicalHash(sliceFacts(segment,slices[i]))),409,'USAGE_SEGMENT_SOURCE');
  return account;
 }
 const last=await tx.usagePeriod.aggregate({where:{orderId:order.id},_max:{sequence:true}});
 for(const [i,row] of slices.entries()){
  const startDate=dateOnly(shanghaiDay(row.startsAt)),endDay=dateOnly(shanghaiDay(row.endsAt));
  const endDate=+endDay>+startDate?endDay:new Date(+startDate+86400000);
  await tx.usagePeriod.create({data:{accountId:account.id,orderId:order.id,luxurySegmentId:segment.id,sequence:(last._max.sequence??0)+i+1,
   segmentSequence:i+1,startDate,endDate,effectiveEndDate:endDate,pricingSnapshot:{...pricing,monthlySlice:sliceFacts(segment,row)},
   ...(i===0?{startReadingKm:event.readingKm}:{})}});
 }
 return account;
}

/** Caller owns the order/segment lock and the completed physical delivery. */
export async function initializeSegmentUsage(tx:any,order:any,segment:any,event:any){
 physicalScope(order,segment,event);ensure(event.type==='DELIVERY'&&['CONFIRMED','ACTIVE'].includes(segment.status)&&shanghaiDay(event.actualAt)===day(segment.startDate),409,'USAGE_SEGMENT_SOURCE');await requireOnlineConfirmation(tx,event);
 const pricing=freezeUsagePricing(order.finalPlanSnapshot);ensure(pricing.policyVersion===segmentedMonthlyVersion,409,'USAGE_SEGMENT_SOURCE');
 let account=await tx.usageAccount.findUnique({where:{orderId:order.id}});
 if(!account)account=await tx.usageAccount.create({data:{orderId:order.id,customerId:order.customerId,policyVersion:pricing.policyVersion,pricingSnapshot:pricing,startedOn:segment.startDate}});
 ensure(account.customerId===order.customerId&&account.policyVersion===pricing.policyVersion&&!account.returnedOn&&canonicalHash(account.pricingSnapshot)===canonicalHash(pricing),409,'USAGE_SEGMENT_SOURCE');
 if(isMonthlyMainCar(order))return initializeMonthlyUsagePeriods(tx,order,segment,event,account,pricing);
 const bills=await tx.bill.findMany({where:{orderId:order.id,customerId:order.customerId,luxurySegmentId:segment.id,type:'SUBSCRIPTION',status:{not:'VOID'}},orderBy:{sequence:'asc'}});
 ensure(bills.length===segment.months&&bills.every((v:any)=>v.amount===order.finalPlanSnapshot.monthlyFeeAmount),409,'USAGE_SEGMENT_BILLS');
 const rows=periods(day(segment.startDate),segment.months),prior=await tx.usagePeriod.findMany({where:{luxurySegmentId:segment.id},orderBy:{segmentSequence:'asc'}});
 ensure(day(rows.at(-1)!.endDate)===day(segment.endDate),409,'USAGE_SEGMENT_SOURCE');
 if(prior.length){ensure(prior.length===rows.length&&prior.every((p:any,n:number)=>p.orderId===order.id&&p.accountId===account.id&&p.sequence===bills[n].sequence&&p.segmentSequence===n+1&&day(p.startDate)===day(rows[n].startDate)&&day(p.endDate)===day(rows[n].endDate)),409,'USAGE_SEGMENT_SOURCE');return account;}
 for(let n=0;n<rows.length;n++)await tx.usagePeriod.create({data:{...rows[n],sequence:bills[n].sequence,segmentSequence:n+1,luxurySegmentId:segment.id,accountId:account.id,orderId:order.id,pricingSnapshot:pricing,...(n===0?{startReadingKm:event.readingKm}:{})}});
 return account;
}
/** Return only this segment. Never closes the annual usage account or future segments. */
export async function completeSegmentUsageReturn(tx:any,order:any,segment:any,event:any,receiptPin?:SegmentReceiptPin){
 physicalScope(order,segment,event,!!receiptPin);ensure(['RETURN','SWAP_RETURN'].includes(event.type)&&['ACTIVE','RETURNED'].includes(segment.status),409,'USAGE_SEGMENT_SOURCE');await verifyReturnEvidence(tx,event,receiptPin);
 const account=await tx.usageAccount.findUnique({where:{orderId:order.id}});ensure(account?.customerId===order.customerId&&account.policyVersion===segmentedMonthlyVersion&&!account.returnedOn,409,'USAGE_SEGMENT_SOURCE');
 const all=await tx.usagePeriod.findMany({where:{accountId:account.id,luxurySegmentId:segment.id,status:{not:'CANCELLED'}},orderBy:{segmentSequence:'asc'}}),at=+event.actualAt;
 const monthly=isMonthlyMainCar(order);
 if(monthly){
  const sub=await tx.luxurySubscription.findUnique({where:{orderId:order.id}});
  const slices=monthlyUsageSlices(segment,segment.actualDeliveryAt,sub.validUntil);
  ensure(sub.customerId===order.customerId&&slices.length===all.length&&all.every((p:any,i:number)=>
   canonicalHash(p.pricingSnapshot.monthlySlice)===canonicalHash(sliceFacts(segment,slices[i]))),409,'USAGE_SEGMENT_SOURCE');
 }
 const end=(p:any)=>Date.parse(monthly?p.pricingSnapshot.monthlySlice.endsAt:day(p.endDate)+'T00:00:00+08:00');
 const start=(p:any)=>Date.parse(monthly?p.pricingSnapshot.monthlySlice.startsAt:day(p.startDate)+'T00:00:00+08:00');
 const last=all.find((p:any)=>(start(p)<at||monthly&&start(p)===at)&&at<=end(p))??all.at(-1);ensure(last&&at>=start(all[0]),409,'USAGE_SEGMENT_RETURN_SOURCE');
 const early=at<end(last),reason=event.segmentReturnReason??'NORMAL_SEGMENT_END';
 if(reason==='CUSTOMER_BREACH')ensure(!!await requireReturnConfirmationOrRecovery(tx,await tx.handover.findUniqueOrThrow({where:{id:event.id}})),409,'RECOVERY_REVIEW_REQUIRED');
 ensure(!early||['CUSTOMER_VOLUNTARY','CUSTOMER_BREACH','PROVIDER_FAULT','LEGAL_TERMINATION'].includes(reason),409,'USAGE_RETURN_REASON_REQUIRED','提前还车须明确已核实责任原因');
 const fullDays=(end(last)-start(last))/86400000,performedDays=Math.min(fullDays,Math.max(1,Math.ceil((at-start(last))/86400000))),voluntary=['CUSTOMER_VOLUNTARY','CUSTOMER_BREACH'].includes(reason);
 const pricing=freezeUsagePricing(order.finalPlanSnapshot),allowanceKm=monthly?
  pricing.monthlyMileageRule===sharedMileageRule?pricing.baseAllowanceKm:monthlySliceAllowance(pricing.baseAllowanceKm,last.pricingSnapshot.monthlySlice.elapsedBeforeMs,Math.min(at,end(last))-start(last)):
  monthlyReturnAllowance(pricing.baseAllowanceKm,fullDays,performedDays,early&&voluntary);
 const earlyReturn={handoverId:event.id,actualReturnAt:event.actualAt.toISOString(),reason,fullDays,performedDays,...(receiptPin?{receiptPin}:{}),allowanceKm},sourceHash=canonicalHash(earlyReturn);
 if(last.status==='SETTLED'){ensure(!early&&last.endReadingKm===event.readingKm,409,'USAGE_RETURN_PERIOD_SETTLED');}
 else{
  const vehicleSegments=await tx.usageSegment.findMany({where:{periodId:last.id},orderBy:{startAt:'asc'}});
  for(const v of vehicleSegments.filter((s:any)=>s.assignmentId===event.assignmentId)){
   ensure(!v.endHandoverId||v.endHandoverId===event.id,409,'USAGE_SEGMENT_RETURN_SOURCE');
   ensure(v.startReadingKm===null||event.readingKm>=v.startReadingKm,409,'MILEAGE_REGRESSION');
   await tx.usageSegment.update({where:{id:v.id},data:{endAt:event.actualAt,endReadingKm:event.readingKm,endHandoverId:event.id,status:'READY',revision:{increment:1}}});
  }
  const ready=vehicleSegments.length>0&&vehicleSegments.every((v:any)=>v.assignmentId===event.assignmentId||v.status==='READY');
  await tx.usagePeriod.update({where:{id:last.id},data:{effectiveEndDate:early?new Date(shanghaiDay(event.actualAt)):last.endDate,pricingSnapshot:{...pricing,...(monthly?{monthlySlice:last.pricingSnapshot.monthlySlice}:{}),earlyReturn,earlyReturnHash:sourceHash},endReadingKm:event.readingKm,status:ready?'READY':'AWAITING_READING',revision:{increment:1}}});
 }
 await tx.usagePeriod.updateMany({where:{accountId:account.id,luxurySegmentId:segment.id,segmentSequence:{gt:last.segmentSequence},status:'OPEN'},data:{status:'CANCELLED',revision:{increment:1}}});
 const chargedMonths=monthly?Math.min(segment.months,Math.ceil((segment.snapshot.elapsedMs+Math.min(at,end(last))-+segment.actualDeliveryAt)/prepaidMonthMs)
  -Math.ceil(segment.snapshot.elapsedMs/prepaidMonthMs)):last.segmentSequence;
 return {accountId:account.id,lastPeriodId:last.id,chargedMonths,allowanceKm:earlyReturn.allowanceKm};
}
export async function readSegmentPeriodAllowance(tx:any,p:any,pricing:any){
 return (await readSegmentMeter(tx,p,pricing)).allowanceKm;
}
export async function readSegmentMeter(tx:any,p:any,pricing:any):Promise<{allowanceKm:number;opening?:MileageOpening}>{
 if(pricing.policyVersion!==segmentedMonthlyVersion)return {allowanceKm:pricing.baseAllowanceKm};
 const shared=pricing.monthlyMileageRule===sharedMileageRule;
 let opening:MileageOpening|undefined;
 ensure(!shared||p.pricingSnapshot?.monthlySlice,409,'MONTHLY_ALLOWANCE_SOURCE','本期里程月界缺失');
 const s=p.pricingSnapshot?.earlyReturn;
 let monthlyAllowance:number|undefined;
 if(p.pricingSnapshot?.monthlySlice){
  const segment=await tx.luxuryServiceSegment.findUnique({where:{id:p.luxurySegmentId}});
  const sub=await tx.luxurySubscription.findUnique({where:{orderId:p.orderId}});
  ensure(segment?.orderId===p.orderId&&segment.id===p.luxurySegmentId&&segment.customerId===sub?.customerId&&
   segment.subscriptionId===sub.id&&segment.snapshotHash===canonicalHash(segment.snapshot),409,'MONTHLY_ALLOWANCE_SOURCE');
  const row=monthlyUsageSlices(segment,segment.actualDeliveryAt,sub.validUntil)[p.segmentSequence-1];
  ensure(row&&canonicalHash(p.pricingSnapshot.monthlySlice)===canonicalHash(sliceFacts(segment,row)),409,'MONTHLY_ALLOWANCE_SOURCE');
  const end=s?Math.min(+row.endsAt,Date.parse(s.actualReturnAt)):+row.endsAt;
  ensure(shared===(sub.snapshot?.mainCarSnapshot?.monthlyMileageRule===sharedMileageRule),409,'MONTHLY_ALLOWANCE_SOURCE','请核对已签里程规则');
  if(shared){
   opening=await monthlyMileageOpening(tx,p,segment,sub,pricing);
   monthlyAllowance=pricing.baseAllowanceKm;
  }else monthlyAllowance=monthlySliceAllowance(pricing.baseAllowanceKm,row.elapsedBeforeMs,end-+row.startsAt);
 }
 if(!s)return {allowanceKm:opening?.allowanceAtStartKm??monthlyAllowance??pricing.baseAllowanceKm,opening};
 ensure(canonicalHash(s)===p.pricingSnapshot.earlyReturnHash,409,'MONTHLY_ALLOWANCE_SOURCE');
 const h=await tx.handover.findUnique({where:{id:s.handoverId}});ensure(h?.orderId===p.orderId&&h.luxurySegmentId===p.luxurySegmentId,409,'MONTHLY_ALLOWANCE_SOURCE');
 if(s.receiptPin){const e=await currentSwapReceipt(tx,h.changeId,true);ensure(e?.receivedAt.toISOString()===s.actualReturnAt,409,'MONTHLY_ALLOWANCE_SOURCE');await verifyReturnEvidence(tx,{...h,actualAt:e.receivedAt,readingKm:e.readingKm},s.receiptPin);}
 else{ensure(h.actualAt?.toISOString()===s.actualReturnAt&&h.status==='COMPLETED',409,'MONTHLY_ALLOWANCE_SOURCE');await requireReturnConfirmationOrRecovery(tx,h);}
 const value=monthlyAllowance??monthlyReturnAllowance(pricing.baseAllowanceKm,s.fullDays,s.performedDays,['CUSTOMER_VOLUNTARY','CUSTOMER_BREACH'].includes(s.reason));ensure(value===s.allowanceKm,409,'MONTHLY_ALLOWANCE_SOURCE');return {allowanceKm:opening?.allowanceAtStartKm??value,opening};
}
