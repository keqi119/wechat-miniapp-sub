import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertIndependentStaffReview,requirePartnerCapability} from './capabilities';
import {changedRevision,financeCommand,type RevenueActor} from './revenue-types';
import {checkedEvidence,isMonthly,statementHash} from './monthly-statement-evidence';
import {checkNewRentTransfer} from './rent-adjustment-source';
import {SettlementService} from './settlements';
import {assertQuerySequence,attemptInput,observationInput,reconcileInput,requestLines,transferKey,type Observation} from './statement-transfer-policy';
import {rejectLegacyReceipt,rejectVerifiedReceipt} from './statement-transfer-receipts';
import {eventDigest,instructionDigest,transferLedger,type Transfer} from './statement-transfer-ledger';

type Ledger=Awaited<ReturnType<typeof transferLedger>>;
type Evidence=Awaited<ReturnType<typeof checkedEvidence>>;
type Scope={row:any;lines:any[];ledger:Ledger};

async function act(tx:any,actor:RevenueActor,id:string,action:string,body:{revision:number;idempotencyKey:string},
 work:(scope:Scope)=>Promise<any>){
 await requirePartnerCapability(tx,actor,action.startsWith('reconcile:')?'partner.payments.review':'partner.payments.record');
 await requirePartnerCapability(tx,actor,'partner.payments.read');
 await requirePartnerCapability(tx,actor,'partner.settlements.read');
 const initial=await tx.partnerSettlement.findUnique({where:{id}});
 ensure(initial,404,'NOT_FOUND','结算单不存在');
 return financeCommand(tx,actor,initial.ownerId,'settlement.payment.'+action,body,async()=>{
  const row=await tx.partnerSettlement.findUnique({where:{id}});
  changedRevision(row,body.revision);
  const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:id}});
  ensure(isMonthly(lines),409,'C04_REQUIRED','该结算单沿用原付款登记方式');
  ensure(row.payableAmount>0,409,'C04_NOT_PAYABLE','调减或零金额单据不能登记向合作商付款');
  const ledger=await transferLedger(tx,row,lines);
  ensure(!ledger.prior,409,'C04_LEGACY_PAYMENT','请完成原先的付款核对，不能重复登记付款申请');
  return work({row,lines,ledger});
 });
}
async function advance(tx:any,actor:RevenueActor,row:any,status:string,transferId:string,action:string,eventId?:string){
 const result=await tx.partnerSettlement.update({where:{id:row.id},data:{status,revision:{increment:1}}});
 await audit(tx,actor.id,'PARTNER_C04_TRANSFER_'+action,'partner-settlements',row.id,{transferId,eventId,revision:result.revision});
 return {transferId,...(eventId?{eventId}:{}),revision:result.revision,status};
}
function currentTransfer(scope:Scope,transferId:string){
 const current=scope.ledger.transfers.at(-1);
 ensure(current&&current.id===transferId&&scope.row.status==='PAYMENT_RECORDED'&&scope.ledger.balance.inFlightFen>0,
  409,'C04_TRANSFER','付款申请不属于该单或已处理完成');
 return current;
}
async function append(tx:any,actor:RevenueActor,t:Transfer,kind:string,payload:any,
 receiptKey:string|null=null,receiptSha256:string[]=[]){
 const fields={transferId:t.id,seq:t.events.length+1,recordedBy:actor.id,kind,payload,receiptKey,receiptSha256};
 const eventHash=eventDigest(fields,t.events.at(-1)?.eventHash||t.requestHash);
 return tx.partnerStatementTransferEvent.create({data:{...fields,eventHash}});
}

