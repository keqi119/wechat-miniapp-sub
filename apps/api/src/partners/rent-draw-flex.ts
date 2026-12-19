import type {Prisma} from '@prisma/client';
import {billBalanceInclude} from '../billing/bill-balance';
import {canonicalHash} from '../customers/types';
import {drawTerminalRent} from './rent-draw-terminal';
import {historicalFunds,verifiedIntent} from '../luxury-blindbox/flex-advance-funding';
import {advancePayment} from '../luxury-blindbox/flex-advance-policy';
import {monthlyGaps} from '../luxury-blindbox/flex-gaps';
import {monthStart} from '../luxury-blindbox/flex-month-views';
import {pauseLog} from '../luxury-blindbox/flex-pause-events';
import {flexDeadline,flexMillis,flexRule} from '../luxury-blindbox/flex-policy';
import {verifiedDrawUse,type DrawUse} from '../luxury-blindbox/segment-source';
import {drawUsageBoundary,flexClockRow} from '../luxury-blindbox/usage-clock';
import {day,shanghaiDay} from '../usage/rules';
import type {SignedDrawSource} from './rent-draw-preview';
import {monthSource,paidBaseRent,type BaseRentFunds} from './rent-service-funds';
import {projectServiceMonth,elapsedClock,serviceMonthsTouched,serviceSlots} from './rent-service-month';
import {reviewedSupplies,verifyReceiptSources,type Reader,type Verified} from './rent-service-source';

type Tx=Prisma.TransactionClient;
// Only the original receipt of this service month can fund its base rent.
// A later advance, deposit refund or minimum commitment has no claim on it.
async function receipt(tx:Tx,proof:DrawUse,source:SignedDrawSource,month:number,now:Date,due?:ReadonlyMap<string,string>){
 const {orderId,customerId}=proof.signed;
 if(month===1)return {funds:await source.monthlyReceipt(1,due),intent:null};
 const raw=await tx.bill.findFirst({where:{orderId,customerId,type:'SUBSCRIPTION',sequence:month},
  include:{...billBalanceInclude,drawAdvance:true}});
 monthSource(raw&&raw.drawAdvance&&raw.drawAdvance.billId===raw.id&&raw.drawAdvance.sequence===month);
 const b=due?historicalFunds(raw,due):raw;
 const intent=verifiedIntent(proof,raw.drawAdvance);
 const funds=await verifyReceiptSources(tx,orderId,b,paidBaseRent(b,orderId,customerId,source.r.packageSnapshot.monthlyFen,+now));
 const valid=funds.verified&&!funds.depositFen&&funds.cashFen===b.amount&&source.payer&&advancePayment(intent,b,source.payer);
 const hold:BaseRentFunds={...funds,verified:false,cashFen:0,depositFen:0,payments:[]};
 return {funds:valid?funds:hold,intent:intent.sourceHash};
}

function verifiedMonth(proof:DrawUse,source:SignedDrawSource,month:number,now:Date){
 const {pricing,account,r}=source;
 const p=account.periods[month-1];
 monthSource(p&&p.orderId===proof.order.id&&p.sequence===month&&p.status!=='CANCELLED');
 const {anchor,deliveryId}=monthStart(proof,month,now);
 const expected=flexClockRow(r.id,deliveryId,anchor,month,pricing);
 const span=drawUsageBoundary(p),gaps=monthlyGaps(proof.assignments,anchor);
 monthSource(span&&span.start===anchor&&canonicalHash(expected.pricingSnapshot)===canonicalHash(p.pricingSnapshot)&&
  canonicalHash(p.drawGaps??[])===canonicalHash(gaps));
 return {anchor,limit:span.end,gaps,pricing:p.pricingSnapshot};
}

