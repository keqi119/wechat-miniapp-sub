import {HttpException} from '@nestjs/common';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {receivableCash} from '../billing/receivable-cash';
import {billFundsReady} from '../billing/receipt-state';
import {readDeliveryBusinessReady} from '../orders/business-gates';

const disabledReason='主驾正式交易尚未开放';
function review(staff:boolean,reason:string,notice='首期账单和款项待核对'){
 if(staff&&process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED!=='true')reason+='。'+disabledReason;
 return {phase:'EXCEPTION',label:'首期待核对',next:staff?'请在本单核对账单及收款记录':'请等待平台核对结果',
  issue:staff?reason:notice+'，请勿重复支付'};
}

// Never re-run the payment command in a read. Use the same receipt and balance
// ledgers, including in-flight refunds and receipts returned in full.
function checkItem(b:any){
 if(b.status==='VOID')return '账单已作废';
 if(b.status==='DRAFT')return '账单未发布';
 if(b.status!=='PENDING'&&b.status!=='PAID')return '账单状态待核对';
 const cash=receivableCash(b);
 if(!cash.valid||cash.net!==b.paidAmount)return '款项与账单待核对';
 if(cash.refundPending)return '退款处理中';
 try{
  if(b.status==='PAID')return billFundsReady(b)?null:'款项待核对';
  if(cash.net>0)return cash.net<b.amount?'已部分收款':'收款待核销';
  if(cash.received)return '已有收款及退款记录，待核对';
  if(balanceFromBill(b).payableAmount!==b.amount)return '应付金额已变化';
 }catch(e){
  if(!(e instanceof HttpException))throw e;
  return '账单余额待核对';
 }
 return null;
}

function originalRequestMatches(items:any[],total:number){
 const pending=items.map(b=>b.payments.filter((p:any)=>p.status==='PENDING'||p.status==='CREATING'));
 if(pending.every(ps=>!ps.length))return true;
 if(pending.some((ps,i)=>ps.length!==1||ps[0].amount!==items[i].amount))return false;
 const [rent,deposit]=pending.map(ps=>ps[0]);
 if(rent.receiptPaymentId)return false;
 if(!deposit)return !rent.receiptTotal;
 return rent.receiptTotal===total&&deposit.receiptTotal===total&&deposit.receiptPaymentId===rent.id&&deposit.status===rent.status;
}

// Independent receipts may be reconciled separately. When the payment was
// combined, both entries must also identify the same successful trade.
function jointReceiptsMatch(items:any[],total:number){
 const linked=items.map(b=>b.payments.filter((p:any)=>p.status==='SUCCEEDED'&&(p.receiptTotal!=null||p.receiptPaymentId!=null)));
 if(linked.every(ps=>!ps.length))return true;
 const [rents,deposits]=linked;
 if(!deposits||rents.length!==deposits.length)return false;
 const byRent=new Map<string,any>(deposits.map((p:any)=>[p.receiptPaymentId,p]));
 return byRent.size===rents.length&&rents.every((rent:any)=>{
  const deposit=byRent.get(rent.id);
  return !rent.receiptPaymentId&&deposit&&deposit.providerTransactionId===rent.providerTransactionId&&
   rent.receiptTotal===total&&deposit.receiptTotal===total&&rent.amount===items[0].amount&&deposit.amount===items[1].amount;
 });
}

async function deliveryReason(tx:any,id:string){
 const job=await tx.mainCarOrderJob.findUnique({where:{checkoutId_action:{checkoutId:id,action:'ARRANGE_DELIVERY'}},
  select:{phase:true,lastError:true}});
 if(!job||job.phase==='DONE')return '请核对交付任务状态';
 if(job.lastError==='MAINCAR_DELIVERY_SOURCE')return '待交车辆与已签方案不一致，请核对首车';
 if(job.phase!=='RETRY')return '等待系统核对交付条件';
 if(job.lastError!=='DELIVERY_CONDITIONS_PENDING')return '交接任务待核对，系统将重试';
 try{
  const gate=await readDeliveryBusinessReady(tx,id);
  // Only the authorised order detail can show staff-facing evidence labels.
  const reasons=[...new Set(gate.blockers.map(b=>b.label))];
  if(reasons.length)return reasons.join('。');
  return '等待系统复核交付条件及交接任务';
 }catch{
  return '交付条件尚未核实，请稍后重试';
 }
}

