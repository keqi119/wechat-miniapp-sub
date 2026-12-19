import {HttpException} from '@nestjs/common';
import {balanceFromBill,billBalanceInclude} from './bill-balance';
export function displayBalance(b:any){
 try{
  const balance=balanceFromBill(b);
  const returned=balance.depositReturnedAmount??0;
  // Historical callbacks recorded a net-zero receipt as PENDING. Keep the raw ledger intact.
  const settled=returned>0&&balance.payableAmount===0&&balance.cashRefundDueAmount===0&&
   (b.status==='PAID'||b.status==='PENDING'&&b.paidAmount===balance.netCashAppliedAmount);
  const release=settled?{status:'PAID',depositReturnText:returned===b.amount?'保证金已退还':'保证金已部分退还'}:{};
  return {...balance,...release,balanceReview:false,balanceCanPay:b.status==='PENDING'&&balance.payableAmount>0&&b.paidAmount===balance.netCashAppliedAmount&&b.payments.every((p:any)=>p.refunds.every((r:any)=>!['PENDING_APPROVAL','PROCESSING'].includes(r.status)))};
 }
 catch(e){if(!(e instanceof HttpException))throw e;return {payableAmount:null,balanceReview:true};}
}
/** Only historical terminal refunds can have a stale PENDING flag. Resolve them
 * before counting or paginating, without repairing signed/archived data on read. */
export async function billStatusFilter(tx:any,status:'PAID'|'PENDING'){
 const candidates=await tx.bill.findMany({where:{status:'PENDING',type:{in:['DEPOSIT','DEPOSIT_ADJUSTMENT']},
  payments:{some:{refunds:{some:{status:'SUCCEEDED',obligation:{is:{sourceKind:'SUBSCRIPTION_DEPOSIT'}}}}}}},
  include:billBalanceInclude});
 const ids=candidates.filter((b:any)=>'depositReturnText' in displayBalance(b)).map((b:any)=>b.id);
 if(!ids.length)return {status};
 return status==='PENDING'?{status,id:{notIn:ids}}:{OR:[{status},{status:'PENDING' as const,id:{in:ids}}]};
}
export async function withBillBalances(tx:any,bills:any[]){
 if(!bills.length)return [];
 const full=await tx.bill.findMany({where:{id:{in:bills.map(b=>b.id)}},include:billBalanceInclude});
 const facts=new Map(full.map((b:any)=>[b.id,displayBalance(b)] as const));
 return bills.map(b=>({...b,...(facts.get(b.id) as any??{payableAmount:null,balanceReview:true})}));
}
/** Read-only bill labels. Payment eligibility and money calculations remain elsewhere. */
type Period={sequence:number;startDate:string|null;endDate:string|null;basis:'ACTUAL'|'AGREED'|'PENDING_HANDOVER'|'UNVERIFIED'};
const day=(value:any)=>{const d=value instanceof Date?value:new Date(value);return value&&Number.isFinite(d.getTime())?d.toISOString().slice(0,10):null;};
const sequence=(value:any)=>Number.isSafeInteger(value)&&value>0;
function interval(row:any,basis:Period['basis']):Period|null{
 const startDate=day(row?.startDate),endDate=day(row?.endDate);
 return sequence(row?.sequence)&&startDate&&endDate&&startDate<endDate?{sequence:row.sequence,startDate,endDate,basis}:null;
}
export async function withBillPeriods(tx:any,bills:any[],knownOrder?:any){
 if(!bills.length)return [];
 const orderIds=[...new Set(bills.map(b=>b.orderId))],ids=bills.map(b=>b.id);
 const [orders,periods,obligations]=await Promise.all([
  knownOrder&&orderIds.length===1&&knownOrder.id===orderIds[0]?[knownOrder]:tx.order.findMany({where:{id:{in:orderIds}},select:{id:true,customerId:true,status:true}}),
  tx.usagePeriod.findMany({where:{orderId:{in:orderIds}},select:{orderId:true,sequence:true,startDate:true,endDate:true,billId:true,serviceStageId:true}}),
  tx.serviceObligation.findMany({where:{chargeBillId:{in:ids}},select:{orderId:true,sequence:true,startDate:true,endDate:true,chargeBillId:true,serviceStageId:true}}),
 ]);
 return (await withBillBalances(tx,bills)).map(b=>{
  const order=orders.find((o:any)=>o.id===b.orderId&&o.customerId===b.customerId);
  if(!order)return {...b,period:null};
  const actual=periods.filter((p:any)=>p.orderId===b.orderId&&(b.type==='SUBSCRIPTION'?p.sequence===b.sequence&&(!b.serviceStageId||p.serviceStageId===b.serviceStageId):p.billId===b.id));
  const agreed=obligations.filter((o:any)=>o.orderId===b.orderId&&o.chargeBillId===b.id&&(!b.serviceStageId||o.serviceStageId===b.serviceStageId));
  let period=actual.length===1?interval(actual[0],'ACTUAL'):null;
  if(!period&&agreed.length===1)period=interval(agreed[0],'AGREED');
  if(!period&&b.type==='SUBSCRIPTION'&&sequence(b.sequence))period={sequence:b.sequence,startDate:null,endDate:null,basis:['AWAITING_CONTRACT_REVIEW','AWAITING_SIGNATURE','AWAITING_PAYMENT','AWAITING_HANDOVER'].includes(order.status)?'PENDING_HANDOVER':'UNVERIFIED'};
  return {...b,period};
 });
}
export function billReason(b:any):string{
 if(b.type==='SUBSCRIPTION')return b.period?.sequence===1?'首期租金':sequence(b.period?.sequence)?`第${b.period.sequence}期租金`:'租金';
 return ({BLIND_BOX_TERMINATION:'普通自愿提前解除补偿（不计积分）',BLIND_BOX_MINIMUM:'最低付费承诺补差（不计积分）',BLIND_BOX_DESIGNATION_LATE:'指定车迟还附加费',BLIND_BOX_DESIGNATION_PREPAY:'指定换车预付',BLIND_BOX_RETENTION_RENT:'原车留用附加租金',BLIND_BOX_ROTATION_OVERDUE:'轮换超期费用',LUXURY_SCENE:'场景用车费用',LUXURY_SETTLEMENT:'场景履约结算',LUXURY_EXTENSION:'场景延期升级差额',DEPOSIT:'押金',DEPOSIT_ADJUSTMENT:'押金调整',SWAP_ADJUSTMENT:'换车补差',DELAY_ADJUSTMENT:'延期费用',RETURN_SETTLEMENT:'还车结算费用',MILEAGE_EXCESS:'超里程费用',EXTRA_FEE:'附加费用',MILEAGE_PACK:'里程包费用',SWAP_CREDIT:'换车次数费用',PAYMENT_TEST:'测试支付'} as Record<string,string>)[b.type]||'其他费用';
}
