import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {changedRevision} from './revenue-types';
import {recoveryEntries} from './statement-recovery-ledger';
import {intact,returnCapacity,type RecoveryInput} from './statement-recovery-policy';
import {transferLedger} from './statement-transfer-ledger';
import {checkedEvidence,isMonthly,statementHash,validateConfirmation} from './monthly-statement-evidence';
import {SettlementService} from './settlements';

async function confirmed(tx:any,row:any,lines:any[]){
 await validateConfirmation(tx,row,lines);
 return tx.partnerStatementConfirmation.findUniqueOrThrow({where:{settlementId:row.id}});
}
const sameParties=(first:any,other:any)=>!!first&&!!other&&!!first.platformId&&first.platformId===other.platformId&&
 first.platformName===other.platformName&&first.ownerName===other.ownerName;
export async function negativeScope(tx:any,row:any,validate=true){
 const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:row.id}});
 const [line]=lines;
 ensure(row.status==='OFFSET_REQUIRED'&&row.reviewedAt&&row.reviewedBy&&row.payableAmount<0&&
  lines.length===1&&line.ownerId===row.ownerId&&isMonthly(lines)&&line.category==='ADJUSTMENT'&&
  line.sourceSnapshot?.adjustment?.deltaFen===row.payableAmount,409,'C04_RECOVERY_SOURCE','仅可处理已复核且仍有待处理余额的调减单');
 const proof=await confirmed(tx,row,lines);
 if(validate)await new SettlementService().validate(tx,row);
 return {row,line,proof,hash:statementHash(row,lines)};
}
export type Scope=Awaited<ReturnType<typeof negativeScope>>;
type TargetInput=Extract<RecoveryInput,{kind:'OFFSET'}>;
type PaymentInput=Extract<RecoveryInput,{kind:'RETURN'}>;
type Selection={input:TargetInput;exclude?:string};

// Only actual reconciled payments made against this adjustment's ancestors
// can back a return. Never substitute an unrelated payment from the same owner.
export async function returnSources(tx:any,scope:Scope,selection?:PaymentInput,exclude?:string){
 const {row,line}=scope,ownerId=row.ownerId;
 let previous=line.originalSettlementLineId;
 const found=new Set<string>();
 const candidates:{paymentId:string;paymentLineId:string;availableFen:number;paidFen:number;settlementId:string;
  reference:string;paidAt:string;plateNumber:string;proofHash:string;paymentHash:string}[]=[];
 while(previous){
  intact(!found.has(previous));found.add(previous);
  const prior=await tx.partnerSettlementLine.findUnique({where:{id:previous}});
  intact(prior&&prior.ownerId===ownerId&&(line.sourceType==='C03_ADJUSTMENT'?
    (prior.sourceType==='C03_ADDITIONAL'||prior.sourceType==='C03_ADJUSTMENT')&&prior.orderId===line.orderId&&
     prior.sourceSnapshot.preview.kind==='DESIGNATION'&&prior.sourceSnapshot.preview.additional.billId===line.sourceSnapshot.preview.additional.billId&&
     prior.sourceSnapshot.preview.handover.assignmentId===line.sourceSnapshot.preview.handover.assignmentId&&
     canonicalHash(prior.sourceSnapshot.preview.agreement)===canonicalHash(line.sourceSnapshot.preview.agreement):
    prior.sourceType==='C02_FIXED')&&prior.rentClaimKey===prior.sourceId&&
   sameParties(line.sourceSnapshot.parties,prior.sourceSnapshot.parties));
  if(prior.payableAmount>0&&(!selection||selection.paymentLineId===previous)){
   const settlementId=prior.settlementId;
   const header=await tx.partnerSettlement.findUniqueOrThrow({where:{id:settlementId}});
   intact(header.ownerId===ownerId&&header.reviewedAt&&['APPROVED','PAYMENT_RECORDED','PAID','SETTLED'].includes(header.status));
   const all=await tx.partnerSettlementLine.findMany({where:{settlementId}});
   const proof=await confirmed(tx,header,all);
   const {transfers}=await transferLedger(tx,header,all);
   const payments=await tx.partnerSettlementPayment.findMany({where:{settlementId,status:'RECONCILED',ownerId}});
   const reports=await recoveryEntries(tx,ownerId,{paymentLineId:prior.id,...(exclude?{id:{not:exclude}}:{})});
   for(const p of payments){
    if(selection&&selection.paymentId!==p.id)continue;
    const t=transfers.find(item=>item.id===p.statementTransferId);
    const part=t?.request.allocations.find((alloc:any)=>alloc.lineId===prior.id);
    if(!part||!t)continue;
    const event=t.events.at(-2)!;
    const availableFen=returnCapacity(part.amountFen,reports.filter(r=>r.paymentId===p.id));
    if(!availableFen)continue;
    if(selection){
     const files=await checkedEvidence(tx,ownerId,p.evidenceFileIds,'PAYMENT');
     intact(canonicalHash(files)===canonicalHash(event.payload.evidence));
    }
    candidates.push({paymentId:p.id,paymentLineId:prior.id,settlementId,reference:p.reference,paidAt:event.payload.paidAt,
     plateNumber:prior.sourceSnapshot.preview.agreement.plateNumber,availableFen,paidFen:part.amountFen,
     proofHash:proof.proofHash,paymentHash:t.events.at(-1)!.eventHash});
   }
  }
  previous=prior.originalSettlementLineId;
 }
 intact(found.has(line.sourceSnapshot.adjustment.rootLineId));
 return candidates;
}