export async function initialStatus(tx:any,row:any,staff:boolean,compact:boolean){
 const {id,customerId,applicationId,monthlyFen,depositFen}=row;
 const order=await tx.order.findFirstOrThrow({where:{id,customerId,applicationId},
  select:{businessKind:true,status:true,contractMode:true,vehicleId:true,finalPlanSnapshot:true}});
 const plan=order.finalPlanSnapshot,total=monthlyFen+depositFen;
 if(row.orderId!==id||order.businessKind!=='LUXURY_MAINCAR'||order.status!=='AWAITING_PAYMENT'||
    order.contractMode!=='ELECTRONIC'||order.vehicleId!==row.vehicleId||!plan?.commercialHash||
    plan.commercialHash!==row.reviewSnapshot?.commercialHash||plan.monthlyFeeAmount!==monthlyFen||plan.depositAmount!==depositFen||
    !Number.isSafeInteger(monthlyFen)||!Number.isSafeInteger(depositFen)||monthlyFen<=0||depositFen<0||total>2147483647)
  return review(staff,'请核对签约方案、首车与锁定金额','首期费用与签约方案待核对');
 const receipt=await tx.payment.findFirst({where:{bill:{orderId:id},reconciliationRequired:true},select:{id:true}});
 if(receipt)return review(staff,'本单存在待核对的收款记录','本单款项正在核对');
 const records=await tx.bill.findMany({where:{orderId:id,OR:[{type:'SUBSCRIPTION',sequence:1},{type:'DEPOSIT'}]},include:billBalanceInclude});
 const issues:string[]=[],items:any[]=[];
 for(const [type,title,sequence,amount] of [['SUBSCRIPTION','首月订阅费',1,monthlyFen],['DEPOSIT','履约保证金',0,depositFen]] as const){
  const matches=records.filter((b:any)=>b.type===type);
  if(amount===0){
   if(matches.length)issues.push(title+'无应收但存在账单');
   continue;
  }
  if(matches.length!==1){
   issues.push(title+(matches.length?'账单重复':'账单缺失'));
   continue;
  }
  const b=matches[0];
  const issue=b.orderId!==id||b.customerId!==customerId?'归属不符':b.sequence!==sequence?'期次不符':
   b.amount!==amount?'金额与签约方案不符':checkItem(b);
  if(issue)issues.push(title+issue);
  items.push(b);
 }
 if(issues.length)return review(staff,issues.join('。'));
 // Whitelist the response. Billing evidence and provider identifiers stay internal.
 const bills=items.map(({type,amount,status})=>({type,amount,status}));
 if(bills.every(b=>b.status==='PAID')){
  if(!jointReceiptsMatch(items,total))return review(staff,'合计收款凭据不一致，请核对首期两笔款项');
  const detail=staff&&!compact?await deliveryReason(tx,id):'正在复核交付条件';
  return {phase:'EXCEPTION',label:'交付复核中',next:staff?'请核对交付条件':'请等待交付安排，无需再次支付',
   issue:'首期已核清，'+detail,bills};
 }
 if(bills.some(b=>b.status==='PAID')){
  const paid=bills[0].status==='PAID';
  return review(staff,paid?'首月订阅费已核清，履约保证金待核对':'首月订阅费待核对，履约保证金已核清','首期已有一项核清，另一项待核对');
 }
 if(!originalRequestMatches(items,total))return review(staff,'原合计支付请求与账单不一致，请核对支付记录','原支付请求待核对');
 if(process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED!=='true')
  return {phase:'EXCEPTION',label:'支付暂未开放',next:staff?'请核对主驾交易设置':'请等待平台开放支付',
   issue:staff?disabledReason:'主驾在线支付暂未开放，请勿重复支付'};
 return {phase:'PENDING_PAYMENT',bills};
}
