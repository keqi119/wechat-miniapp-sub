import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {refundObligationPerformance} from '../billing/refund-obligations';
import {monthlyBillingPolicy} from '../luxury-maincar/monthly-version';
import {verifiedExitReduction} from '../luxury-subscription/monthly-exit-value';
import {subscriptionSource} from '../luxury-subscription/read';

function matched(ok:unknown):asserts ok{
 ensure(ok,409,'MAINCAR_REFUND_EVIDENCE','请核对本单结算与原收款凭据');
}
const fen=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>=0&&Number(n)<=2147483647;

const terminalKinds=['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','CUSTOMER_BREACH'];

// A settlement proposal can arrive while the subscription is still paused.
// Only project the next action. Do not change the subscription or expose draft amounts.
export async function settlementStep(tx:any,s:any){
 const rows=await tx.luxurySubscriptionSettlement.findMany({where:{subscriptionId:s.id,orderId:s.orderId,
  customerId:s.customerId,drawReservationId:null,kind:{in:terminalKinds},status:{in:['PROPOSED','REVIEWED']}},take:2});
 if(!rows.length)return null;
 const row=rows[0],source=row.source;
 if(rows.length!==1||!source||row.sourceHash!==canonicalHash(source)||source?.billingPolicy!==monthlyBillingPolicy||
   source.subscriptionSnapshotHash!==s.snapshotHash||source.subscriptionId!==s.id||source.orderId!==s.orderId||
   source.customerId!==s.customerId||source.subscriptionRevision!==s.revision||source.kind!==row.kind||
   !fen(source.amounts?.refundAmount))
  return {settlementStep:'REVIEW',label:'结算依据待核对',next:'等待平台核对本单结算依据'};
 if(row.customerConfirmedAt||row.resolutionReviewedAt)
  return {settlementStep:'PLATFORM',label:'待平台结算',next:row.customerConfirmedAt?'结算明细已确认，等待平台办理':'处理结果已复核，等待平台办理结算'};
 if(row.customerDecision==='OBJECTED')
  return {settlementStep:'DISPUTED',label:'结算异议处理中',next:'已收到异议，等待平台复核'};
 if(row.kind==='MATURITY'&&source.amounts.refundAmount===0)
  return {settlementStep:'PLATFORM',label:'待平台结算',next:'等待平台办理到期结算'};
 return {settlementStep:'CUSTOMER',label:'待核对结算',next:'请核对本单结算明细及保证金处理方式'};
}

// A request or channel acceptance alone does not prove funds were returned.
// Do not expose internal payment, bank, obligation or receipt identifiers.
export function refundSummary(amounts:any,items:any[],closed:boolean){
 const {refundAmount:depositDue,rentRefundAmount:rentDue=0,depositAppliedAmount}=amounts;
 matched([depositDue,rentDue,depositAppliedAmount].every(fen));
 const ids=new Set<string>(),receipts=new Set<string>();
 function portion(kind:'rent'|'deposit',dueFen:number){
  let accounted=0,refundedFen=0;
  for(const item of items.filter(v=>v.kind===kind)){
   matched(item.id&&!ids.has(item.id)&&item.requiresRefundSourceReview===false&&
    [item.amount,item.completedAmount,item.remainingAmount].every(fen)&&item.amount>0&&
    item.amount===item.completedAmount+item.remainingAmount);
   ids.add(item.id);
   let verified=0;
   for(const refund of item.refunds){
    if(!refund.sameDebt||refund.status!=='SUCCEEDED')continue;
    matched(fen(refund.amount)&&refund.amount>0&&refund.receiptIdentity&&!receipts.has(refund.receiptIdentity));
    receipts.add(refund.receiptIdentity);
    verified+=refund.amount;
   }
   matched(verified===item.completedAmount);
   accounted+=item.amount;
   refundedFen+=verified;
  }
  matched(accounted===dueFen);
  return {dueFen,refundedFen};
 }
 const rent=portion('rent',rentDue),deposit=portion('deposit',depositDue);
 const due=rentDue+depositDue,remainingFen=due-rent.refundedFen-deposit.refundedFen;
 matched(ids.size===items.length&&(!closed||!remainingFen));
 const state=!due?'NO_REFUND':!remainingFen?'REFUNDED':remainingFen===due?'PENDING':'PARTIAL';
 return {state,depositAppliedFen:depositAppliedAmount,rent,deposit,remainingFen};
}

