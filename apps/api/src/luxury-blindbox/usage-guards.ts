import type {Prisma,UsagePeriod,UsageSegment,VehicleAssignment} from '@prisma/client';
import {ensure} from '../common/errors';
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
 const {order,original,ledger,custodies,assignments}=await segmentProof(tx,p.orderId,now);
 const s=ledger.segments.find(row=>row.id===b.reservationId);
 const first=custodies.find(c=>c.segmentReservationId===s?.id);
 const month=s?.months.find(m=>m.month===p.sequence);
 valid(s&&first&&s.id===original.reservationId&&month?.state==='FULL'&&month.from===b.start&&month.to===b.end);
 const periods=await tx.usagePeriod.findMany({where:{orderId:p.orderId,accountId:p.accountId},orderBy:{sequence:'asc'}});
 const source=drawSlotSource(periods,{id:s.id,startsAt:new Date(s.reservedFrom),endsAt:new Date(s.limit),
  segmentMonths:s.reservedMonths},first,freezeUsagePricing(order.finalPlanSnapshot));
 valid(!source.legacy&&source.anchor===s.first);
 const rows=await tx.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
 assertDrawReadings(p,assignments,rows);
 for(const r of rows){
  if(r.endHandoverId)continue;
  const record=await tx.mileage.findUnique({where:{id:r.readingId!}});
  valid(record&&record.orderId===p.orderId&&record.customerId===order.customerId&&record.periodId===p.id&&
   record.segmentId===r.id&&record.assignmentId===r.assignmentId&&record.status==='APPROVED'&&
   record.reviewedBy&&record.readingKm===r.endReadingKm&&record.fileIds.length&&+record.recordedAt>=b.end);
 }
}
