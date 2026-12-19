import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing,usageExcessAmount} from '../usage/pricing';
import type {flexAccount} from './flex-account';
import {flexMillis} from './flex-policy';
import type {DrawUse} from './segment-source';
import {meterWindow} from './terminal-boundary';
import {assertDrawReadings} from './usage-guards';
import type {drawPosting} from './maturity-receipt';
import {verifyFrozenMeter} from './mileage-payment';

type Tx=Prisma.TransactionClient;
type Account=Awaited<ReturnType<typeof flexAccount>>;
type Month=Pick<Account['segments'][number]['months'][number],'month'|'allowance'|'verifiedKm'|'readingPending'|'usedMs'>;
type Period={sequence:number;status:string;usedKm:number|null;baseUsedKm:number|null;packUsedKm:number|null;
 excessKm:number|null;excessAmount:number|null;billId:string|null};
type Fee={sequence:number;status:string;id:string;type:string;amount:number};
type Problem='METER_PENDING'|'METER_CHANGED';
export function monthlyMeterProblem(m:Month,p:Period,price:number,bill:Fee|null):Problem|null{
 if(p.status!=='SETTLED')return 'METER_PENDING';
 const base=Math.min(m.verifiedKm,m.allowance),extra=m.verifiedKm-base;
 const fee=usageExcessAmount(extra,price);
 if(p.sequence!==m.month||m.readingPending||m.verifiedKm!==p.usedKm||p.baseUsedKm!==base||p.packUsedKm!==0||
    p.excessKm!==extra||p.excessAmount!==fee)return 'METER_CHANGED';
 if(!fee)return p.billId||bill?'METER_CHANGED':null;
 if(!bill||bill.id!==p.billId||bill.type!=='MILEAGE_EXCESS'||bill.sequence!==m.month||
    bill.amount!==fee||bill.status==='VOID')return 'METER_CHANGED';
 return bill.status==='PAID'?null:'METER_PENDING';
}

type Review={periodId:string;revision:number;usedKm:number;allowanceKm:number;excessFen:number};
export async function closureMeters(tx:Tx,proof:DrawUse,view:Account,post?:Awaited<ReturnType<typeof drawPosting>>){
 const {order}=proof;
 const [periods,fees]=await Promise.all([
  tx.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},
   include:{segments:{orderBy:{startAt:'asc'},include:{assignment:true}}}}),
  tx.bill.findMany({where:{orderId:order.id,type:'MILEAGE_EXCESS',status:{not:'VOID'}}})
 ]);
 const months=view.segments[0]?.months??[];
 const pricing=freezeUsagePricing(order.finalPlanSnapshot);
 const expected=Math.ceil(view.balance.usedMs/flexMillis.period);
 const facts=periods.map(p=>({id:p.id,revision:p.revision,state:p.status,billId:p.billId,
  settledAt:p.settledAt?+p.settledAt:null,used:p.usedKm,base:p.baseUsedKm,extra:p.excessKm,amount:p.excessAmount,
  drives:p.segments.map(s=>[s.id,s.revision,s.frozenHash])}));
 function result(reason?:Problem,pendingMonth?:number,meterReview?:Review){
  return {hash:canonicalHash(facts),reason,pendingMonth,meterReview};
 }
 if(!expected||months.length!==expected||periods.length!==expected)return result('METER_CHANGED');
 const detached=fees.find(f=>f.customerId!==order.customerId||!periods.some(p=>p.billId===f.id));
 if(detached)return result('METER_CHANGED',months.find(m=>m.month===detached.sequence)?.month);
 for(const [i,m] of months.entries()){
  const p=periods[i],fee=fees.find(f=>f.id===p.billId)??null;
  try{
   const window=meterWindow(proof,m,post);
   if(window.short&&['AWAITING_READING','OPEN','READY'].includes(p.status)&&!m.readingPending&&
     p.sequence===i+1&&!p.billId&&!p.settledAt&&!p.settlementKey){
    assertDrawReadings(p,proof.assignments,p.segments,undefined,window.end);
    return result('METER_PENDING',i+1,{periodId:p.id,revision:p.revision,usedKm:m.verifiedKm,allowanceKm:window.allowance,
     excessFen:usageExcessAmount(Math.max(0,m.verifiedKm-window.allowance),pricing.excessPriceAmount)});
   }
   const problem=monthlyMeterProblem({...m,allowance:window.allowance},p,pricing.excessPriceAmount,fee);
   if(problem)return result(problem,i+1);
   if(!p.settlementKey||!p.settledAt||!p.segments.length||p.sequence!==i+1||+p.settledAt<window.end)
    return result('METER_CHANGED',i+1);
   const evidence=await verifyFrozenMeter(tx,p,proof,m.from,window.end);
   if(fee&&(!fee.createdBy||!fee.reviewedBy||fee.createdBy===fee.reviewedBy||!fee.reviewedAt||
       canonicalHash(evidence)!==canonicalHash(fee.evidenceFileIds)))return result('METER_CHANGED',i+1);
  }catch(e){
   if(!(e instanceof HttpException)||e.getStatus()!==409)throw e;
   return result('METER_CHANGED',i+1);
  }
 }
 return result();
}