export async function startTransfer(tx:any,actor:RevenueActor,id:string,raw:unknown){
 const input=attemptInput.parse(raw);
 return act(tx,actor,id,'record:c04-request:'+id,input,async({row,lines,ledger})=>{
  ensure(!ledger.balance.inFlightFen,409,'C04_IN_FLIGHT','请先查清上一笔付款结果，暂不能登记新申请');
  ensure(row.status==='APPROVED'&&row.reviewedBy&&row.reviewedAt&&row.payableAmount>0,
   409,'SETTLEMENT_PAYMENT_STATE','只有已复核且有待付余额的月结单可以登记付款申请');
  const amount=requestLines(ledger.balance,input.allocations);
  await new SettlementService().validate(tx,row);
  await checkNewRentTransfer(tx,row,lines,input.allocations);
  const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:id}});
  const at=Date.parse(input.requestedAt);
  ensure(at>=+row.reviewedAt&&at>=Date.parse(proof.basis.confirmedAt)&&at<=Date.now()&&
   ledger.transfers.every(t=>at>=Date.parse(t.request.requestedAt)&&t.events.every(e=>
    (!e.payload.queriedAt||at>=Date.parse(e.payload.queriedAt))&&(!e.kind.startsWith('CONFIRMED_')||at>=+e.createdAt))),
   409,'C04_REQUEST_TIME','申请时间须在对账确认、上次查询及复核后且不晚于当前时间');
  const key=transferKey(input.transactionId);
  ensure(!await tx.partnerStatementTransfer.findUnique({where:{transferKey:key}}),
   409,'C04_REQUEST_DUPLICATE','该渠道交易标识已登记，请继续跟踪原申请');
  const evidence=await checkedEvidence(tx,row.ownerId,input.evidenceFileIds,'PAYMENT');
  const {revision,idempotencyKey,...details}=input;
  const request={...details,evidence,accountVersionId:row.accountVersionId,accountHash:row.accountHash,
   statementHash:statementHash(row,lines),proofHash:proof.proofHash};
  const fields={settlementId:id,ownerId:row.ownerId,version:ledger.transfers.length+1,amount,transferKey:key,request,recordedBy:actor.id};
  const record=await tx.partnerStatementTransfer.create({data:{...fields,requestHash:instructionDigest(fields)}});
  return advance(tx,actor,row,'PAYMENT_RECORDED',record.id,'REQUEST');
 });
}
async function receiptChecks(tx:any,t:Transfer,result:Observation,evidence:Evidence){
 const hashes=evidence.map(f=>f.sha256);
 ensure(new Set(hashes).size===hashes.length&&!t.request.evidence.some((f:any)=>hashes.includes(f.sha256)),
  409,'C04_RECEIPT_EVIDENCE','请单独提供银行查询或回单凭证，不可使用付款申请原件');
 if(result.outcome!=='PAID')return;
 ensure(result.amountFen===t.amount,409,'C04_RECEIPT_AMOUNT','实际回单与申请金额不一致，请保留原申请继续核查');
 await rejectVerifiedReceipt(tx,result.receipt,evidence);
 await rejectLegacyReceipt(tx,result.receipt,hashes);
}
export async function observeTransfer(tx:any,actor:RevenueActor,id:string,transferId:string,raw:unknown){
 const input=observationInput.parse(raw);
 return act(tx,actor,id,'record:c04-result:'+id+':'+transferId,input,async scope=>{
  const t=currentTransfer(scope,transferId);
  ensure(!['PAID','FAILED'].includes(t.state),409,'C04_REVIEW_PENDING','已收到明确结果，待另一位人员核对');
  const requested=Date.parse(t.request.requestedAt);
  const previous=t.events.reduce((last,e)=>e.payload.queriedAt?Date.parse(e.payload.queriedAt):last,requested);
  assertQuerySequence(requested,previous,input,Date.now());
  const evidence=await checkedEvidence(tx,t.ownerId,input.evidenceFileIds,'PAYMENT');
  await receiptChecks(tx,t,input,evidence);
  const {revision,idempotencyKey,...observation}=input;
  const event=await append(tx,actor,t,input.outcome,{...observation,evidence});
  return advance(tx,actor,scope.row,'PAYMENT_RECORDED',t.id,event.kind,event.id);
 });
}

async function verifyOriginal(tx:any,ownerId:string,source:any){
 const list=await checkedEvidence(tx,ownerId,source.evidenceFileIds,'PAYMENT');
 ensure(canonicalHash(list)===canonicalHash(source.evidence),409,'SETTLEMENT_EVIDENCE_CHANGED','付款追踪原件已变化，请核对银行原件');
 return list;
}
export async function reconcileTransfer(tx:any,actor:RevenueActor,id:string,transferId:string,raw:unknown){
 const input=reconcileInput.parse(raw);
 return act(tx,actor,id,'reconcile:c04:'+id+':'+transferId,input,async scope=>{
  const {row,lines,ledger}=scope,t=currentTransfer(scope,transferId),last=t.events.at(-1);
  ensure(last&&['PAID','FAILED'].includes(last.kind),409,'C04_UNRESOLVED','结果未知、未到账或已退回的申请须继续回查，不能确认成功或重新申请');
  ensure(last.id===input.observationId,409,'C04_OBSERVATION_CHANGED','银行回查记录已变化，请刷新后核对最新版本');
  const people=[t.recordedBy,...t.request.evidence.map((e:any)=>e.adminId)];
  for(const event of t.events)if(event.payload.evidence){
   people.push(event.recordedBy,...event.payload.evidence.map((e:any)=>e.adminId));
  }
  await assertIndependentStaffReview(tx,actor.id,people);
  const details={observationId:last.id,reason:input.reason};
  if(input.decision==='REJECT'){
   const event=await append(tx,actor,t,'RETURNED',details);
   return advance(tx,actor,row,'PAYMENT_RECORDED',t.id,event.kind,event.id);
  }
  const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:id}});
  ensure(proof?.proofHash===t.request.proofHash&&t.request.statementHash===statementHash(row,lines),
   409,'C04_DIGEST','对账与申请关联的版本或确认原件不一致');
  await verifyOriginal(tx,row.ownerId,t.request);
  const files=await verifyOriginal(tx,row.ownerId,last.payload);
  await receiptChecks(tx,t,last.payload,files);
  if(last.kind==='FAILED'){
   const event=await append(tx,actor,t,'CONFIRMED_FAILED',details);
   return advance(tx,actor,row,'APPROVED',t.id,event.kind,event.id);
  }
  await new SettlementService().validate(tx,row);
  const data=last.payload;
  const event=await append(tx,actor,t,'CONFIRMED_PAID',details,transferKey(data.receipt),files.map(f=>f.sha256));
  await tx.partnerSettlementPayment.create({data:{settlementId:id,statementTransferId:t.id,
   ownerId:row.ownerId,version:ledger.paymentVersion+1,amount:t.amount,paidOn:new Date(data.paidAt.slice(0,10)),
   reference:data.receipt,accountVersionId:row.accountVersionId,accountHash:row.accountHash,
   evidenceFileIds:data.evidenceFileIds,recordedBy:last.recordedBy,reconciledBy:actor.id,
   status:'RECONCILED',reconciliationReason:input.reason,reconciledAt:new Date()}});
  return advance(tx,actor,row,ledger.balance.unpaidFen===t.amount?(ledger.balance.offsetFen?'SETTLED':'PAID'):'APPROVED',t.id,event.kind,event.id);
 });
}
