import type {Prisma,UsagePeriod,UsageSegment,VehicleAssignment} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {freezeUsagePricing} from '../usage/pricing';
import {drawReceiptReady,drawSlotSource,drawUsageBoundary} from './usage-clock';

type Supply=Pick<VehicleAssignment,'id'|'vehicleId'|'startAt'|'startReadingKm'|'endAt'|'endReadingKm'|'returnHandoverId'>;
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_MONTH_EVIDENCE','须按实际交车核对完整服务月、每辆车的仪表和实车归还凭证');
}

export function assertDrawReadings(p:Parameters<typeof drawUsageBoundary>[0],drives:Supply[],rows:UsageSegment[]){
 const b=drawUsageBoundary(p);
 valid(b&&drawReceiptReady(p,rows));
 const included=drives.filter(a=>+a.startAt<b.end&&(!a.endAt||+a.endAt>b.start));
 valid(included.length===rows.length);
 for(const [i,r] of rows.entries()){
  const a=included[i],stops=a.endAt&&+a.endAt<=b.end;
  valid(a.id===r.assignmentId&&a.vehicleId===r.vehicleId&&+r.startAt===Math.max(+a.startAt,b.start)&&
   (+a.startAt>=b.start?r.startReadingKm===a.startReadingKm:r.startReadingKm===null)&&
   r.endReadingKm!==null&&r.endReadingKm>=a.startReadingKm&&(a.endReadingKm===null||r.endReadingKm<=a.endReadingKm));
  if(stops)valid(r.endAt&&+r.endAt===+a.endAt!&&r.endHandoverId&&r.endHandoverId===a.returnHandoverId&&r.endReadingKm===a.endReadingKm);
  else valid(!r.endAt&&!r.endHandoverId&&r.readingId);
 }
}

export async function verifyDrawMonth(tx:Prisma.TransactionClient,p:UsagePeriod,now:Date){
 const b=drawUsageBoundary(p);
 valid(b&&!b.limited&&now.getTime()>=b.end);
 const {segmentProof}=await import('./segment-source');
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
 for(const r of rows){
  if(r.endHandoverId)continue;
  const record=await tx.mileage.findUnique({where:{id:r.readingId!}});
  valid(record&&record.orderId===p.orderId&&record.customerId===order.customerId&&record.periodId===p.id&&
   record.segmentId===r.id&&record.assignmentId===r.assignmentId&&record.status==='APPROVED'&&
   record.reviewedBy&&record.readingKm===r.endReadingKm&&record.fileIds.length&&+record.recordedAt>=b.end);
 }
 return approval?.allowance;
}
