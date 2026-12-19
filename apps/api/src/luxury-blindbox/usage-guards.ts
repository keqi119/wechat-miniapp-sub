import type {Prisma,UsagePeriod,UsageSegment,VehicleAssignment} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing} from '../usage/pricing';
import {drawPosting} from './maturity-receipt';
import {meterWindow} from './terminal-boundary';
import {flexRule,flexMillis} from './flex-policy';
import {drawReceiptReady,drawSlotSource,drawUsageBoundary} from './usage-clock';

type Supply=Pick<VehicleAssignment,'id'|'vehicleId'|'startAt'|'startReadingKm'|'endAt'|'endReadingKm'|'returnHandoverId'>;
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_MONTH_EVIDENCE','须按实际交车核对完整服务月、每辆车的仪表和实车归还凭证');
}

export function assertDrawReadings(p:Parameters<typeof drawUsageBoundary>[0],drives:Supply[],rows:UsageSegment[],frozen?:{carry:number|null},through?:number){
 const slot=drawUsageBoundary(p);
 valid(slot&&drawReceiptReady(p,rows,frozen?'FROZEN':'READY',through));
 const b={start:slot.start,end:through??slot.end};
 const included=drives.filter(a=>+a.startAt<b.end&&(!a.endAt||+a.endAt>b.start));
 valid(included.length===rows.length);
 for(const [i,r] of rows.entries()){
  const a=included[i],stops=a.endAt&&+a.endAt<=b.end;
  valid(a.id===r.assignmentId&&a.vehicleId===r.vehicleId&&+r.startAt===Math.max(+a.startAt,b.start)&&
   (+a.startAt>=b.start?r.startReadingKm===a.startReadingKm:r.startReadingKm===(frozen?.carry??null))&&
   r.endReadingKm!==null&&r.endReadingKm>=a.startReadingKm&&(a.endReadingKm===null||r.endReadingKm<=a.endReadingKm));
  if(stops)valid(r.endAt&&+r.endAt===+a.endAt!&&r.endHandoverId&&r.endHandoverId===a.returnHandoverId&&r.endReadingKm===a.endReadingKm);
  else valid(!r.endAt&&!r.endHandoverId&&r.readingId);
 }
}

export async function verifyDrawMonth(tx:Prisma.TransactionClient,p:UsagePeriod,now:Date,requireTerminal=false){
 const b=drawUsageBoundary(p);
 valid(b&&!b.limited);
 const {segmentProof,verifiedDrawUse}=await import('./segment-source');
 if((p.pricingSnapshot as {policyVersion?:string})?.policyVersion===flexRule){
  const proof=await verifiedDrawUse(tx,p.orderId,now);
  const {flexAccount}=await import('./flex-account');
  const view=await flexAccount(tx,proof,now,false);
  const month=view.segments[0].months[p.sequence-1];
  const row=await tx.usagePeriod.findUnique({where:{id:p.id}});
  valid(month&&!month.readingPending&&month.from===b.start&&month.to===b.end&&
   row&&row.orderId===p.orderId&&row.sequence===p.sequence&&row.accountId===p.accountId&&row.revision===p.revision&&
   canonicalHash(row.drawGaps??[])===canonicalHash(p.drawGaps??[])&&canonicalHash(row.pricingSnapshot)===canonicalHash(p.pricingSnapshot));
  const segments=await tx.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
  const window=meterWindow(proof,month,month.usedMs<flexMillis.period?await drawPosting(tx,p.orderId):null);
  valid(+now>=window.end&&(!requireTerminal||window.short));
  assertDrawReadings(p,proof.assignments,segments,undefined,window.short?window.end:undefined);
  await verifiedReadings(tx,segments,p,proof.order.customerId,window.end);
  return window.allowance;
 }
 valid(!requireTerminal&&now.getTime()>=b.end);
 const proof=await segmentProof(tx,p.orderId,now);
 const {order,original,ledger,custodies,assignments}=proof;
 const s=ledger.segments.find(row=>row.id===b.reservationId);
 const first=custodies.find(c=>c.segmentReservationId===s?.id);
 const month=s?.months.find(m=>m.month===p.sequence);
 const approval=b.pause;
 valid(s&&first&&s.id===original.reservationId&&month&&month.from===b.start&&month.to===b.nominalEnd);
 if(approval){
  valid(month.state==='PARTIAL'&&!s.flags.length&&month.allowance===approval.allowance&&
   s.returned===b.end&&b.end===approval.returnedAt&&p.endReadingKm!==null);
  const {pauseHistory}=await import('./pause-service');
  const {receiptProof}=await import('./pause-source');
  const {state,last}=await pauseHistory(tx,proof.signed,p.orderId,s.id);
  valid(state==='APPROVED'&&last&&last.id===approval.id&&last.action==='APPROVE');
  const source=last.source as Awaited<ReturnType<typeof import('./pause-source').pauseSource>>['basis'];
  const live=await receiptProof(tx,proof);
  valid(live&&source.receipt&&canonicalHash(live)===canonicalHash(source.receipt)&&
   live.readingKm===p.endReadingKm&&live.returnedAt===b.end&&
   source.contractId===proof.signed.contractId&&source.packageHash===proof.signed.packageHash&&
   source.rulesHash===original.baseAttachments?.handoverRules?.contentHash&&source.first===s.first&&
   source.preview?.partial===true&&source.preview.used===month.month&&
   source.preview.allowance===approval.allowance&&source.preview.monthDays===month.days&&
   source.preview.usedDays===month.serviceDays&&source.preview.returnedAt===b.end);
 }else valid(month.state==='FULL'&&month.to===b.end);
 const periods=await tx.usagePeriod.findMany({where:{orderId:p.orderId,accountId:p.accountId},orderBy:{sequence:'asc'}});
 const source=drawSlotSource(periods,{id:s.id,startsAt:new Date(s.reservedFrom),endsAt:new Date(s.limit),
  segmentMonths:s.reservedMonths},first,freezeUsagePricing(order.finalPlanSnapshot));
 valid(!source.legacy&&source.anchor===s.first);
 const rows=await tx.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
 assertDrawReadings(p,assignments,rows);
 if(approval)valid(rows.every(row=>row.endHandoverId&&!row.readingId));
 await verifiedReadings(tx,rows,p,order.customerId,b.end);
 return approval?.allowance;
}

export async function verifiedReadings(tx:Prisma.TransactionClient,rows:UsageSegment[],p:UsagePeriod,customerId:string,end:number){
 for(const r of rows){
  if(r.endHandoverId)continue;
  const record=await tx.mileage.findUnique({where:{id:r.readingId!}});
  valid(record&&record.orderId===p.orderId&&record.customerId===customerId&&record.periodId===p.id&&
   record.segmentId===r.id&&record.assignmentId===r.assignmentId&&record.status==='APPROVED'&&
   record.reviewedBy&&record.readingKm===r.endReadingKm&&record.fileIds.length&&+record.recordedAt>=end);
 }
}
