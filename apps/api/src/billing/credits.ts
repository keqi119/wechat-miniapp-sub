import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {balanceFromBill,billBalanceInclude} from './bill-balance';
import {receivableCash} from './receivable-state';

export async function currentCompensationTargets(tx:any,orderId:string,customerId:string,asOf:number){
 const date=new Date(new Date(asOf+8*3600000).toISOString().slice(0,10)+'T00:00:00Z');
 const periods=await tx.usagePeriod.findMany({where:{orderId,status:{not:'CANCELLED'},startDate:{lte:date}},select:{sequence:true}});
 const targets=await tx.bill.findMany({where:{orderId,customerId,status:'PENDING',OR:[{type:'SUBSCRIPTION',sequence:{in:periods.map((p:any)=>p.sequence)}},{type:{in:['EXTRA_FEE','LUXURY_SCENE','LUXURY_EXTENSION','LUXURY_SETTLEMENT']},reviewedAt:{not:null},dueDate:{lte:date}}]},orderBy:[{dueDate:'asc'},{sequence:'asc'},{id:'asc'}],select:{id:true}});
 return targets.map((b:any)=>b.id);
}
export async function applyCompensation(tx:any,line:any,billIds:string[],actorId:string,release?:{id:string;amount:number}){
 let remaining=release?.amount??line.amount;
 for(const id of billIds){
  if(!remaining)break;
  const b=await tx.bill.findUniqueOrThrow({where:{id},include:billBalanceInclude});
  ensure(b.customerId===line.customerId&&b.orderId===line.orderId&&['SUBSCRIPTION','EXTRA_FEE','LUXURY_SCENE','LUXURY_EXTENSION','LUXURY_SETTLEMENT'].includes(b.type),409,'CREDIT_BILL_SOURCE');
  if(b.status!=='PENDING')continue;
  const cash=receivableCash(b);
  ensure(cash.valid&&cash.net===b.paidAmount&&!cash.refundPending&&!b.payments.some((p:any)=>p.allocations.length||['CREATING','PENDING'].includes(p.status)),409,'BILL_FUNDS_REVIEW');
  const balance=balanceFromBill(b),amount=Math.min(remaining,balance.payableAmount);
  if(amount===0)continue;
  await tx.billCredit.create({data:{sourceKey:canonicalHash([line.id,id,release?.id??null]),creditReleaseId:release?.id,lineId:line.id,billId:id,orderId:b.orderId,customerId:b.customerId,amount}});
  remaining-=amount;
  if(amount===balance.payableAmount)await tx.bill.update({where:{id},data:{status:'PAID'}});
 }
 if(remaining)await tx.compensationPayout.create({data:{sourceKey:canonicalHash([line.id,release?.id??null]),creditReleaseId:release?.id,lineId:line.id,orderId:line.orderId,customerId:line.customerId,amount:remaining,createdBy:actorId}});
}