export async function offsetTargets(tx:any,scope:Scope,selection?:Selection){
 const {row,line}=scope,ownerId=row.ownerId;
 const approved=await tx.partnerSettlement.findMany({where:{ownerId,status:'APPROVED',payableAmount:{gt:0},
  ...(selection?{id:selection.input.targetId}:{})},orderBy:{periodStart:'asc'}});
 const candidates:{targetId:string;targetLineId:string;targetRevision:number;targetHash:string;targetDueOn:string|null;
  targetDueBasis:string|null;targetMonth:string;plateNumber:string;documentNumber:string;availableFen:number;
  proofHash:string;confirmedAt:string;reviewedAt:Date}[]=[];
 if(!approved.length)return candidates;
 const ids=approved.map((r:any)=>r.id);
 const lines=await tx.partnerSettlementLine.findMany({where:{settlementId:{in:ids},ownerId,sourceType:{in:['C02_FIXED','C03_BASE','C03_ADDITIONAL','C03_SCENE']}}});
 const open=await tx.partnerSettlementFeedback.findMany({where:{settlementId:{in:ids},status:'OPEN'},select:{settlementId:true}});
 const disputed=new Set(open.map((f:any)=>f.settlementId));
 for(const target of approved){
  const items=lines.filter((l:any)=>l.settlementId===target.id);
  if(!items.length||disputed.has(target.id)||!target.reviewedAt||!items.every((l:any)=>sameParties(line.sourceSnapshot.parties,l.sourceSnapshot.parties)))continue;
  if(selection){
   if(!selection.exclude)changedRevision(target,selection.input.targetRevision);
   else intact(target.revision>selection.input.targetRevision);
   ensure(selection.input.targetHash===statementHash(target,items),409,'C04_DIGEST','抵销目标对账单已变化，请重新选择');
   await new SettlementService().validate(tx,target);
  }
  const proof=await tx.partnerStatementConfirmation.findUnique({where:{settlementId:target.id}});
  if(!proof||proof.ownerId!==ownerId||proof.statementHash!==statementHash(target,items))continue;
  const {balance,prior}=await transferLedger(tx,target,items,selection?.exclude);
  if(prior||balance.inFlightFen||balance.pendingOffsetFen)continue;
  for(const l of items){
   const part=balance.lines.find(b=>b.lineId===l.id);
   if(!part?.unpaidFen||(selection&&selection.input.targetLineId!==l.id))continue;
   candidates.push({targetId:target.id,targetLineId:l.id,targetHash:proof.statementHash,targetRevision:target.revision,
    targetDueOn:part.dueOn,targetDueBasis:part.dueBasis,targetMonth:l.sourceSnapshot.preview.postedMonth??l.sourceSnapshot.preview.calculation.month,
    plateNumber:l.sourceSnapshot.preview.agreement.plateNumber,documentNumber:proof.documentNumber,availableFen:part.unpaidFen,
    proofHash:proof.proofHash,confirmedAt:proof.basis.confirmedAt,reviewedAt:target.reviewedAt});
  }
 }
 return candidates;
}

export async function leg(tx:any,scope:Scope,input:RecoveryInput,exclude?:string){
 if(input.kind==='RETURN'){
  const [choice]=await returnSources(tx,scope,input,exclude);
  ensure(choice&&input.amountFen<=choice.availableFen,409,'C04_RECOVERY_PAYMENT','请核对原实付、逐车归属和本次可返还金额');
  return {earliest:Date.parse(choice.paidAt),linked:{sourceSettlementId:choice.settlementId,sourceReference:choice.reference,
   sourcePaidAt:choice.paidAt,paymentHash:choice.paymentHash,otherProofHash:choice.proofHash}};
 }
 const [target]=await offsetTargets(tx,scope,{input,exclude});
 ensure(target&&(!target.targetDueOn||target.targetDueOn===input.targetDueOn)&&input.amountFen<=target.availableFen,
  409,'C04_RECOVERY_TARGET','需选择同一双方已确认、无异议且仍有余额的应付明细，请核对金额和到期日');
 return {earliest:Math.max(+target.reviewedAt,Date.parse(target.confirmedAt)),
  linked:{sourceDocumentNumber:scope.proof.documentNumber,targetDocumentNumber:target.documentNumber,targetPlate:target.plateNumber,otherProofHash:target.proofHash}};
}
