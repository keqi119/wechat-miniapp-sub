import {billBalanceInclude} from '../billing/bill-balance';
import {billFundsReady} from '../billing/receipt-state';
import {receivableCash} from '../billing/receivable-cash';
import {dateOnly} from '../billing/rules';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {lockOrder} from '../offline-documents/readiness';
import {shanghaiDay} from '../usage/rules';
import {isMonthlyMainCar,monthlyPaymentPlan,prepaidMonthMs} from './monthly-policy';
import {monthlySource} from './monthly-source';
import {assertSubscriptionContinuationAllowed} from './termination-guard';

const noticeMs=3*86400000;
/** Bill.sequence is immutable, even for a cancelled reservation. Rent months count only live obligations. */
export function monthlyRentAccounts(s:any,bills:any[]){
 const live:any[]=[],paidSequences:number[]=[];
 let previous=0;
 for(const bill of bills){
  ensure(bill.customerId===s.customerId&&bill.orderId===s.orderId&&bill.type==='SUBSCRIPTION'&&
   bill.amount===s.monthlyFeeAmount&&Number.isInteger(bill.sequence)&&bill.sequence>previous,409,'MONTHLY_RENT_SOURCE');
  previous=bill.sequence;
  if(bill.status==='VOID'||bill.segmentReductions?.some((r:any)=>r.reason==='UNDELIVERED_RESERVATION_CANCELLED'&&r.amount===bill.amount))continue;
  live.push(bill);
  const cash=receivableCash(bill);
  if(live.length===paidSequences.length+1&&cash.valid&&!cash.refundPending&&cash.net===bill.paidAmount&&
   billFundsReady(bill)&&!bill.payments.some((p:any)=>p.reconciliationRequired||p.status==='SUCCEEDED'&&!p.succeededAt))
   paidSequences.push(live.length);
 }
 ensure(live.length<=s.availableMonths,409,'MONTHLY_RENT_SOURCE','有效月租账单超出签约期限');
 return {live,paidSequences,nextSequence:previous+1};
}
export function monthlyRentBills(tx:any,s:any):Promise<any[]>{
 return tx.bill.findMany({where:{orderId:s.orderId,customerId:s.customerId,type:'SUBSCRIPTION'},include:billBalanceInclude,orderBy:{sequence:'asc'}});
}
export function monthlyFunding(s:any,segments:any[],bills:any[],asOf:Date){
 const {input,balance}=monthlySource(s,segments,asOf);
 const {paidSequences,live}=monthlyRentAccounts(s,bills);
 const payment=monthlyPaymentPlan({...input,monthlyFeeAmount:s.monthlyFeeAmount,paidSequences});
 const debt=live[paidSequences.length];
 return {balance,payment:debt&&balance.status==='ACTIVE'&&payment.nextDueAt&&+payment.nextDueAt<=+asOf+noticeMs?
  {...payment,requiredSequence:paidSequences.length+1,requiredAmount:Math.max(0,debt.amount-debt.paidAmount)}:payment};
}

/** Catch up missed months one at a time. An approved pause still consumes time until collection. */
export function nextMonthlyCharge(s:any,segments:any[],bills:any[],asOf:Date,leadMs=noticeMs){
 const {balance}=monthlySource(s,segments,asOf);
 if(!balance.inCustody||s.closedAt||!balance.validUntil)return null;
 const active=segments.find(v=>v.status==='ACTIVE'),{live,nextSequence}=monthlyRentAccounts(s,bills);
 ensure(active&&live.length>0&&live.length*prepaidMonthMs>=active.snapshot.elapsedMs,409,'MONTHLY_RENT_SOURCE');
 const dueAt=new Date(+active.actualDeliveryAt+live.length*prepaidMonthMs-active.snapshot.elapsedMs);
 if(live.length>=s.availableMonths||+dueAt>=+balance.validUntil||+dueAt>+asOf+leadMs)return null;
 if(active.pauseApprovedAt&&+dueAt>+asOf&&active.requestedReturnDate&&shanghaiDay(dueAt)>=active.requestedReturnDate.toISOString().slice(0,10))return null;
 return {dueAt,sequence:nextSequence,month:live.length+1,segmentId:active.id};
}

