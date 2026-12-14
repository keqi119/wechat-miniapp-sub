import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {freezeUsagePricing} from '../usage/pricing';
import {readBlindBoxInitialFunds,blindBoxFundingInclude} from './reservations-funding';
import {segmentProof} from './segment-source';
import {drawSlotSource} from './usage-clock';
import {pauseNumbers} from './pause-policy';

type Tx=Prisma.TransactionClient;
type Verified=Awaited<ReturnType<typeof segmentProof>>;
function verify(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_PAUSE_SOURCE','请先核对本段实际交还凭据、服务月或里程记录');
}

export async function receiptProof(tx:Tx,data:Verified){
 const {ledger,custodies,order,original,assignments}=data;
 const s=ledger.segments[0],c=custodies.at(-1),last=assignments.at(-1);
 if(s.returned===null)return null;
 verify(c&&last&&c.assignmentId===last.id&&last.status==='CLOSED'&&order.currentAssignmentId===null&&
  c.returnKind==='SEGMENT_RETURN'&&c.returnHandoverId===last.returnHandoverId&&c.receiptEventId&&
  c.returnHandoverId&&c.segmentReservationId===original.reservationId&&last.endReadingKm!==null);
 const [receipt,h]=await Promise.all([
  tx.vehicleReceiptEvent.findUnique({where:{id:c.receiptEventId}}),
  tx.handover.findUnique({where:{id:c.returnHandoverId}}),
 ]);
 verify(h&&h.status==='COMPLETED'&&h.type==='RETURN'&&h.blindBoxLeg==='SEGMENT_RETURN'&&
  h.blindBoxAllocationId===c.allocationId&&h.orderId===order.id&&h.customerId===order.customerId&&
  h.assignmentId===last.id&&h.vehicleId===last.vehicleId&&h.confirmationMode==='PHYSICAL_RECEIPT'&&
  receipt?.isCurrent&&receipt.factHash&&receipt.evidenceFileIds.length&&receipt.orderId===order.id&&
  receipt.handoverId===h.id&&receipt.vehicleId===last.vehicleId&&receipt.assignmentId===last.id&&
  receipt.readingKm===last.endReadingKm&&+receipt.receivedAt===s.returned);
 await verifyReceiptFact(tx,receipt);
 return {custodyId:c.id,assignmentId:last.id,handoverId:h.id,receiptId:receipt.id,
  receiptHash:receipt.factHash,readingKm:receipt.readingKm,returnedAt:s.returned};
}

async function fundsProof(tx:Tx,data:Verified){
 const {order,original,signed}=data;
 const {segmentMonths,segmentRentFen,depositFen}=original.printFacts!;
 const [identity,bills,offsets]=await Promise.all([
  tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:order.customerId,appId:signed.appId}},select:{openId:true}}),
  tx.bill.findMany({where:{orderId:order.id,type:{in:['SUBSCRIPTION','DEPOSIT']}},include:blindBoxFundingInclude}),
  tx.depositApplication.count({where:{orderId:order.id}}),
 ]);
 const funds=readBlindBoxInitialFunds({orderId:order.id,customerId:order.customerId,appId:signed.appId,
  segmentMonths,expiresAt:new Date(original.expiresAt),packageSnapshot:{depositFen,monthlyFen:segmentRentFen/segmentMonths}},
  bills,identity?.openId??'',signed.effectiveAt);
 if(!funds||offsets)return null;
 const settlements=bills.flatMap(b=>b.payments.filter(p=>p.status==='SUCCEEDED').map(p=>({
  payment:p.id,billId:p.billId,amount:p.amount,customer:p.customerId,appId:p.appId,
  merchant:p.merchantId,payer:p.payerOpenId,transaction:p.providerTransactionId,paidAt:p.succeededAt!.toISOString(),
 }))).sort((a,b)=>a.payment<b.payment?-1:a.payment===b.payment?0:1);
 return {...funds,depositFen,segmentRentFen,cashHash:canonicalHash(settlements)};
}

