import {shanghaiDay} from '../usage/rules';
import {storedDate} from '../asset-costs/types';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {requireCurrentStaff} from '../auth/staff-session';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {refundStaff} from '../billing/refund-execution';
import {readBillBalance} from '../billing/bill-balance';
import {applyCompensation,currentCompensationTargets} from '../billing/credits';
import {reduceServiceBill} from '../billing/adjustments';
import {confirmedSource} from './exception-facts';
import {requireCurrentSettlementSource} from './exception-service';
import {lockCase,settlementDto} from './exception-views';
import {canonicalHash} from '../customers/types';
import {readSettlementRecovery,settlementJournal} from './settlement-amounts-backend';
import {roundedFen} from './pricing-types';

const input=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:z.string().min(8).max(128)}).strict();
const reductions=['TEMPORARY_PRICE_DIFFERENCE','NO_VEHICLE_SERVICE_REMISSION'];
const compensation=['TEMPORARY_COMPENSATION','NO_VEHICLE_COMPENSATION'];
const charges=['LATE_SURCHARGE','CONTINUED_UPGRADE','OCCUPIED_RENT'];
async function charge(tx:any,row:any,line:any,amount:number){
 const type='LUXURY_SETTLEMENT',max=await tx.bill.aggregate({where:{orderId:row.orderId,type},_max:{sequence:true}});
 const b=await tx.bill.create({data:{orderId:row.orderId,customerId:row.customerId,type,sequence:(max._max.sequence??0)+1,amount,description:line.direction===-1?'已确认结算更正':line.kind,createdBy:row.createdBy,reviewedBy:row.reviewedBy,reviewedAt:row.reviewedAt,status:'PENDING',dueDate:storedDate(shanghaiDay(row.confirmedAt))}});
 await tx.luxurySettlementLine.update({where:{id:line.id},data:{chargeBillId:b.id}});
}
const shanghaiMidnight=(d:Date)=>+d-8*3600000;