export async function issueMonthlyRent(tx:any,s:any,charge:{dueAt:Date;sequence:number;month:number;segmentId:string}){
 const {dueAt,sequence,month,segmentId}=charge;
 const bill=await tx.bill.create({data:{orderId:s.orderId,customerId:s.customerId,type:'SUBSCRIPTION',luxurySegmentId:segmentId,
  amount:s.monthlyFeeAmount,status:'PENDING',sequence,dueDate:dateOnly(shanghaiDay(dueAt)),idempotencyKey:'monthly-rent:'+segmentId+':'+month,
  description:'主驾订阅第'+month+'期月租（30 天，按实际用车累计）'}});
 await audit(tx,'monthly-rent','MAINCAR_MONTHLY_RENT_ISSUED','bills',bill.id,{...charge,orderId:s.orderId,subscriptionId:s.id,amount:s.monthlyFeeAmount},'SYSTEM');
 await notify(tx,s.customerId,'主驾订阅第'+month+'期月租待付','请于 '+shanghaiDay(dueAt)+' 核对并预付下期月租，已付时长在暂停后可继续使用。','orders',s.orderId);
}

/** Caller serializes on the order and validates the current subscription and handover channel. */
export async function syncMonthlyRent(tx:any,order:any,s:any,segments:any[],asOf:Date,leadMs=noticeMs){
 ensure(isMonthlyMainCar(order)&&order.id===s.orderId&&order.customerId===s.customerId&&order.finalPlanSnapshot.months===s.availableMonths&&
  order.finalPlanSnapshot.monthlyFeeAmount===s.monthlyFeeAmount,409,'MONTHLY_RENT_SOURCE');
 const charge=nextMonthlyCharge(s,segments,await monthlyRentBills(tx,s),asOf,leadMs);
 if(!charge)return false;
 await issueMonthlyRent(tx,s,charge);return true;
}

/** Keep any prepaid balance for a later restart. A forecast without payment is not an accrued debt. */
export async function settleMonthlyRentAtReturn(tx:any,order:any,s:any,segment:any,at:Date){
 const elapsedMs=segment.snapshot.elapsedMs+Math.min(+at,+s.validUntil)-+segment.actualDeliveryAt;
 const started=Math.min(s.availableMonths,Math.ceil(elapsedMs/prepaidMonthMs));
 const bills=await monthlyRentBills(tx,s);
 const {live,nextSequence}=monthlyRentAccounts(s,bills);
 for(const [index,bill] of live.entries()){
  if(index<started||bill.status==='PAID')continue;
  ensure(bill.luxurySegmentId===segment.id&&bill.status==='PENDING'&&!bill.paidAmount&&
   !bill.payments.some((p:any)=>['CREATING','PENDING','SUCCEEDED'].includes(p.status)||p.reconciliationRequired)&&
   !bill.depositApplications?.length&&!bill.credits?.length&&!bill.adjustments?.length&&!bill.segmentReductions?.length,
   409,'MONTHLY_RENT_REVIEW','未开始的预付账单有收付款在途或抵扣记录，请先核对');
  await tx.bill.update({where:{id:bill.id,status:'PENDING',paidAmount:0},data:{status:'VOID'}});
  await audit(tx,'actual-return','MAINCAR_MONTHLY_FORECAST_VOID','bills',bill.id,{orderId:order.id,segmentId:segment.id,at},'SYSTEM');
 }
 for(let i=live.length;i<started;i++){
  const dueAt=new Date(+segment.actualDeliveryAt+i*prepaidMonthMs-segment.snapshot.elapsedMs);
  ensure(+dueAt>=+segment.actualDeliveryAt&&+dueAt<+at,409,'MONTHLY_RENT_SOURCE');
  await issueMonthlyRent(tx,s,{dueAt,sequence:nextSequence+i-live.length,month:i+1,segmentId:segment.id});
 }
}

export async function ensureNextMonthlyRent(tx:any,order:any,asOf:Date):Promise<boolean>{
 if(!isMonthlyMainCar(order))return false;
 ensure(asOf instanceof Date&&Number.isFinite(+asOf)&&+asOf<=Date.now()+300000,409,'MONTHLY_RENT_CLOCK');
 await lockOrder(tx,order.id);
 const {subscriptionSource}=await import('./read');
 const {order:current,subscription:s}=await subscriptionSource(tx,order.id);
 if(!isMonthlyMainCar(current)||current.customerId!==order.customerId||s.closedAt||s.status!=='ACTIVE'||current.status!=='ACTIVE')return false;
 const segments=await tx.luxuryServiceSegment.findMany({where:{orderId:current.id,subscriptionId:s.id,customerId:s.customerId},orderBy:{sequence:'asc'},include:{responsibilitySettlement:true}});
 const active=segments.find((v:any)=>v.status==='ACTIVE');
 if(!active||+active.actualDeliveryAt>+asOf)return false;
 await assertSubscriptionContinuationAllowed(tx,current);
 const {currentPhysicalReceipt}=await import('../offline-documents/vehicle-receipt');
 if(await currentPhysicalReceipt(tx,current.id,active.id))return false;
 return syncMonthlyRent(tx,current,s,segments,asOf);
}
