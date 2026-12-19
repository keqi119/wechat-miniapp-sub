import type {Bill,Order,Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireContractReady} from '../offline-documents/readiness';
import {resolveUsagePricing,usageExcessAmount} from '../usage/pricing';
import {segmentEvidence} from '../vehicle-changes/segment-evidence';
import {meterWindow} from './terminal-boundary';
import {drawPosting} from './maturity-receipt';
import {flexAccount} from './flex-account';
import {flexMillis,flexRule} from './flex-policy';
import {verifiedDrawUse} from './segment-source';
import {drawUsageBoundary} from './usage-clock';
import {assertDrawReadings,verifiedReadings} from './usage-guards';

type Tx=Prisma.TransactionClient;
type Phase='PUBLISH'|'PAY'|'CAPTURE';

export function drawMileageBill(bill:Pick<Bill,'type'>,order:Pick<Order,'businessKind'|'finalPlanSnapshot'>){
 const plan=order.finalPlanSnapshot as {blindBoxPackageSnapshot?:{ruleVersionId?:string}}|null;
 return order.businessKind==='LUXURY_BLIND_BOX'&&bill.type==='MILEAGE_EXCESS'&&
  plan?.blindBoxPackageSnapshot?.ruleVersionId===flexRule;
}
function valid(value:unknown):asserts value{
 ensure(value,409,'DRAW_MILEAGE_SOURCE','请重新核对本单订阅月、已冻结的交接读数和超里程账单');
}

// An odometer carried across a month must be the last frozen reading of that
// assignment. It cannot be inferred from a different car or a fleet total.
async function previousMeter(tx:Tx,accountId:string,sequence:number,assignmentId:string,startAt:Date){
 const row=await tx.usageSegment.findFirst({where:{assignmentId,period:{accountId,sequence:sequence-1,status:'SETTLED'}},
  include:{assignment:true,period:true},orderBy:{startAt:'desc'}});
 valid(row&&row.status==='FROZEN'&&row.readingId&&!row.endHandoverId&&!row.endAt&&
  row.startReadingKm!==null&&row.endReadingKm!==null&&drawUsageBoundary(row.period)?.end===+startAt);
 const evidence=await segmentEvidence(tx,row,row.startReadingKm);
 valid(row.frozenHash===evidence.frozenHash);
 await verifiedReadings(tx,[row],row.period,row.assignment.customerId,+startAt);
 return row.endReadingKm;
}

export async function guardDrawMileage(tx:Tx,bill:Bill,order:Order,now:Date,phase:Phase,paidAt?:Date){
 if(phase==='PAY')ensure(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true'&&
  process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED==='true',503,'DRAW_MILEAGE_DISABLED','超里程付款暂未开放');
 valid(drawMileageBill(bill,order)&&order.originAppId===luxuryAppId&&order.contractMode==='ELECTRONIC'&&
  ['ACTIVE','SETTLING'].includes(order.status)&&bill.orderId===order.id&&bill.customerId===order.customerId&&
  !bill.serviceStageId&&!bill.luxurySegmentId&&bill.amount>0&&bill.paidAmount===0&&bill.createdBy&&
  bill.reviewedBy&&bill.reviewedBy!==bill.createdBy&&bill.reviewedAt&&bill.reviewedAt<=now&&
  bill.status===(phase==='PUBLISH'?'REVIEWED':'PENDING'));
 // Money captured before a switch closes is still reconciled. A wrong source
 // or timestamp goes to manual reconciliation instead of unlocking usage.
 if(phase==='CAPTURE')valid(paidAt&&paidAt<=now&&paidAt>=bill.reviewedAt);
 const rows=await tx.usagePeriod.findMany({where:{billId:bill.id},take:2,
  include:{account:true,segments:{orderBy:{startAt:'asc'},include:{assignment:true}}}});
 const [p]=rows;
 valid(rows.length===1&&p.status==='SETTLED'&&p.orderId===order.id&&p.sequence===bill.sequence&&
  p.settledAt&&p.settledAt<=bill.reviewedAt&&p.settlementKey&&p.excessAmount===bill.amount&&p.packUsedKm===0);
 const pricing=resolveUsagePricing(order,p.account,p);
 const span=drawUsageBoundary(p);
 valid(span&&!span.limited&&p.segments.length);
 await requireContractReady(tx,order.id,'PAYMENT');
 const proof=await verifiedDrawUse(tx,order.id,now,{appId:luxuryAppId,customerId:order.customerId});
 const view=await flexAccount(tx,proof,now,false);
 const month=view.segments[0]?.months[p.sequence-1];
 valid(month&&!month.readingPending&&month.from===span.start&&month.to===span.end&&month.allowance===pricing.baseAllowanceKm);
 const window=meterWindow(proof,month,month.usedMs<flexMillis.period?await drawPosting(tx,p.orderId):null);
 valid(window.end<=+p.settledAt&&month.verifiedKm===p.usedKm&&p.baseUsedKm===window.allowance&&
  p.excessKm===month.verifiedKm-window.allowance&&p.excessKm>0&&usageExcessAmount(p.excessKm,pricing.excessPriceAmount)===bill.amount);
 const files=await verifyFrozenMeter(tx,p,proof,span.start,window.end);
 valid(files.length&&canonicalHash(files)===canonicalHash(bill.evidenceFileIds));
}

type WithDrives=Prisma.UsagePeriodGetPayload<{include:{segments:{include:{assignment:true}}}}>;
export async function verifyFrozenMeter(tx:Tx,p:WithDrives,proof:Awaited<ReturnType<typeof verifiedDrawUse>>,from:number,to:number){
 valid(p.segments.length);
 const first=p.segments[0];
 const carry=+first.assignment.startAt<from?await previousMeter(tx,p.accountId,p.sequence,first.assignmentId,first.startAt):null;
 assertDrawReadings(p,proof.assignments,p.segments,{carry},to===drawUsageBoundary(p)?.end?undefined:to);
 await verifiedReadings(tx,p.segments,p,proof.order.customerId,to);
 const files=new Set<string>();
 valid(p.startReadingKm===first.startReadingKm);
 for(const row of p.segments){
  valid(row.startReadingKm!==null&&!!row.readingId!==!!row.endHandoverId);
  const evidence=await segmentEvidence(tx,row,row.startReadingKm);
  valid(evidence.frozenHash===row.frozenHash);
  for(const file of evidence.ids)files.add(file);
 }
 return [...files];
}
