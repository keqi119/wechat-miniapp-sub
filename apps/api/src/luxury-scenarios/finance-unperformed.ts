import {ensure} from '../common/errors';
import {roundedFen} from './pricing-types';
import {canonicalHash} from '../customers/types';
import {monthlyBillingPolicy} from '../luxury-subscription/monthly-policy';

export function unperformedPrincipal(gross:number,unused:number,priorEarned:number,priorUnused:number){
 ensure([gross,unused,priorEarned,priorUnused].every(v=>Number.isSafeInteger(v)&&v>=0)&&unused<=gross&&priorEarned+priorUnused<=gross,409,'EXIT_BILL_SOURCE');
 const effectiveReceivable=gross-priorEarned-priorUnused;
 const uncoveredUnused=Math.max(0,unused-priorUnused);
 const additionalReductionFen=Math.min(effectiveReceivable,uncoveredUnused);
 return {remainingEarnedFen:effectiveReceivable-additionalReductionFen,additionalReductionFen};
}

type AdjustmentRef={adjustmentId:string;lineId:string;direction:number;amount:number};

export async function unperformedBillSource(tx:any,bill:any,period:any,stopAt:string,unused:number){
 const first=Date.parse(period.startDate+'T00:00:00+08:00'),end=Date.parse(period.endDate+'T00:00:00+08:00'),stop=Date.parse(stopAt);
 const monthly=period.billingPolicy===monthlyBillingPolicy;
 if(monthly)ensure(period.billId===bill.id&&period.sequence===bill.sequence&&period.amount===bill.amount&&
  period.unusedAmount===unused&&period.stopAt===stopAt&&Array.isArray(period.parts),409,'EXIT_BILL_SOURCE');
 const adjustments=await tx.billAdjustment.findMany({where:{billId:bill.id},include:{line:{include:{settlement:true}}},orderBy:{id:'asc'}});
 const originals=new Map<string,any>(),byOriginal=new Map<string,AdjustmentRef[]>();
 for(const a of adjustments){
  const line=a.line;
  if(line.kind==='UNPERFORMED_SERVICE_REDUCTION')continue;
  ensure(a.billId===bill.id&&a.orderId===bill.orderId&&a.customerId===bill.customerId&&['TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_SERVICE_REMISSION'].includes(line.kind)&&
   [1,-1].includes(a.direction)&&line.direction===a.direction&&Number.isSafeInteger(a.amount)&&a.amount>0,409,'EXIT_BILL_SOURCE');
  const originalId=a.direction===1?line.id:line.sourceJson?.originalLineId;
  ensure(originalId,409,'EXIT_BILL_SOURCE');
  if(a.direction===1)originals.set(originalId,line);
  const postings=byOriginal.get(originalId)??[];
  postings.push({adjustmentId:a.id,lineId:line.id,direction:a.direction,amount:a.amount});
  byOriginal.set(originalId,postings);
 }
 const intervals=[];let priorEarned=0,priorUnused=0;
 if(bill.luxurySegmentId){
  const reductions=await tx.luxurySegmentBillReduction.findMany({where:{billId:bill.id}});
  for(const r of reductions){
   const carried=monthly&&r.reason==='ORDINARY_RESPONSIBILITY'&&r.source?.segmentId===r.segmentId&&
    period.parts.some((part:any)=>part.segmentId===r.segmentId&&part.segmentHash===r.source.segmentSnapshotHash);
   ensure(r.orderId===bill.orderId&&r.customerId===bill.customerId&&(carried||r.segmentId===bill.luxurySegmentId)&&
    r.sourceHash===canonicalHash(r.source)&&r.source.billId===bill.id&&r.source.amount===r.amount,409,'SEGMENT_REDUCTION_SOURCE');
   priorUnused+=r.amount;
  }
 }
 for(const [originalId,postings] of byOriginal){
  const original=originals.get(originalId);
  const f=original?.settlement.calculationJson.lines.find((l:any)=>l.key===original.lineKey);
  ensure(f,409,'EXIT_BILL_SOURCE');
  const windows=monthly?period.parts.map((part:any)=>({start:Date.parse(part.startsAt),end:Date.parse(part.endsAt)}))
   .filter((part:any)=>part.start<f.endAt&&part.end>f.startAt):[{start:first,end}];
  ensure(windows.length===1,409,'EXIT_BILL_SOURCE','请核对减免期间与实际交接的对应关系');
  const from=Math.max(windows[0].start,f.startAt),to=Math.min(windows[0].end,f.endAt);
  const netFen=postings.reduce((sum,p)=>sum+p.direction*p.amount,0);
  ensure(to>from&&Number.isSafeInteger(netFen)&&netFen>=0,409,'EXIT_BILL_SOURCE');
  const beforeStop=roundedFen(BigInt(netFen)*BigInt(Math.max(0,Math.min(stop,to)-from)),BigInt(to-from));
  const afterStop=netFen-beforeStop;
  priorEarned+=beforeStop;priorUnused+=afterStop;
  intervals.push({originalLineId:originalId,from,to,netFen,beforeStop,afterStop,postings});
 }
 return {grossFen:bill.amount,unusedFen:unused,priorEarned,priorUnused,intervals,...unperformedPrincipal(bill.amount,unused,priorEarned,priorUnused)};
}
