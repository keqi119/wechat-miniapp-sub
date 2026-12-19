import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {depositReturnSelect,returnedDepositForBill,returnedRentForBill} from './deposit-returns';
import {receivableCash} from './receivable-cash';
import {appliedDepositForBill,depositApplicationInclude} from './deposit-applications';

export interface BillBalanceInput {
 grossAmount:number;
 serviceReductionAmount:number;
 netCashAppliedAmount:number;
 creditAmount:number;
 depositAppliedAmount?:number;
 depositReturnedAmount?:number;
}
export interface BillBalance extends BillBalanceInput {
 effectiveReceivableAmount:number;
 payableAmount:number;
 cashRefundDueAmount:number;
}

/** Callers verify source ledgers first. Credits are compensation, never cash. */
export const billBalanceInclude={designationCheckout:{select:{status:true,paymentId:true,sourceHash:true,
 settlements:{where:{kind:'APPROVE'},select:{paymentId:true,revision:true,source:true,sourceHash:true}}}},payments:{include:{refunds:{include:{obligation:{select:depositReturnSelect}}},allocations:true}},adjustments:true,credits:{include:{releases:true}},depositApplications:{include:depositApplicationInclude},segmentReductions:true} as const;
// Only the confirmed receipt reduces the booked bill. Additional receipts are returned separately.
function designationReduction(bill:any){
 if(bill.type!=='BLIND_BOX_DESIGNATION_PREPAY')return 0;
 const c=bill.designationCheckout;
 ensure(c,409,'BLIND_BOX_CANCELLATION_SOURCE');
 if(bill.status==='VOID')return bill.amount;
 if(c.status!=='CONFIRMED')return 0;
 let revision=0,value=0;
 for(const e of c.settlements){
  if(e.paymentId!==c.paymentId)continue;
  const a=e.source?.reduction;
  ensure(a&&canonicalHash(e.source)===e.sourceHash&&e.source.kind==='APPROVE'&&e.source.revision===e.revision&&
   e.source.version==='B07-R4'&&a.paymentId===c.paymentId&&a.billId===bill.id&&a.checkoutHash===c.sourceHash&&
   a.orderId===bill.orderId&&a.customerId===bill.customerId&&Number.isSafeInteger(a.amount)&&a.amount>=0&&a.amount<=bill.amount,
   409,'BLIND_BOX_CANCELLATION_SOURCE');
  if(e.revision>revision){revision=e.revision;value=a.amount;}
 }
 return value;
}
export function balanceFromBill(bill:any){
 const cash=receivableCash(bill);
 for(const r of bill.segmentReductions??[])ensure(r.sourceHash===canonicalHash(r.source)&&r.source.billId===bill.id&&r.source.segmentId===r.segmentId&&r.source.amount===r.amount,409,'SEGMENT_REDUCTION_SOURCE');
 ensure(cash.valid,409,'BILL_FUNDS_REVIEW','账单收退款需核对');
 const sum=(rows:any[])=>rows.reduce((n,r)=>{
  ensure(r.billId===bill.id&&r.orderId===bill.orderId&&r.customerId===bill.customerId&&Number.isSafeInteger(r.amount)&&r.amount>0,409,'BILL_FUNDS_REVIEW');
  return n+r.amount;
 },0);
 const reduction=returnedRentForBill(bill)+designationReduction(bill)+sum(bill.adjustments)+sum(bill.segmentReductions??[])-2*sum(bill.adjustments.filter((a:any)=>a.direction===-1)),credit=sum(bill.credits)-bill.credits.reduce((n:number,c:any)=>{
  const released=(c.releases??[]).reduce((s:number,r:any)=>{ensure(r.creditId===c.id&&r.orderId===bill.orderId&&r.customerId===bill.customerId&&Number.isSafeInteger(r.amount)&&r.amount>0,409,'BILL_FUNDS_REVIEW');return s+r.amount;},0);
  ensure(released<=c.amount,409,'BILL_FUNDS_REVIEW');return n+released;
 },0);
 if(reduction||credit)ensure(!bill.payments.some((p:any)=>p.allocations?.length),409,'BILL_ALLOCATION_REVIEW','原收款存在单独的分配记录');
 const deposit=appliedDepositForBill(bill),returned=returnedDepositForBill(bill);
 try{return projectBillBalance({grossAmount:bill.amount,netCashAppliedAmount:cash.net,serviceReductionAmount:reduction,creditAmount:credit,...(returned?{depositReturnedAmount:returned}:{}),...(deposit?{depositAppliedAmount:deposit}:{})});}
 catch{throwBalanceReview();}
}
function throwBalanceReview():never{ensure(false,409,'BILL_FUNDS_REVIEW','现金、减免和抵扣金额需核对');}
export async function readBillBalance(tx:any,billId:string){
 const bill=await tx.bill.findUniqueOrThrow({where:{id:billId},include:billBalanceInclude});
 return balanceFromBill(bill);
}
export function projectBillBalance(source:BillBalanceInput):BillBalance {
 const {grossAmount,serviceReductionAmount,netCashAppliedAmount,creditAmount}=source,depositAppliedAmount=source.depositAppliedAmount??0,depositReturnedAmount=source.depositReturnedAmount??0;
 for(const value of [grossAmount,serviceReductionAmount,netCashAppliedAmount,creditAmount,depositAppliedAmount,depositReturnedAmount]){
  if(!Number.isSafeInteger(value)||value<0||value>2147483647)throw new RangeError('BILL_BALANCE_AMOUNT_INVALID');
 }
 const effectiveReceivableAmount=grossAmount-serviceReductionAmount-depositReturnedAmount;
 if(effectiveReceivableAmount<0||netCashAppliedAmount>grossAmount||creditAmount+depositAppliedAmount>Math.max(0,effectiveReceivableAmount-netCashAppliedAmount))throw new RangeError('BILL_BALANCE_ALLOCATION_REVIEW');
 return {grossAmount,serviceReductionAmount,effectiveReceivableAmount,netCashAppliedAmount,creditAmount,
  ...(source.depositReturnedAmount===undefined?{}:{depositReturnedAmount}),
  ...(source.depositAppliedAmount===undefined?{}:{depositAppliedAmount}),payableAmount:Math.max(0,effectiveReceivableAmount-netCashAppliedAmount-creditAmount-depositAppliedAmount),
  cashRefundDueAmount:Math.max(0,netCashAppliedAmount-effectiveReceivableAmount)};
}
