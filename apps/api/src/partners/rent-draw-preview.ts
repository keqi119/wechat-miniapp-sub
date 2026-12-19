import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {billBalanceInclude} from '../billing/bill-balance';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {initialBlindBoxBillMatches} from '../luxury-blindbox/initial-payments';
import {readBlindBoxSigningSource} from '../luxury-blindbox/initial-signing-source';
import {blindBoxR4RuleVersion,requireSignedDraw} from '../luxury-blindbox/r4-contract';
import {initialMonths} from '../luxury-blindbox/term-plan';
import {historicalFunds} from '../luxury-blindbox/flex-advance-funding';
import {flexRule} from '../luxury-blindbox/flex-policy';
import {flexDrawRent} from './rent-draw-flex';
import {blindBoxReservationStore} from '../luxury-blindbox/reservations-store';
import {freezeUsagePricing} from '../usage/pricing';
import {day,shanghaiDay} from '../usage/rules';
import {drawSlotSource} from '../luxury-blindbox/usage-clock';
import {drawMonth,drawPeriodsTouched,signedMonths} from './rent-draw-month';
import {monthSource,paidBaseRent,type BaseRentFunds} from './rent-service-funds';
import {reviewedSupplies,verifyReceiptSources,type Reader,type Verified} from './rent-service-source';

type Tx=Prisma.TransactionClient;
const id=z.string().min(1);
const readiness=z.object({contractId:id,signedFileId:id,archiveVersionId:id,reservationId:id,packageHash:id,
 paidBillIds:z.array(id).nonempty(),paymentIds:z.array(id).nonempty()});

