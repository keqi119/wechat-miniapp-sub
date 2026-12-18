import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {sharedMileageRule} from '../luxury-maincar/monthly-version';
import {readSegmentMeter} from '../usage/segmented';
import {resolveUsagePricing,usageExcessAmount} from '../usage/pricing';
import {segmentEvidence} from '../vehicle-changes/segment-evidence';
import {prepaidMonthMs} from './monthly-policy';

type Rate={baseAllowanceKm:number;excessPriceAmount:number};
type Month={month:number;usedMs:number};
function verified(ok:unknown):asserts ok{
 ensure(ok,409,'SUBSCRIPTION_EXIT_METER_REVIEW','请复核末月实际交还、冻结读数、已计超里程和原签额度');
}
const natural=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;

// Only the unfinished, actually started subscription month can be affected.
// A prepaid future month never changes the month whose allowance is prorated.
export function partialPersonalMonth<T extends Month>(reason:string,months:T[]){
 if(reason!=='PERSONAL')return;
 let found:T|undefined,ended=false;
 for(const [i,m] of months.entries()){
  verified(m.month===i+1&&Number.isSafeInteger(m.usedMs)&&m.usedMs>=0&&m.usedMs<=prepaidMonthMs&&(!ended||!m.usedMs));
  if(m.usedMs===prepaidMonthMs)continue;
  if(m.usedMs>0)found=m;
  ended=true;
 }
 return found;
}

export function exitMileageValue(rate:Rate,ms:number,usedKm:number,alreadyBilledKm:number){
 const {baseAllowanceKm:base,excessPriceAmount:price}=rate;
 verified([base,price,usedKm,alreadyBilledKm].every(natural)&&Number.isSafeInteger(ms)&&ms>0&&ms<prepaidMonthMs&&
  alreadyBilledKm===Math.max(0,usedKm-base));
 const full=BigInt(prepaidMonthMs),allowance=Number((BigInt(base)*BigInt(ms)+full-1n)/full);
 const added=Math.max(0,usedKm-allowance)-alreadyBilledKm;
 return {exitMileageUsedKm:usedKm,exitMileageAllowanceKm:allowance,exitMileageBilledKm:alreadyBilledKm,
  exitMileageAddedKm:added,exitMileagePriceAmount:price,exitMileageAmount:usageExcessAmount(added,price)};
}

async function frozenReadings(tx:any,order:any,period:any){
 const vehicles=await tx.usageSegment.findMany({where:{periodId:period.id},include:{assignment:true},
  orderBy:[{startAt:'asc'},{id:'asc'}]});
 verified(vehicles.length>0);
 const readings=[];
 let used=0;
 for(const v of vehicles){
  verified(v.status==='FROZEN'&&v.assignment.orderId===order.id&&v.assignment.customerId===order.customerId&&
   v.assignment.vehicleId===v.vehicleId&&natural(v.startReadingKm)&&natural(v.endReadingKm)&&v.endReadingKm>=v.startReadingKm&&
   v.frozenHash===(await segmentEvidence(tx,v,v.startReadingKm)).frozenHash);
  used+=v.endReadingKm-v.startReadingKm;
  readings.push({id:v.id,assignmentId:v.assignmentId,vehicleId:v.vehicleId,hash:v.frozenHash,km:v.endReadingKm-v.startReadingKm});
 }
 verified(used===period.usedKm);
 return readings;
}

type Part={periodId:string;segmentId:string;startsAt:string;endsAt:string;stopAt:string;usedMs:number};
export async function previewExitMileage(tx:any,order:any,termination:any,periods:any[]){
 const m=partialPersonalMonth<Month&{parts:Part[]}>(termination.reasonKind,termination.amounts.months);
 if(!m)return;
 verified(termination.receipt&&Array.isArray(m.parts)&&m.parts.length>0);
 const account=await tx.usageAccount.findUniqueOrThrow({where:{orderId:order.id}});
 const rate=resolveUsagePricing(order,account);
 verified(rate.monthlyMileageRule===sharedMileageRule);
 const inputs=[];
 let used=0,billed=0,elapsed=0,sequence=0;
 for(const part of m.parts){
  const p=periods.find(row=>row.id===part.periodId);
  verified(p&&p.luxurySegmentId===part.segmentId&&p.sequence>sequence&&p.status==='SETTLED'&&p.settledAt&&
   p.settlementKey&&part.endsAt===part.stopAt&&part.usedMs===Date.parse(part.endsAt)-Date.parse(part.startsAt)&&part.usedMs>=0);
  resolveUsagePricing(order,account,p);
  const v=p.pricingSnapshot.monthlyMileage,remaining=Math.max(0,rate.baseAllowanceKm-used),base=Math.min(remaining,p.usedKm);
  verified(v?.subscriptionMonth===m.month&&v.usedBeforeKm===used&&v.allowanceAtStartKm===remaining&&
   v.remainingMonthKm===remaining-base&&natural(p.usedKm)&&p.baseUsedKm===base&&p.packUsedKm===0&&p.excessKm===p.usedKm-base&&
   p.excessAmount===usageExcessAmount(p.excessKm,rate.excessPriceAmount)&&!!p.billId===(p.excessAmount>0));
  if(p.billId){
   const b=await tx.bill.findUnique({where:{id:p.billId}});
   verified(b?.orderId===order.id&&b.customerId===order.customerId&&b.type==='MILEAGE_EXCESS'&&b.status!=='VOID'&&
    b.luxurySegmentId===p.luxurySegmentId&&b.sequence===p.sequence&&b.amount===p.excessAmount);
  }
  const readings=await frozenReadings(tx,order,p);
  inputs.push({periodId:p.id,revision:p.revision,settledAt:p.settledAt.toISOString(),usageHash:canonicalHash(p.pricingSnapshot),
   billId:p.billId,readings});
  used+=p.usedKm;billed+=p.excessKm;elapsed+=part.usedMs;sequence=p.sequence;
 }
 // Recheck the last handover and the entire opening chain using the normal monthly meter.
 const last=periods.find(p=>p.sequence===sequence);
 const {opening}=await readSegmentMeter(tx,last,rate);
 verified(elapsed===m.usedMs&&opening?.subscriptionMonth===m.month&&opening.usedBeforeKm===used-last.usedKm&&
  periods.filter(p=>p.pricingSnapshot?.monthlyMileage?.subscriptionMonth===m.month).length===inputs.length);
 return {month:m.month,usedMs:m.usedMs,inputs,summary:exitMileageValue(rate,elapsed,used,billed)};
}
