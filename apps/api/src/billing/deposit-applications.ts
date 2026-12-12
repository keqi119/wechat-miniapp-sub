import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {refundCashState} from './refund-proof';
export const depositApplicationInclude={releases:true,settlement:true} as const;
const money=(n:any)=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
export function depositApplicationAmount(a:any){
 ensure(a&&money(a.amount)&&a.sourceHash===canonicalHash(a.source)&&['orderId','customerId','settlementId','targetBillId','sourceDepositBillId','sourcePaymentId','amount'].every(k=>a.source[k]===a[k])&&a.settlement?.status==='EXECUTED'&&a.settlement.id===a.settlementId&&a.settlement.orderId===a.orderId&&a.settlement.customerId===a.customerId&&a.settlement.sourceHash===canonicalHash(a.settlement.source)&&a.source.settlementHash===a.settlement.sourceHash,409,'DEPOSIT_APPLICATION_SOURCE');
 let released=0;for(const r of a.releases??[]){ensure(r.applicationId===a.id&&r.orderId===a.orderId&&r.customerId===a.customerId&&money(r.amount)&&r.sourceHash===canonicalHash(r.source)&&r.source.applicationId===a.id&&r.source.amount===r.amount,409,'DEPOSIT_RELEASE_SOURCE');released+=r.amount;}
 ensure(released<=a.amount,409,'DEPOSIT_RELEASE_SOURCE');return a.amount-released;
}
export function depositPaymentCapacity(payment:any,applications:any[]){
 ensure(payment.status==='SUCCEEDED'&&payment.providerTransactionId&&!payment.reconciliationRequired&&money(payment.amount)&&!refundCashState(payment.refunds??[]).hasConflict,409,'DEPOSIT_FUNDS_REVIEW');
 let applied=0;for(const a of applications){ensure(a.sourcePaymentId===payment.id&&a.sourceDepositBillId===payment.billId&&a.customerId===payment.customerId,409,'DEPOSIT_APPLICATION_SOURCE');applied+=depositApplicationAmount(a);}
 const available=payment.amount-refundCashState(payment.refunds??[]).reserved-applied;
 ensure(Number.isSafeInteger(available)&&available>=0,409,'DEPOSIT_FUNDS_REVIEW');return available;
}
export async function readPaymentDepositApplied(tx:any,paymentId:string){
 const rows=await tx.depositApplication.findMany({where:{sourcePaymentId:paymentId},include:depositApplicationInclude});
 return rows.reduce((n:number,r:any)=>n+depositApplicationAmount(r),0);
}
export function appliedDepositForBill(bill:any){
 let amount=0;for(const a of bill.depositApplications??[]){ensure(a.targetBillId===bill.id&&a.orderId===bill.orderId&&a.customerId===bill.customerId,409,'DEPOSIT_APPLICATION_SOURCE');amount+=depositApplicationAmount(a);}return amount;
}
