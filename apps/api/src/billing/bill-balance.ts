import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {receivableCash} from './receivable-cash';
import {appliedDepositForBill,depositApplicationInclude} from './deposit-applications';

export interface BillBalanceInput {
 grossAmount:number;
 serviceReductionAmount:number;
 netCashAppliedAmount:number;
 creditAmount:number;
 depositAppliedAmount?:number;
}
export interface BillBalance extends BillBalanceInput {
 effectiveReceivableAmount:number;
 payableAmount:number;
 cashRefundDueAmount:number;
}

/** Callers verify source ledgers first. Credits are compensation, never cash. */
export const billBalanceInclude={payments:{include:{refunds:true,allocations:true}},adjustments:true,credits:{include:{releases:true}},depositApplications:{include:depositApplicationInclude},segmentReductions:true} as const;
export function balanceFromBill(bill:any){
 const cash=receivableCash(bill);
 for(const r of bill.segmentReductions??[])ensure(r.sourceHash===canonicalHash(r.source)&&r.source.billId===bill.id&&r.source.segmentId===r.segmentId&&r.source.amount===r.amount,409,'SEGMENT_REDUCTION_SOURCE');
 ensure(cash.valid,409,'BILL_FUNDS_REVIEW','账单收退款需核对');
 const sum=(rows:any[])=>rows.reduce((n,r)=>{
  ensure(r.billId===bill.id&&r.orderId===bill.orderId&&r.customerId===bill.customerId&&Number.isSafeInteger(r.amount)&&r.amount>0,409,'BILL_FUNDS_REVIEW');
  return n+r.amount;
 },0);
 const reduction=sum(bill.adjustments)+sum(bill.segmentReductions??[])-2*sum(bill.adjustments.filter((a:any)=>a.direction===-1)),credit=sum(bill.credits)-bill.credits.reduce((n:number,c:any)=>{
  const released=(c.releases??[]).reduce((s:number,r:any)=>{ensure(r.creditId===c.id&&r.orderId===bill.orderId&&r.customerId===bill.customerId&&Number.isSafeInteger(r.amount)&&r.amount>0,409,'BILL_FUNDS_REVIEW');return s+r.amount;},0);
  ensure(released<=c.amount,409,'BILL_FUNDS_REVIEW');return n+released;
 },0);
 if(reduction||credit)ensure(!bill.payments.some((p:any)=>p.allocations?.length),409,'BILL_ALLOCATION_REVIEW','原收款存在单独的分配记录');
 const deposit=appliedDepositForBill(bill);
 try{return projectBillBalance({grossAmount:bill.amount,netCashAppliedAmount:cash.net,serviceReductionAmount:reduction,creditAmount:credit,...(deposit?{depositAppliedAmount:deposit}:{})});}
 catch{throwBalanceReview();}
}
function throwBalanceReview():never{ensure(false,409,'BILL_FUNDS_REVIEW','现金、减免和抵扣金额需核对');}
export async function readBillBalance(tx:any,billId:string){
 const bill=await tx.bill.findUniqueOrThrow({where:{id:billId},include:billBalanceInclude});
 return balanceFromBill(bill);
}
export function projectBillBalance(source:BillBalanceInput):BillBalance {
 const {grossAmount,serviceReductionAmount,netCashAppliedAmount,creditAmount}=source,depositAppliedAmount=source.depositAppliedAmount??0;
 for(const value of [grossAmount,serviceReductionAmount,netCashAppliedAmount,creditAmount,depositAppliedAmount]){
  if(!Number.isSafeInteger(value)||value<0||value>2147483647)throw new RangeError('BILL_BALANCE_AMOUNT_INVALID');
 }
 const effectiveReceivableAmount=grossAmount-serviceReductionAmount;
 if(effectiveReceivableAmount<0||netCashAppliedAmount>grossAmount||creditAmount+depositAppliedAmount>Math.max(0,effectiveReceivableAmount-netCashAppliedAmount))throw new RangeError('BILL_BALANCE_ALLOCATION_REVIEW');
 return {grossAmount,serviceReductionAmount,effectiveReceivableAmount,netCashAppliedAmount,creditAmount,
  ...(source.depositAppliedAmount===undefined?{}:{depositAppliedAmount}),payableAmount:Math.max(0,effectiveReceivableAmount-netCashAppliedAmount-creditAmount-depositAppliedAmount),
  cashRefundDueAmount:Math.max(0,netCashAppliedAmount-effectiveReceivableAmount)};
}