async function inspect(tx:any,row:any,phase:string){
 const orderId=row.id;
 const {order,subscription:s}=await subscriptionSource(tx,orderId);
 matched(row.orderId===orderId&&order.id===orderId&&s.customerId===row.customerId&&
  order.customerId===row.customerId&&order.status===phase&&s.availableMonths===row.subscriptionMonths&&
  s.monthlyFeeAmount===row.monthlyFen&&s.depositRequiredAmount===row.depositFen);
 // Closing the service period and final financial settlement are separate events.
 if(!s.closedAt&&phase==='SETTLING')return null;
 const statement=await tx.luxurySubscriptionSettlement.findUnique({where:{terminalKey:s.id}});
 const source=statement?.source,kind=statement?.kind;
 matched(s.closedAt&&statement?.status==='EXECUTED'&&statement.subscriptionId===s.id&&
  statement.orderId===orderId&&statement.customerId===s.customerId&&statement.reviewedAt&&statement.executedAt&&
  source?.billingPolicy===monthlyBillingPolicy&&source.subscriptionSnapshotHash===s.snapshotHash&&
  source.orderId===orderId&&source.subscriptionId===s.id&&source.customerId===s.customerId&&
  source.kind===kind&&terminalKinds.includes(kind)&&
  statement.sourceHash===canonicalHash(source)&&source.amounts&&
  (kind==='MATURITY'?s.status==='EXPIRED':s.status==='TERMINATED'));
 const amounts=source.amounts;
 matched(amounts.refundAmount+amounts.depositAppliedAmount===source.money?.depositAvailableAmount);
 const reductions=await tx.luxurySegmentBillReduction.findMany({where:{orderId,reason:'MONTHLY_EXIT'}});
 const obligations=await tx.refundObligation.findMany({where:{orderId,OR:[
  {sourceKind:'SUBSCRIPTION_DEPOSIT',sourceId:statement.id},
  {sourceKind:'SEGMENT_REDUCTION',sourceId:{in:reductions.map((r:any)=>r.id)}}
 ]}});
 const items=[];
 for(const o of obligations){
  const deposit=o.sourceKind==='SUBSCRIPTION_DEPOSIT',ref=o.source;
  matched(o.orderId===orderId&&o.customerId===s.customerId&&ref?.paymentId===o.paymentId&&
    o.ownerId===order.finalPlanSnapshot.lessorSnapshot?.ownerId&&ref.refs&&Array.isArray(ref.refs.baselineRefundIds));
  if(deposit){
   matched(ref.settlementId===statement.id&&ref.settlementHash===statement.sourceHash&&
    source.money.deposits?.some((v:any)=>v.billId===ref.billId&&v.paymentId===o.paymentId&&v.available>=o.amount));
  }else{
   const reduction=reductions.find((r:any)=>r.id===o.sourceId);
   matched(reduction&&reduction.customerId===s.customerId&&reduction.id===ref.reductionId&&
    reduction.sourceHash===ref.reductionHash&&reduction.sourceHash===canonicalHash(reduction.source)&&
    reduction.billId===ref.billId&&reduction.amount>=o.amount&&
    verifiedExitReduction(statement,reduction,{id:o.paymentId,billId:ref.billId,customerId:o.customerId}));
  }
  const item=await refundObligationPerformance(tx,o);
  matched(item.billId===ref.billId&&!item.cash.hasConflict);
  items.push({...item,kind:deposit?'deposit':'rent'});
 }
 return {orderId,kind,...refundSummary(amounts,items,phase==='COMPLETED')};
}

export async function orderRefundProgress(tx:any,row:any,phase:string){
 try{
  const refundProgress=await inspect(tx,row,phase);
  if(!refundProgress)return {phase};
  const pending=refundProgress.state==='PARTIAL'?'部分款项已退，等待核对剩余退款':
   refundProgress.state==='PENDING'?'退款待核实，可查看本单结算明细':
   refundProgress.state==='REFUNDED'?'退款已核实，等待结清核对':'本次无退款，等待结清核对';
  return {phase,refundProgress,next:phase==='COMPLETED'?'查看本单结算与退款记录':pending};
 }catch(error){
  if(!(error instanceof HttpException)||![404,409].includes(error.getStatus()))throw error;
  return {phase,label:'结算凭据待核对',next:'请核对本单结算和退款记录',refundProgress:{orderId:row.id,state:'REVIEW'}};
 }
}