export async function pauseSource(tx:Tx,data:Verified){
 const {ledger,custodies,order,original,signed}=data;
 const s=ledger.segments[0],facts=original.printFacts,first=custodies[0];
 verify(facts&&s&&s.id===original.reservationId&&original.baseAttachments?.handoverRules?.contentHash);
 const receipt=await receiptProof(tx,data);
 const live=order.status==='ACTIVE'&&!ledger.expired;
 const current=custodies.find(row=>!row.returnedAt);
 const inCar=live&&s.state==='IN_USE'&&!!current&&current.assignmentId===order.currentAssignmentId&&
  !s.flags.includes('RETURN_DUE');
 const usage=await tx.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'}});
 const clock=first?drawSlotSource(usage,{id:s.id,startsAt:new Date(s.reservedFrom),endsAt:new Date(s.limit),
  segmentMonths:s.reservedMonths},first,freezeUsagePricing(order.finalPlanSnapshot)):null;
 const funds=receipt?await fundsProof(tx,data):null;
 const preview=live&&receipt&&funds&&clock&&!clock.legacy?pauseNumbers(ledger,facts.segmentRentFen):null;
 const consent=preview?'我自愿提前结束本段用车并保留剩余订阅资格。按本单原签约定，本段已用不足一个服务月的部分按整月计算，未开始的预付月份保留。实际交还时间以收车凭据为准，待平台核对后生效。':null;
 const basis={version:'R4_B08_PAUSE_V1',consent,contractId:signed.contractId,packageHash:signed.packageHash,
  rulesHash:original.baseAttachments.handoverRules.contentHash,orderId:order.id,reservationId:s.id,
  total:ledger.total,expiresAt:ledger.expiresAt,limit:s.limit,first:s.first,paidMonths:s.reservedMonths,
  currentId:current?.id??null,receipt,preview,funds,segmentHash:receipt?canonicalHash(s):null};
 return {basis,sourceHash:canonicalHash(basis),inCar,live,usage,assignments:data.assignments,
  blocked:!live?'CLOSED':receipt&&!funds?'FUNDS':receipt&&!preview?'CHECK':!receipt&&!inCar?'HANDOVER':null};
}

// Future periods are projections. Never cancel a reading, a used month or a settled amount.
export async function closePauseProjections(tx:Tx,source:Awaited<ReturnType<typeof pauseSource>>){
 const {basis,usage}=source;
 verify(basis.preview&&basis.receipt);
 const unused=usage.slice(basis.preview.used);
 if(!unused.length)return;
 const ids=unused.map(p=>p.id);
 verify(unused.length===basis.preview.paidUnusedMonths&&unused.every(p=>
  p.status==='OPEN'&&p.readingId===null&&!p.billId&&!p.settledAt&&p.startReadingKm===null&&p.endReadingKm===null));
 const count=await tx.usagePeriod.updateMany({where:{orderId:basis.orderId,id:{in:ids},status:'OPEN',
  segments:{none:{}},mileages:{none:{}}},data:{status:'CANCELLED',revision:{increment:1},reviewNote:'本段已暂停，后续未用月份不新增里程额度'}});
 verify(count.count===ids.length);
}

// Only a real, verified receipt and the matching customer confirmation can
// close the shortened month. Keep the original signed calendar untouched.
export async function bindPauseMeter(tx:Tx,source:Awaited<ReturnType<typeof pauseSource>>,eventId:string){
 const {basis,usage,assignments}=source,{preview,receipt}=basis;
 verify(preview&&receipt);
 if(!preview.partial)return;
 const p=usage[preview.used-1];
 verify(p&&p.status==='AWAITING_READING'&&!p.readingId&&!p.billId&&!p.settledAt&&
  !p.drawPauseEventId&&p.endReadingKm===null&&p.orderId===basis.orderId);
 const data={drawPauseAt:new Date(receipt.returnedAt),drawPauseAllowanceKm:preview.allowance,
  drawPauseEventId:eventId,status:'READY' as const,endReadingKm:receipt.readingKm};
 const rows=await tx.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
 verify(rows.at(-1)?.endHandoverId===receipt.handoverId&&rows.every(r=>!r.readingId&&!!r.endHandoverId));
 const {assertDrawReadings}=await import('./usage-guards');
 assertDrawReadings({...p,...data},assignments,rows);
 const update=await tx.usagePeriod.updateMany({where:{id:p.id,orderId:p.orderId,revision:p.revision,
  status:'AWAITING_READING',readingId:null,drawPauseEventId:null,settledAt:null,billId:null},
  data:{...data,reviewNote:'本段实际收车，里程按已核对的服务天数折算',revision:{increment:1}}});
 verify(update.count===1);
}
