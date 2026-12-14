import {initialMonths} from './term-plan';
import type {Prisma} from '@prisma/client';
import {receivableCash} from '../billing/receivable-cash';
import type {BlindBoxReservation} from './reservations';

export const blindBoxFundingInclude={payments:{orderBy:{id:'asc'},include:{refunds:true}}} satisfies Prisma.BillInclude;
type FundingPayment={
 id:string;billId:string;customerId:string;amount:number;status:string;succeededAt:Date|null;providerTransactionId:string|null;
 reconciliationRequired:boolean;appId:string|null;merchantId:string|null;payerOpenId:string|null;refunds:unknown[];
};
type FundingBill={id:string;orderId:string;customerId:string;type:string;sequence:number;amount:number;paidAmount:number;status:string;payments:FundingPayment[]};
type FundingFacts=Pick<BlindBoxReservation,'orderId'|'customerId'|'appId'|'segmentMonths'|'expiresAt'>&{
 packageSnapshot:Pick<BlindBoxReservation['packageSnapshot'],'depositFen'|'monthlyFen'>&{ruleVersionId?:string};
};

/** Use only existing payments whose app/merchant/amount/identity were recorded by verified settlement. */
export function readBlindBoxInitialFunds(row:FundingFacts,bills:FundingBill[],payerOpenId:string,contractEffectiveAt:Date){
 const {customerId,orderId,appId,segmentMonths,expiresAt,packageSnapshot:{depositFen,monthlyFen}}=row;
 const ordered=[...bills].sort((left,right)=>left.sequence-right.sequence);
 if(!orderId||!payerOpenId||!Number.isFinite(+contractEffectiveAt)||ordered.length!==initialMonths(row.packageSnapshot,segmentMonths)+1)return null;
 const paymentIds:string[]=[],transactions=new Set<string>();
 for(const [sequence,bill] of ordered.entries()){
  const type=sequence===0?'DEPOSIT':'SUBSCRIPTION';
  const amount=sequence===0?depositFen:monthlyFen;
  if(bill.orderId!==orderId||bill.customerId!==customerId||bill.type!==type||bill.sequence!==sequence||
   bill.status!=='PAID'||bill.amount!==amount||bill.paidAmount!==amount)return null;
  const cash=receivableCash(bill);
  if(!cash.valid||cash.refundPending||cash.net!==amount||
   bill.payments.some(payment=>payment.status==='CREATING'||payment.status==='PENDING'))return null;
  for(const p of bill.payments.filter(payment=>payment.status==='SUCCEEDED')){
   if(p.appId!==appId||!p.merchantId?.trim()||p.payerOpenId!==payerOpenId||!p.providerTransactionId?.trim()||
    !p.succeededAt||!(contractEffectiveAt<=p.succeededAt&&p.succeededAt<expiresAt)||transactions.has(p.providerTransactionId))return null;
   transactions.add(p.providerTransactionId);
   paymentIds.push(p.id);
  }
 }
 return {paidBillIds:ordered.map(bill=>bill.id),paymentIds};
}