export async function executeLuxurySettlement(tx:any,actor:any,id:string,raw:unknown){
 const i=input.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury-settlements',true);await refundStaff(tx,actor);
 const ref=await tx.luxurySettlement.findUnique({where:{id}});ensure(ref,404,'NOT_FOUND');
 const ctx=await lockCase(tx,ref.caseId),scope={orderId:ctx.order.id,customerId:ctx.booking.customerId};
 return archiveCommand(tx,actor,id,'EXECUTE_LUXURY_SETTLEMENT',i,async()=>{
  const row=await tx.luxurySettlement.findUniqueOrThrow({where:{id}});
  ensure(row.revision===i.revision&&row.sourceHash===i.sourceHash,409,'SETTLEMENT_SOURCE_CHANGED');
  ensure(row.status==='CUSTOMER_CONFIRMED'&&row.reviewedAt&&row.reviewedBy&&row.confirmedAt&&row.customerRespondedAt,409,'SETTLEMENT_CONFIRMATION_REQUIRED');
  await assertIndependentStaffReview(tx,row.reviewedBy,[row.createdBy],'INDEPENDENT_FINANCE_REQUIRED');
  await requireCurrentSettlementSource(tx,ctx,row);
  const {s}=await confirmedSource(tx,ctx.booking);
  const {prior,reversals,keyFor,executable:lines,deferredLineKeys}=await settlementJournal(tx,row);
  const recovery=await readSettlementRecovery(tx,row);
  if(recovery.totalAmountFen){
   const consent=row.recoveryAcceptanceJson;
   ensure(consent?.recoveryHash===recovery.recoveryHash&&consent.customerId===row.customerId&&consent.sourceHash===row.sourceHash&&canonicalHash(consent.recoveryLines)===canonicalHash(recovery.recoveryLines)&&consent.totalAmountFen===recovery.totalAmountFen,409,'SETTLEMENT_RECOVERY_ACCEPTANCE_REQUIRED');
  }
  for(const reverse of reversals){
   let cancel=reverse.cancelAmount;
   const cancellations:{payoutId:string;amount:number}[]=[];
   for(const p of await tx.compensationPayout.findMany({where:{lineId:reverse.originalLineId,status:'RESERVED'},orderBy:{id:'asc'}})){
    const available=p.amount-p.cancelledAmount,part=Math.min(cancel,available);if(!part)continue;
    cancellations.push({payoutId:p.id,amount:part});cancel-=part;

   }
   ensure(!cancel,409,'PAYOUT_CHANGED');
   const line=await tx.luxurySettlementLine.create({data:{...scope,settlementId:id,lineKey:canonicalHash([row.sourceHash,reverse.originalLineId]),kind:reverse.kind,direction:-1,amount:reverse.amount,sourceJson:{...reverse,cancellations,recoveryHash:recovery.recoveryHash}}});
   for(const c of cancellations){
    const p=await tx.compensationPayout.findUniqueOrThrow({where:{id:c.payoutId}});
    await tx.compensationPayoutCancellation.create({data:{...scope,payoutId:p.id,lineId:line.id,amount:c.amount}});
    await tx.compensationPayout.update({where:{id:p.id},data:{cancelledAmount:{increment:c.amount},status:p.cancelledAmount+c.amount===p.amount?'CANCELLED':'RESERVED',revision:{increment:1}}});
   }
   let release=reverse.releaseAmount;
   for(const c of await tx.billCredit.findMany({where:{lineId:reverse.originalLineId},include:{releases:true,bill:true},orderBy:{id:'asc'}})){
    if(!release)break;
    const part=Math.min(release,c.amount-c.releases.reduce((n:number,r:any)=>n+r.amount,0));
    if(!part)continue;
    ensure(['PAID','PENDING'].includes(c.bill.status),409,'CREDIT_BILL_SOURCE');
    await tx.billCreditRelease.create({data:{...scope,creditId:c.id,lineId:line.id,amount:part}});
    const restored=await readBillBalance(tx,c.billId);
    if(restored.payableAmount)await tx.bill.update({where:{id:c.billId},data:{status:'PENDING'}});
    release-=part;
   }
   ensure(!release,409,'BILL_CREDIT_RELEASE_SOURCE');
   if(reverse.chargeBillId)await reduceServiceBill(tx,row,line,reverse.chargeBillId,reverse.amount,s.mainOwnerId,actor.id);
   for(const a of reverse.adjustmentReversals){
    await tx.billAdjustment.create({data:{...scope,lineId:line.id,billId:a.billId,amount:a.amount,direction:-1}});
    const b=await tx.bill.findUniqueOrThrow({where:{id:a.billId}}),balance=await readBillBalance(tx,b.id);
    ensure(b.status!=='VOID',409,'SETTLEMENT_CORRECTION_SOURCE');
    if(['PAID','PENDING'].includes(b.status))await tx.bill.update({where:{id:b.id},data:{status:balance.payableAmount?'PENDING':'PAID'}});
   }
   if(reverse.recoveryAmount&&!reverse.adjustmentReversals.length)await charge(tx,row,line,reverse.recoveryAmount);
  }
  const periods=await tx.usagePeriod.findMany({where:{orderId:scope.orderId,status:{not:'CANCELLED'}},orderBy:{sequence:'asc'}});
  const bills=await tx.bill.findMany({where:{...scope,type:'SUBSCRIPTION',status:{not:'VOID'}},orderBy:{sequence:'asc'}});
  const periodBill=(p:any)=>bills.find((b:any)=>b.sequence===p.sequence&&(!b.serviceStageId||b.serviceStageId===p.serviceStageId));
  const priority=(kind:string)=>charges.includes(kind)?0:reductions.includes(kind)?1:2;
  // Apply service reductions before consuming any remaining current debt for compensation.
  for(const l of [...lines].sort((a,b)=>priority(a.kind)-priority(b.kind))){
   const f=row.calculationJson.lines.find((x:any)=>x.key===l.key),key=keyFor(f),old=prior.get(key),amount=l.amount-(old?.amount??0);
   ensure(amount>=0,409,'SETTLEMENT_CORRECTION_REQUIRED');prior.delete(key);
   const line=await tx.luxurySettlementLine.create({data:{...scope,settlementId:id,lineKey:l.key,kind:l.kind,amount}});
   if(reductions.includes(l.kind)){
    let cursor=f.startAt,total=0;
    for(const p of periods){
     const start=Math.max(f.startAt,shanghaiMidnight(p.startDate)),end=Math.min(f.endAt,shanghaiMidnight(p.endDate));
     if(end<=start)continue;
     const b=periodBill(p);ensure(b&&start===cursor,409,'REDUCTION_SERVICE_PERIOD_REQUIRED');
     const cumulative=roundedFen(BigInt(l.amount)*BigInt(end-f.startAt),BigInt(f.endAt-f.startAt));
     const part=cumulative-total-(old?.byBill.get(b.id)??0);
     ensure(part>=0,409,'SETTLEMENT_CORRECTION_REQUIRED');old?.byBill.delete(b.id);
     if(part)await reduceServiceBill(tx,row,line,b.id,part,s.mainOwnerId,actor.id);
     cursor=end;total=cumulative;
    }
    ensure(cursor===f.endAt&&total===l.amount&&!old?.byBill.size,409,'REDUCTION_SERVICE_PERIOD_REQUIRED');
   }else if(compensation.includes(l.kind)){if(amount)await applyCompensation(tx,line,await currentCompensationTargets(tx,row.orderId,row.customerId,+row.confirmedAt),actor.id);}
   else{
    ensure(charges.includes(l.kind),409,'SETTLEMENT_LINE_KIND');
    if(!amount)continue;
    await charge(tx,row,line,amount);
   }
  }
  ensure(![...prior.values()].some(v=>v.amount),409,'SETTLEMENT_CORRECTION_REQUIRED','原已执行金额须先核对');
  const updated=await tx.luxurySettlement.update({where:{id},data:{status:'EXECUTED',executedAt:new Date(),revision:{increment:1}}});
  await(await import('./finance-exit')).recheckSegmentResponsibilities(tx,row.orderId,actor.id);
  await audit(tx,actor.id,'EXECUTE_LUXURY_SETTLEMENT','luxury-settlements',id,{sourceHash:row.sourceHash,deferredLineKeys});
  return {...settlementDto(updated),deferredLineKeys};
 });
}
