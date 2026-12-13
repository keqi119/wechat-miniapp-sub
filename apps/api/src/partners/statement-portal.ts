import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {isMonthly,validateConfirmation} from './monthly-statement-evidence';
import {maskedAccount} from './revenue-types';
import {partnerStatementLine} from './statement-portal-line';
import {transferLedger} from './statement-transfer-ledger';
import {withPaymentProgress} from './statement-transfer-progress';

function safeAccount(value:Prisma.JsonValue){
 const account=value as {accountName:string;bankName:string;accountNumber:string};
 ensure(typeof account?.accountNumber==='string'&&typeof account.accountName==='string'&&typeof account.bankName==='string',
  409,'C04_ACCOUNT','请联系平台核对收款资料');
 const {accountName,bankName,accountNumber}=account;
 return maskedAccount({accountName,bankName,accountNumber});
}

// The caller has checked the current read-only grant in this same transaction.
export async function partnerStatementDetail(tx:Prisma.TransactionClient,ownerId:string,id:string){
 const row=await tx.partnerSettlement.findUnique({where:{id}});
 ensure(row?.ownerId===ownerId&&['APPROVED','PAYMENT_RECORDED','PAID','OFFSET_REQUIRED','SETTLED','RECOVERED'].includes(row.status),
  404,'NOT_FOUND','结算单不存在');
 const details=await tx.partnerSettlementLine.findMany({where:{settlementId:id,ownerId},orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const monthly=isMonthly(details);
 if(monthly){
  ensure(row.reviewedBy&&row.reviewedAt&&details.reduce((sum,l)=>sum+l.payableAmount,0)===row.payableAmount,
   409,'C04_PORTAL_SOURCE','请联系平台核实已复核的结算金额');
  // The historical statement is immutable. Do not recalculate it using today's agreement or subsequent refunds.
  await validateConfirmation(tx,row,details);
 }
 const [{paymentProgress,recoveryProgress}]=await withPaymentProgress(tx,[row],ownerId);
 const ledger=monthly&&paymentProgress?await transferLedger(tx,row,details):null;
 if(ledger&&paymentProgress){
  const b=ledger.balance;
  ensure(!ledger.prior&&b.totalFen===row.payableAmount&&b.paidFen===paymentProgress.paidFen&&
   b.unpaidFen===paymentProgress.unpaidFen&&b.offsetFen===(paymentProgress.offsetFen??0)&&b.inFlightFen===paymentProgress.inFlightFen,
   409,'C04_LEDGER_INVALID','请联系平台核对逐车付款金额');
 }
 const lines=details.map(line=>{
  if(!monthly){
   const {id,orderId,category,payableAmount,explanation}=line;
   return {id,orderId,category,payableAmount,explanation};
  }
  const balance=ledger?.balance.lines.find(l=>l.lineId===line.id);
  ensure(!ledger||balance,409,'C04_LEDGER_INVALID','请联系平台核对逐车付款进度');
  return partnerStatementLine(ownerId,line,balance);
 });
 return {id,status:row.status,periodStart:row.periodStart,periodEnd:row.periodEnd,payableAmount:row.payableAmount,
  explanation:row.explanation,account:safeAccount(row.accountSnapshot),lines,
  ...(recoveryProgress?{recoveryProgress}:{}),...(paymentProgress?{paymentProgress}:{}),
  feedback:await tx.partnerSettlementFeedback.findMany({where:{settlementId:id,ownerId},
   select:{id:true,status:true,message:true,resolution:true,createdAt:true}})};
}
