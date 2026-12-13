import {applyOffsets} from './statement-recovery-policy';
import {recoveryEntries,recoveryRecord} from './statement-recovery-ledger';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {transferKey,transferSummary,type Allocation} from './statement-transfer-policy';

type Event={createdAt:Date;id:string;transferId:string;seq:number;kind:string;payload:any;recordedBy:string;
 receiptKey:string|null;receiptSha256:string[];eventHash:string};
export type Transfer={id:string;version:number;settlementId:string;ownerId:string;amount:number;
 transferKey:string;requestHash:string;recordedBy:string;request:any;events:Event[];state:string};
export function instructionDigest({settlementId,ownerId,version,amount,transferKey,request,recordedBy}:Omit<Transfer,'events'|'state'|'requestHash'|'id'>){
 return canonicalHash({settlementId,ownerId,version,amount,transferKey,request,recordedBy});
}
export function eventDigest({transferId,seq,kind,payload,recordedBy,receiptKey,receiptSha256}:Omit<Event,'id'|'eventHash'|'createdAt'>,previousHash:string){
 return canonicalHash({transferId,seq,kind,payload,recordedBy,receiptKey,receiptSha256,previousHash});
}
function intact(ok:unknown):asserts ok{
 ensure(ok,409,'C04_LEDGER_INVALID','付款申请、回查记录或已核实金额不一致，请核对原始凭证');
}
function checkEvents(transfer:Transfer,payment:any){
 let previous=transfer.requestHash,state='REQUESTED',seq=0;
 for(const e of transfer.events){
  intact(e.seq===++seq&&e.transferId===transfer.id&&e.eventHash===eventDigest(e,previous));
  if(['PAID','FAILED'].includes(state)){
   intact(e.payload.observationId===transfer.events[seq-2].id&&
    (e.kind==='RETURNED'||e.kind==='CONFIRMED_'+state));
  }else{
   intact(!state.startsWith('CONFIRMED_')&&['UNKNOWN','NOT_CREDITED','PAID','FAILED'].includes(e.kind));
  }
  previous=e.eventHash;state=e.kind;
 }
 if(state==='CONFIRMED_PAID'){
  const observed=transfer.events.at(-2)!,verified=transfer.events.at(-1)!;
  intact(payment&&payment.status==='RECONCILED'&&payment.statementTransferId===transfer.id&&payment.amount===transfer.amount&&
   payment.ownerId===transfer.ownerId&&payment.accountVersionId===transfer.request.accountVersionId&&payment.accountHash===transfer.request.accountHash&&
   payment.recordedBy===observed.recordedBy&&payment.reconciledBy===verified.recordedBy&&
   payment.reference===observed.payload.receipt&&verified.receiptKey===transferKey(payment.reference)&&
   payment.paidOn.toISOString().slice(0,10)===observed.payload.paidAt.slice(0,10)&&
   canonicalHash(payment.evidenceFileIds)===canonicalHash(observed.payload.evidenceFileIds));
 }else intact(!payment);
 return state;
}
export async function transferLedger(tx:any,row:any,lines:any[],excludeRecovery?:string){
 const settlementId=row.id;
 const records:Transfer[]=await tx.partnerStatementTransfer.findMany({where:{settlementId},orderBy:{version:'asc'}});
 const payments:any[]=await tx.partnerSettlementPayment.findMany({where:{settlementId},orderBy:{version:'desc'}});
 const prior=payments.some(p=>!p.statementTransferId&&p.status!=='REJECTED');
 const events:Event[]=records.length?await tx.partnerStatementTransferEvent.findMany({
  where:{transferId:{in:records.map(r=>r.id)}},orderBy:{seq:'asc'}}):[];
 intact(!prior||!records.length);
 const matched=new Set<string>();
 const transfers=records.map((r,i)=>{
  intact(r.ownerId===row.ownerId&&r.settlementId===settlementId&&r.version===i+1&&
   r.request.accountVersionId===row.accountVersionId&&r.request.accountHash===row.accountHash&&
   r.transferKey===transferKey(r.request.transactionId)&&instructionDigest(r)===r.requestHash);
  const transfer={...r,events:events.filter(e=>e.transferId===r.id)};
  const payment=payments.find(p=>p.statementTransferId===r.id);
  if(payment)matched.add(payment.id);
  transfer.state=checkEvents(transfer,payment);
  return transfer;
 });
 intact(payments.every(p=>!p.statementTransferId||matched.has(p.id)));
 const cash=transferSummary(lines,transfers.map(t=>({
  state:t.state,amountFen:t.amount,allocations:t.request.allocations as Allocation[]})));
 const offsets=await recoveryEntries(tx,row.ownerId,{targetId:settlementId,...(excludeRecovery?{id:{not:excludeRecovery}}:{})});
 intact(!prior||!offsets.length);
 const balance=applyOffsets(cash,offsets.map(o=>({decision:o.decision,amount:o.amount,targetLineId:o.targetLineId!,
  targetDueOn:o.entry.targetDueOn,targetDueBasis:o.entry.targetDueBasis})));
 if(transfers.length||offsets.some(o=>o.decision!=='REJECT')||row.status==='SETTLED')intact(row.status===(
  balance.inFlightFen?'PAYMENT_RECORDED':balance.unpaidFen?'APPROVED':balance.offsetFen?'SETTLED':'PAID'));
 return {transfers,balance,prior,offsets,paymentVersion:payments[0]?.version??0};
}
export async function transferDetail(tx:any,row:any,lines:any[],readEvidence:boolean){
 if(!['APPROVED','PAYMENT_RECORDED','PAID','SETTLED'].includes(row.status))return {};
 const {balance,transfers,prior,offsets}=await transferLedger(tx,row,lines);
 if(prior)return {legacyPayment:true};
 const {phase,totalFen,paidFen,unpaidFen,inFlightFen,offsetFen,pendingOffsetFen}=balance;
 if(!readEvidence)return {balance:{phase,totalFen,paidFen,unpaidFen,inFlightFen,offsetFen,pendingOffsetFen}};
 // A settlement reader may see aggregates. Only authorized payment staff
 // can see request IDs, evidence and the operator timeline.
 return {balance,offsets:offsets.map(recoveryRecord),transfers:transfers.map(({request,...row})=>{
  const {accountHash,accountVersionId,...safe}=request;
  return {...row,request:safe};
 })};
}
