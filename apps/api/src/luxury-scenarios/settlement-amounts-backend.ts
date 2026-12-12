import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {settlementAmounts} from './settlement-amounts';
import {refundObligationPerformance} from '../billing/refund-obligations';

export async function settlementJournal(tx:any,row:any,disputed:string[]=row.disputedLineKeys){
 const facts=await tx.luxuryExceptionFact.findMany({where:{caseId:row.caseId},orderBy:{revision:'asc'}});
 const original=new Map<string,string>();
 for(const f of facts){const before=f.sourceJson.replaces?.id;original.set(f.id,before?(original.get(before)??before):f.id);}
 const lineage=(l:any)=>original.get(l.evidenceId)??l.evidenceId;
 const keyFor=(l:any)=>JSON.stringify([l.kind,lineage(l),l.startAt]);
 const current:any[]=row.calculationJson.lines;
 const disputedRoots=new Set(current.filter(l=>disputed.includes(l.key)).map(lineage));
 const all:any[]=await tx.luxurySettlementLine.findMany({where:{settlement:{caseId:row.caseId,status:'EXECUTED'},kind:{not:'UNPERFORMED_SERVICE_REDUCTION'}},include:{settlement:true,adjustments:true},orderBy:[{createdAt:'asc'},{id:'asc'}]});
 const balances=new Map<string,number>(all.filter(l=>l.direction!==-1).map(l=>[l.id,l.amount]));
 for(const l of all){
  if(l.direction===-1){
   const original=l.sourceJson?.originalLineId;ensure(balances.has(original),409,'SETTLEMENT_CORRECTION_SOURCE');
   balances.set(original,balances.get(original)!-l.amount);
  }
 }
 const deferredRoots=new Set<string>();
 for(const l of all.filter(l=>l.direction!==-1&&(balances.get(l.id)??0)>0)){
  const f=l.settlement.calculationJson.lines.find((v:any)=>v.key===l.lineKey);
  ensure(f,409,'SETTLEMENT_SOURCE_CHANGED');
  const root=lineage(f);
  if(disputedRoots.has(root)){
   const identical=current.some(v=>v.evidenceId===f.evidenceId&&v.kind===f.kind&&v.startAt===f.startAt&&v.endAt===f.endAt&&v.numerator===f.numerator&&v.denominator===f.denominator);
   if(!identical)deferredRoots.add(root);
  }
 }
 const deferredLineKeys=current.filter(v=>deferredRoots.has(lineage(v))).map(v=>v.key);
 const executable=settlementAmounts(current,[...disputed,...deferredLineKeys]);
 const expect=new Map<string,number>();
 for(const l of executable){const key=keyFor(l);expect.set(key,(expect.get(key)??0)+l.amount);}
 const held=new Set(current.filter(v=>disputed.includes(v.key)).map(keyFor));
 const prior=new Map<string,{amount:number,byBill:Map<string,number>}>();
 const reversals:any[]=[];
 for(const l of all.filter(x=>x.direction!==-1)){
  const f=l.settlement.calculationJson.lines.find((x:any)=>x.key===l.lineKey);
  ensure(f,409,'SETTLEMENT_SOURCE_CHANGED');
  const key=keyFor(f),remaining=balances.get(l.id)!;ensure(remaining>=0,409,'SETTLEMENT_CORRECTION_SOURCE');
  if(deferredRoots.has(lineage(f))||held.has(key))continue;
  const kept=Math.min(remaining,expect.get(key)??0),reverse=remaining-kept;
  expect.set(key,(expect.get(key)??0)-kept);
  const previous=prior.get(key)??{amount:0,byBill:new Map<string,number>()};previous.amount+=kept;
  let retain=kept;
  for(const a of l.adjustments.slice().sort((a:any,b:any)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id))){
   const share=Math.min(retain,a.amount);if(share)previous.byBill.set(a.billId,(previous.byBill.get(a.billId)??0)+share);
   retain-=share;
  }
  prior.set(key,previous);
  if(!reverse)continue;
  const charge=!!l.chargeBillId;
  let cancelAmount=0,releaseAmount=0,serviceCashRecovery=0;
  const adjustmentReversals:{billId:string;amount:number}[]=[];
  if(['TEMPORARY_COMPENSATION','NO_VEHICLE_COMPENSATION'].includes(l.kind)){
   const payouts=await tx.compensationPayout.findMany({where:{lineId:l.id}});
   ensure(!payouts.some((p:any)=>['RECORDED','UNKNOWN'].includes(p.status)),409,'PAYOUT_RESULT_REQUIRED');
   const reserved=payouts.filter((p:any)=>p.status==='RESERVED').reduce((n:number,p:any)=>n+p.amount-(p.cancelledAmount??0),0);
   cancelAmount=Math.min(reverse,reserved);
   const credits=await tx.billCredit.findMany({where:{lineId:l.id},include:{releases:true}});
   const active=credits.reduce((n:number,c:any)=>n+c.amount-c.releases.reduce((s:number,r:any)=>s+r.amount,0),0);
   releaseAmount=Math.min(reverse-cancelAmount,active);
   const paid=payouts.filter((p:any)=>p.status==='CONFIRMED').reduce((s:number,p:any)=>s+p.amount-p.cancelledAmount,0);
   ensure(reverse-cancelAmount-releaseAmount<=paid,409,'PAYOUT_RESULT_REQUIRED');
  }else if(!charge){
   let toRestore=reverse,paid=0;
   const past=all.filter(c=>c.direction===-1&&c.sourceJson.originalLineId===l.id);
   for(const a of l.adjustments.slice().sort((a:any,b:any)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id))){
    const applied=past.flatMap(c=>c.sourceJson.adjustmentReversals??[]).filter(v=>v.billId===a.billId).reduce((n,v)=>n+v.amount,0);
    const part=Math.min(toRestore,a.amount-applied);ensure(part>=0,409,'SETTLEMENT_CORRECTION_SOURCE');
    if(part)adjustmentReversals.push({billId:a.billId,amount:part});toRestore-=part;
   }
   ensure(!toRestore,409,'SETTLEMENT_CORRECTION_SOURCE');
   for(const o of await tx.refundObligation.findMany({where:{sourceId:l.id,sourceKind:'LUXURY_REDUCTION'}})){
    const v=await refundObligationPerformance(tx,o);paid+=v.completedAmount;ensure(!v.remainingAmount&&!v.requiresRefundSourceReview,409,'REFUND_RESULT_REQUIRED');
   }
   const recovered=past.reduce((n,c)=>n+(c.sourceJson.recoveryAmount??0),0);
   serviceCashRecovery=Math.max(0,reverse-Math.max(0,remaining-(paid-recovered)));
  }
  reversals.push({originalLineId:l.id,kind:l.kind,amount:reverse,chargeBillId:l.chargeBillId??null,cancelAmount,releaseAmount,adjustmentReversals,recoveryAmount:charge?0:adjustmentReversals.length?serviceCashRecovery:reverse-cancelAmount-releaseAmount});
 }
 return {prior,reversals,keyFor,executable,deferredLineKeys};
}
export async function readSettlementRecovery(tx:any,row:any,disputed:string[]=row.disputedLineKeys){
 const {reversals}=await settlementJournal(tx,row,disputed);
 const recoveryLines=reversals.filter(l=>l.recoveryAmount>0).map(l=>({originalLineId:l.originalLineId,amount:l.recoveryAmount}));
 const totalAmountFen=recoveryLines.reduce((n,l)=>n+l.amount,0);
 const source={sourceHash:row.sourceHash,recoveryLines,totalAmountFen,customerId:row.customerId};
 return {...source,recoveryHash:canonicalHash(source)};
}
