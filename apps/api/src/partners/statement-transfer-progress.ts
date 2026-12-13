import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {transferPhase} from './statement-transfer-policy';

type Statement={id:string;ownerId?:string;status:string;payableAmount:number};
export type PaymentProgress={phase:string;currentState:string|null;paidFen:number;unpaidFen:number;inFlightFen:number};
function consistent(value:unknown):asserts value{
 ensure(value,409,'C04_LEDGER_INVALID','付款进度与核对记录不一致，请联系平台核实');
}

// Both the portal list and detail start from an authorized set of settlements.
// Fetch only indices, amounts and outcomes. Bank payloads, files and reviewers stay private.
export async function withPaymentProgress<T extends Statement>(tx:Prisma.TransactionClient,rows:T[],ownerId?:string)
 :Promise<(T&{paymentProgress?:PaymentProgress})[]>{
 const ids=rows.filter(r=>['APPROVED','PAYMENT_RECORDED','PAID'].includes(r.status)).map(r=>r.id);
 if(!ids.length)return rows;
 const proofs=await tx.partnerStatementConfirmation.findMany({where:{settlementId:{in:ids},...(ownerId?{ownerId}:{})},
  select:{settlementId:true,ownerId:true}});
 if(!proofs.length)return rows;
 const owners=new Map(proofs.map(p=>[p.settlementId,p.ownerId]));
 const where={settlementId:{in:[...owners.keys()]},...(ownerId?{ownerId}:{})};
 const requests=await tx.partnerStatementTransfer.findMany({where,orderBy:{version:'asc'},
  select:{id:true,settlementId:true,ownerId:true,version:true,amount:true}});
 const payments=await tx.partnerSettlementPayment.findMany({where:{...where,status:{not:'REJECTED'}},
  select:{settlementId:true,ownerId:true,amount:true,status:true,statementTransferId:true}});
 const events=requests.length?await tx.partnerStatementTransferEvent.findMany({
  where:{transferId:{in:requests.map(t=>t.id)}},orderBy:{seq:'asc'},select:{transferId:true,kind:true}}):[];
 const state=new Map(events.map(e=>[e.transferId,e.kind]));
 const paid=new Map(payments.map(p=>[p.statementTransferId,p]));
 return rows.map(row=>{
  if(!owners.has(row.id))return row;
  const owner=owners.get(row.id);
  consistent(owner&&owner===(ownerId||row.ownerId)&&(!row.ownerId||row.ownerId===owner));
  const attempts=requests.filter(r=>r.settlementId===row.id);
  const entries=payments.filter(p=>p.settlementId===row.id);
  if(entries.some(p=>!p.statementTransferId)){consistent(!attempts.length);return row;}
  let paidFen=0,inFlightFen=0,matched=0,currentState:string|null=null;
  for(const [index,t] of attempts.entries()){
   consistent(!inFlightFen&&t.version===index+1&&t.ownerId===owner&&t.amount>0&&paidFen+t.amount<=row.payableAmount);
   currentState=state.get(t.id)??'REQUESTED';
   const entry=paid.get(t.id);
   if(currentState==='CONFIRMED_PAID'){
    consistent(entry&&entry.status==='RECONCILED'&&entry.ownerId===owner&&entry.settlementId===row.id&&entry.amount===t.amount);
    paidFen+=entry.amount;matched++;
   }else{
    consistent(!entry);
    if(currentState!=='CONFIRMED_FAILED')inFlightFen=t.amount;
   }
  }
  const unpaidFen=row.payableAmount-paidFen;
  consistent(matched===entries.length&&unpaidFen>=0&&row.status===(inFlightFen?'PAYMENT_RECORDED':paidFen&&!unpaidFen?'PAID':'APPROVED'));
  const phase=transferPhase(row.payableAmount,paidFen,inFlightFen,currentState);
  return {...row,paymentProgress:{phase,currentState,paidFen,unpaidFen,inFlightFen}};
 });
}
