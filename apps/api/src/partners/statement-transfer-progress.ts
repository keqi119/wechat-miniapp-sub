import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {offsetPhase,recoveryProgress} from './statement-recovery-policy';
import {transferPhase} from './statement-transfer-policy';

type Statement={id:string;ownerId?:string;status:string;payableAmount:number};
export type PaymentProgress={offsetFen?:number;pendingOffsetFen?:number;phase:string;currentState:string|null;paidFen:number;unpaidFen:number;inFlightFen:number};
function consistent(value:unknown):asserts value{
 ensure(value,409,'C04_LEDGER_INVALID','付款进度与核对记录不一致，请联系平台核实');
}

// Both the portal list and detail start from an authorized set of settlements.
// Fetch only indices, amounts and outcomes. Bank payloads, files and reviewers stay private.
export async function withPaymentProgress<T extends Statement>(tx:Prisma.TransactionClient,rows:T[],ownerId?:string)
 :Promise<(T&{paymentProgress?:PaymentProgress;recoveryProgress?:ReturnType<typeof recoveryProgress>})[]>{
 const ids=rows.filter(r=>['APPROVED','PAYMENT_RECORDED','PAID','SETTLED','OFFSET_REQUIRED','RECOVERED'].includes(r.status)).map(r=>r.id);
 if(!ids.length)return rows;
 const proofs=await tx.partnerStatementConfirmation.findMany({where:{settlementId:{in:ids},...(ownerId?{ownerId}:{})},
  select:{settlementId:true,ownerId:true}});
 if(!proofs.length)return rows;
 const owners=new Map(proofs.map(p=>[p.settlementId,p.ownerId]));
 const where={settlementId:{in:[...owners.keys()]},...(ownerId?{ownerId}:{})};
 const recoveries=await tx.partnerStatementRecovery.findMany({where:{...(ownerId?{ownerId}:{}),OR:[
  {settlementId:where.settlementId},{targetId:where.settlementId}]},orderBy:{version:'asc'},
  select:{id:true,settlementId:true,ownerId:true,kind:true,amount:true,targetId:true}});
 const reviews=recoveries.length?await tx.partnerStatementRecoveryReview.findMany({
  where:{recoveryId:{in:recoveries.map(r=>r.id)}},select:{recoveryId:true,decision:true}}):[];
 const lookup=new Map(reviews.map(d=>[d.recoveryId,d.decision]));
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
  const changes=recoveries.filter(r=>r.settlementId===row.id||r.targetId===row.id)
   .map(r=>({...r,decision:lookup.get(r.id)??null}));
  consistent(changes.every(c=>c.ownerId===owner));
  if(row.payableAmount<0){
   const progress=recoveryProgress(row.payableAmount,changes);
   consistent(!entries.length&&!attempts.length&&changes.every(c=>c.settlementId===row.id)&&
    row.status===(progress.outstandingFen?'OFFSET_REQUIRED':'RECOVERED'));
   return {...row,recoveryProgress:progress};
  }
  consistent(changes.every(c=>c.targetId===row.id&&c.kind==='OFFSET'));
  const offsetFen=changes.reduce((sum,c)=>sum+(c.decision==='APPROVE'?c.amount:0),0);
  const pending=changes.filter(c=>!c.decision),pendingOffsetFen=pending[0]?.amount??0;
  consistent(pending.length<=1);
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
  const unpaidFen=row.payableAmount-paidFen-offsetFen;
  consistent(matched===entries.length&&unpaidFen>=0&&row.status===(inFlightFen?'PAYMENT_RECORDED':
    offsetFen&&!unpaidFen?'SETTLED':paidFen&&!unpaidFen?'PAID':'APPROVED'));
  const phase=offsetPhase(transferPhase(row.payableAmount,paidFen,inFlightFen,currentState),
    row.payableAmount,paidFen,inFlightFen,offsetFen,pendingOffsetFen);
  return {...row,paymentProgress:{phase,currentState,paidFen,unpaidFen,inFlightFen,
   ...(offsetFen||pendingOffsetFen?{offsetFen,pendingOffsetFen}:{})}};
 });
}