// Freeze the initial proof and replay only the receipt of a selected month.
// A refund on a later month or the deposit cannot rewrite a prior rental.
async function signedDrawSource(tx:Tx,reader:Reader,orderId:string,now:Date){
 const {order,chain}=await reader.checkedOrder(orderId);
 const {customerId}=order;
 const signed=await requireSignedDraw(tx,orderId);
 const source=await readBlindBoxSigningSource(tx,order);
 const r=await blindBoxReservationStore(tx).readReservation(source.reservationId);
 monthSource(r&&r.orderId===orderId&&r.customerId===customerId&&r.appId===signed.appId&&r.status==='PROMOTED'&&
  r.allocationId&&r.packageHash===signed.packageHash&&r.ruleVersionId===signed.ruleVersionId&&
  r.startsAt>=signed.effectiveAt&&chain.original.contractId===signed.contractId);
 const initial=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId,customerId,contractId:signed.contractId,
  segmentReservationId:r.id,allocationId:r.allocationId},select:{deliveryHandoverId:true,deliveredAt:true}});
 monthSource(initial);
 const count=initialMonths(r.packageSnapshot,r.segmentMonths);
 const [a,contract,account,bills,identity]=await Promise.all([
  tx.luxuryBlindBoxAllocation.findUnique({where:{id:r.allocationId}}),
  tx.contract.findFirst({where:{id:signed.contractId,orderId,customerId,kind:'SUBSCRIPTION',executionMode:'ELECTRONIC',
   status:'SIGNED'},select:{signedFileId:true}}),
  tx.usageAccount.findUnique({where:{orderId},include:{periods:{orderBy:{sequence:'asc'}}}}),
  tx.bill.findMany({where:{orderId,customerId,OR:[{type:'DEPOSIT',sequence:0},{type:'SUBSCRIPTION',sequence:{gte:1,lte:count}}]},
   include:billBalanceInclude,orderBy:{sequence:'asc'}}),
  tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId,appId:r.appId}},select:{openId:true}}),
 ]);
 const proof=readiness.safeParse(a?.readinessSnapshot);
 monthSource(a&&a.orderId===orderId&&a.customerId===customerId&&a.appId===r.appId&&a.contractId===signed.contractId&&
  a.poolVersionId===r.poolVersionId&&a.ruleVersionId===r.ruleVersionId&&a.sourceKey==='reservation:'+r.id&&
  proof.success&&proof.data.contractId===signed.contractId&&proof.data.signedFileId===contract?.signedFileId&&
  proof.data.archiveVersionId===chain.original.archiveVersionId&&proof.data.packageHash===r.packageHash&&proof.data.reservationId===r.id);
 const pricing=freezeUsagePricing(order.finalPlanSnapshot);
 monthSource(account&&account.customerId===customerId&&account.policyVersion===signed.ruleVersionId&&
  canonicalHash(account.pricingSnapshot)===canonicalHash(pricing));
 const {paidBillIds,paymentIds}=proof.data;
 monthSource(bills.length===count+1&&paidBillIds.length===bills.length&&
  bills.every((b,i)=>b.id===paidBillIds[i]&&b.sequence===i&&initialBlindBoxBillMatches(r,b))&&
  new Set(paymentIds).size===paymentIds.length);
 const promoted=new Set(paymentIds),{packageSnapshot,expiresAt}=r;
 async function monthlyReceipt(month:number,due?:ReadonlyMap<string,string>):Promise<BaseRentFunds>{
  monthSource(!due||signed.ruleVersionId===flexRule&&month===1);
  const b=due?historicalFunds(bills[month],due):bills[month];
  const funds=await verifyReceiptSources(tx,orderId,b,paidBaseRent(b,orderId,customerId,packageSnapshot.monthlyFen,+now));
  const valid=funds.verified&&identity?.openId&&b.status==='PAID'&&funds.cashFen===b.amount&&!funds.depositFen&&
   b.payments.filter(p=>p.status==='SUCCEEDED').every(p=>promoted.has(p.id)&&p.appId===signed.appId&&p.merchantId?.trim()&&
    p.payerOpenId===identity.openId&&p.providerTransactionId?.trim()&&p.succeededAt&&p.succeededAt>=signed.effectiveAt&&p.succeededAt<expiresAt);
  return valid?funds:{...funds,verified:false,cashFen:0,depositFen:0,payments:[]};
 }
 return {r,signed,initial,pricing,account,monthlyReceipt,payer:identity?.openId,archive:proof.data.archiveVersionId};
}
export type SignedDrawSource=Awaited<ReturnType<typeof signedDrawSource>>;

export async function drawRentSource(tx:Tx,reader:Reader,focus:Verified,now:Date){
 const {orderId,customerId}=focus.drive;
 const source=await signedDrawSource(tx,reader,orderId,now);
 const {signed,r,initial,pricing,account,monthlyReceipt}=source;
 if(signed.ruleVersionId===flexRule)return flexDrawRent(tx,reader,focus,now,source);
 monthSource(signed.ruleVersionId===blindBoxR4RuleVersion);
 const {anchor}=drawSlotSource(account.periods,r,initial,pricing);
 const calendar=signedMonths(r.id,r.startsAt,r.endsAt,r.segmentMonths,new Date(anchor));
 monthSource(day(account.startedOn)===shanghaiDay(new Date(anchor)));
 const slots=drawPeriodsTouched(calendar,focus.drive);
 ensure(slots.length,409,'C03_MONTH_RULE','该段未落入原签抽卡服务月');
 const supplies=await reviewedSupplies(tx,reader,focus,now,slots);
 const result=[];
 for(const slot of slots){
  const p=account.periods[slot.month-1];
  monthSource(p&&p.orderId===orderId&&p.sequence===slot.month&&
   day(p.startDate)===shanghaiDay(new Date(slot.start))&&day(p.endDate)===shanghaiDay(new Date(slot.end))&&
   +p.effectiveEndDate<=+p.endDate);
  const funds=await monthlyReceipt(slot.month);
  const data=drawMonth({orderId,customerId,slot,supplies,funds,now:+now});
  result.push({data,payments:funds.payments});
 }
 return result;
}