export async function flexDrawRent(tx:Tx,reader:Reader,focus:Verified,now:Date,source:SignedDrawSource){
 const {orderId,customerId}=focus.drive;
 const {r,signed,initial,account,pricing}=source;
 const proof=await verifiedDrawUse(tx,orderId,now);
 const first=proof.assignments[0];
 monthSource(first&&proof.r.id===r.id&&proof.signed.contractId===signed.contractId&&proof.signed.ruleVersionId===flexRule&&
  proof.facts.terms.totalMonths===r.segmentMonths&&first.deliveryHandoverId===initial.deliveryHandoverId&&
  +first.startAt===+initial.deliveredAt&&day(account.startedOn)===shanghaiDay(first.startAt)&&
  pricing.policyVersion===flexRule);
 const log=await pauseLog(tx,proof);
 // R5 keeps a single reservation across physical returns, rotations and
 // designated vehicles. The actual assignment is the unique clock leg.
 const expiry=new Date(flexDeadline(+first.startAt,r.segmentMonths));
 const clock=elapsedClock(proof.assignments.map(a=>({segmentId:a.id,deliveredAt:a.startAt,returnedAt:a.endAt})),
  expiry,r.segmentMonths,flexMillis.period,+now);
 const leg=(d:Verified['drive'])=>({...d,segmentId:d.id});
 // A late handback may extend past the final funded period. Its overrun
 // is assessed separately. Never infer a renewal from physical custody.
 const touched=serviceMonthsTouched(clock,leg(focus.drive));
 const months=touched.filter(month=>month<=account.periods.length);
 monthSource(months.length);
 if(touched.length>months.length){
  const missing=await tx.bill.findFirst({where:{orderId,type:'SUBSCRIPTION',sequence:{in:touched.slice(months.length)},
   OR:[{status:'PAID'},{paidAmount:{gt:0}},{payments:{some:{status:'SUCCEEDED'}}}]},select:{id:true}});
  monthSource(!missing);
 }
 const original=await reviewedSupplies(tx,reader,focus,now,serviceSlots(clock,months),d=>{
  const a=proof.assignments.find(a=>a.id===d.id);
  monthSource(a&&a.endAt&&a.vehicleId===d.vehicleId&&+a.startAt===d.startAt&&+a.endAt===d.endAt&&
   d.segmentId===r.id&&['DRAW','DESIGNATED'].includes(d.source));
 });
 const supplies=original.map(s=>({...s,drive:leg(s.drive)}));
 const result=[];
 for(const month of months){
  const period=verifiedMonth(proof,source,month,now);
  const slices=serviceSlots(clock,[month]);
  const used=slices.reduce((total,s)=>total+s.end-s.start,0);
  const closing=proof.order.status==='COMPLETED'&&used<flexMillis.period?
   await drawTerminalRent(tx,proof,now,log,month):undefined;
  const {funds,intent}=await receipt(tx,proof,source,month,now,closing?.due);
  closing?.verify(funds);
  const projected=projectServiceMonth({orderId,customerId,subscriptionId:r.id,month,clock,funds,supplies,terminal:closing?.terminal});
  // At the exact restart instant the new leg has zero length. Its
  // handover closes the gap, without adding a millisecond of service.
  const start=slices[0].start,end=Math.max(slices[slices.length-1].end,period.gaps.at(-1)?.to??0);
  const gapMs=period.gaps.reduce((n,g)=>n+g.to-g.from,0);
  monthSource(funds.billSequence===month&&period.anchor===start&&end<=period.limit&&end-start===projected.usedMs+gapMs);
  const basis={rule:'R5_DRAW_30D' as const,from:new Date(start).toISOString(),to:new Date(end).toISOString(),
   billingMs:flexMillis.period,gapMs};
  const sourceHash=canonicalHash({schema:'DRAW_SERVICE_MONTH_C03_R5_V1',base:projected.sourceHash,basis,period,intent,
   archive:source.archive,contract:signed.contractId,packageHash:r.packageHash});
  result.push({data:{...projected,...basis,sourceHash},payments:funds.payments});
 }
 return result;
}
