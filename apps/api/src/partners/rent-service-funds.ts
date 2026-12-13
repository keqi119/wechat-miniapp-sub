import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {balanceFromBill,type billBalanceInclude} from '../billing/bill-balance';
import {depositApplicationAmount} from '../billing/deposit-applications';
import {receivableCash} from '../billing/receivable-cash';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';

export function monthSource(value:unknown):asserts value{
 ensure(value,409,'C03_MONTH_SOURCE','请核对签约月费、实车时段与原始租金账单');
}
type Bill=Prisma.BillGetPayload<{include:typeof billBalanceInclude}>;
type Entry={kind:'CASH'|'APPLIED_DEPOSIT';id:string;paymentId:string;occurredAt:string;amountFen:number;sourceHash:string};
export type BaseRentFunds={
 verified:boolean;billId:string;billSequence:number;grossFen:number;cashFen:number;depositFen:number;payments:Entry[];
};
const time=(t:Date|null,asOf:number):t is Date=>t instanceof Date&&Number.isFinite(+t)&&+t>0&&+t<=asOf;

// Under this policy a credit or reduction can target only a particular period.
// Never turn a change in the bill total into an assumed pro-rata refund.
export function paidBaseRent(b:Bill,orderId:string,customerId:string,fee:number,asOf:number,
 kind:'SUBSCRIPTION'|'BLIND_BOX_RETENTION_RENT'='SUBSCRIPTION'):BaseRentFunds{
 monthSource(b.id&&b.type===kind&&['SUBSCRIPTION','BLIND_BOX_RETENTION_RENT'].includes(kind)&&b.orderId===orderId&&b.customerId===customerId&&
  b.amount===fee&&Number.isSafeInteger(fee)&&fee>0&&fee<=2147483647&&Number.isSafeInteger(b.sequence)&&b.sequence>0);
 const base={billId:b.id,billSequence:b.sequence,grossFen:b.amount};
 const hold:BaseRentFunds={...base,verified:false,cashFen:0,depositFen:0,payments:[]};
 if(!['PENDING','PAID'].includes(b.status)||b.adjustments.length||b.credits.length||b.segmentReductions.length)return hold;
 try{
  const cash=receivableCash(b);
  if(!cash.valid||cash.refundPending||cash.returned||cash.net!==b.paidAmount)return hold;
  const balance=balanceFromBill(b),payments:Entry[]=[];
  for(const p of b.payments){
   if(p.status==='FAILED'||p.status==='CLOSED')continue;
   if(p.status!=='SUCCEEDED'||!p.providerTransactionId||!time(p.succeededAt,asOf)||p.allocations?.length)return hold;
   payments.push({kind:'CASH',id:p.id,paymentId:p.id,occurredAt:p.succeededAt.toISOString(),
    amountFen:p.amount,sourceHash:canonicalHash({id:p.id,billId:b.id,amount:p.amount,receipt:p.providerTransactionId,at:p.succeededAt})});
  }
  const deposits=new Set<string>();
  for(const a of b.depositApplications){
   if(!a.id||!a.sourcePaymentId||deposits.has(a.id)||a.releases.length||!time(a.createdAt,asOf))return hold;
   deposits.add(a.id);
   payments.push({kind:'APPLIED_DEPOSIT',id:a.id,paymentId:a.sourcePaymentId,occurredAt:a.createdAt.toISOString(),
    amountFen:depositApplicationAmount(a),sourceHash:a.sourceHash});
  }
  const depositFen=balance.depositAppliedAmount??0;
  if(!payments.length||balance.cashRefundDueAmount||cash.net+depositFen>fee||
   payments.reduce((n,p)=>n+p.amountFen,0)!==cash.net+depositFen)return hold;
  payments.sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt)||a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id));
  return {...base,verified:true,cashFen:cash.net,depositFen,payments};
 }catch(e){
  if(!(e instanceof HttpException&&e.getStatus()===409))throw e;
  return hold;
 }
}
