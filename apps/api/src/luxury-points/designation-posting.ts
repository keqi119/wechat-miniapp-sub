import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {normalRefundAmount,refundReceiptIdentity} from '../billing/refund-proof';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {designationUsageRefundKind} from '../luxury-blindbox/designation-performance';
import {performanceFor} from '../luxury-blindbox/designation-performance-source';
import {checkedObligations} from '../luxury-blindbox/designation-refunds';
import {intact,settlementSource,type Settlement} from '../luxury-blindbox/designation-settlement-source';
import {verifyExchangeHead} from '../luxury-blindbox/designation-transfer-facts';
import {transferSource} from '../luxury-blindbox/designation-transfer-source';
import {requireSignedDraw} from '../luxury-blindbox/r4-contract';
import {lockOrder} from '../offline-documents/readiness';
import {designationCashReturn,designationConsumption} from './designation-projection';
import {pointsCommandKey,type PointsCommand} from './ledger';
import {lockLuxuryPoints,postLuxuryPoints} from './persistence';

type Tx=Prisma.TransactionClient;

// A verified handover or actual refund must survive points validation failures.
async function independent(tx:Tx,resourceType:'bills'|'refunds',resourceId:string,run:()=>Promise<void>){
 await tx.$executeRaw`SAVEPOINT designation_points`;
 try{await run();}
 catch(error){
  const db=error as {code?:string;meta?:{code?:string}};
  if(db.code==='P2034'||db.code==='P2010'&&['40001','40P01'].includes(db.meta?.code??''))throw error;
  await tx.$executeRaw`ROLLBACK TO SAVEPOINT designation_points`;
  const action='LUXURY_POINTS_SOURCE_REVIEW';
  if(!await tx.auditLog.findFirst({where:{action,resourceType,resourceId},select:{id:true}}))
   await audit(tx,'luxury-points',action,resourceType,resourceId,
    {code:resourceType==='bills'?'DESIGNATION_DELIVERY_NOT_VERIFIED':'DESIGNATION_REFUND_ALLOCATION_UNVERIFIED'},'SYSTEM');
 }
 await tx.$executeRaw`RELEASE SAVEPOINT designation_points`;
}

function fromCheckout(v:Settlement){
 const {p,bill,s,d}=v;
 intact(!v.unapplied&&v.checkout.paymentId===p.id&&p.appId===luxuryAppId&&d.customerId===p.customerId&&d.appId===luxuryAppId&&
  bill.customerId===p.customerId&&bill.id===p.billId&&!!p.succeededAt&&v.checkout.paidAt&&+p.succeededAt===+v.checkout.paidAt);
 return {orderId:d.orderId,customerId:p.customerId,paymentId:p.id,billId:bill.id,amountFen:p.amount,lines:s.lines};
}

async function post(tx:Tx,commands:PointsCommand[],at:Date,updatedAt:number){
 const stamp=new Date(Math.max(+at,updatedAt));
 for(const command of commands)await postLuxuryPoints(tx,command,stamp);
}

// The caller owns the order lock. A signature or advance payment alone never calls this hook.
export async function recordDesignationDeliveryPoints(tx:Tx,v:Settlement,handoverId:string,now:Date){
 if(process.env.LUXURY_POINTS_ACCRUAL_ENABLED!=='true')return;
 await independent(tx,'bills',v.p.billId,async()=>{
  const facts=await transferSource(tx,v.d.orderId,v.d.id,now);
  const {p,bill}=facts.v,identity=await tx.wechatIdentity.findUnique({
   where:{customerId_appId:{customerId:p.customerId,appId:luxuryAppId}},select:{openId:true}});
  const signed=await requireSignedDraw(tx,v.d.orderId);
  const head=await verifyExchangeHead(tx,facts.custody,facts);
  const drive=facts.active[1];
  intact(v.binding===facts.v.binding&&signed.customerId===p.customerId&&signed.contractId===v.d.contractId&&
   signed.packageHash===facts.original.packageHash&&signed.ruleVersionId===(v.f.ruleVersionId??'BLIND_BOX_R4')&&p.succeededAt&&signed.effectiveAt<=p.succeededAt&&
   bill.status==='PAID'&&bill.paidAmount===p.amount&&identity?.openId===p.payerOpenId&&!p.reconciliationRequired&&
   !facts.v.cash.reserved&&!facts.v.cash.hasConflict&&facts.v.stage==='BOOKED'&&head.count===1&&!head.returnedAt&&
   drive?.handoverId===handoverId&&drive.handover.status==='COMPLETED'&&drive.handover.completedAt&&
   head.assignmentId&&head.assignmentId===drive.handover.assignmentId&&head.vehicleId===v.f.stock.id);
  const receipt=fromCheckout(facts.v),commands=designationConsumption(receipt);
  const state=await lockLuxuryPoints(tx,receipt.customerId);
  await post(tx,commands,now,state?.updatedAt??0);
 });
}

// Reversal follows real cash, even if new accrual has subsequently been turned off.
export async function recordDesignationRefundPoints(tx:Tx,refundId:string,now:Date){
 await independent(tx,'refunds',refundId,async()=>{
  const refund=await tx.refund.findUnique({where:{id:refundId},include:{obligation:true,payment:{include:{bill:true}}}});
  if(!refund||!refundReceiptIdentity(refund)||normalRefundAmount(refund)!==refund.amount)return;
  const {customerId,paymentId,obligation:o}=refund;
  const orderId=refund.payment.bill.orderId;
  await lockOrder(tx,orderId);
  const state=await lockLuxuryPoints(tx,customerId);
  const entries=state?.settlements.filter(l=>l.sourceType==='PAYMENT'&&l.sourceId===paymentId);
  if(!state||!entries?.length)return;
  const src=o?.source as {designationId?:string;lines:{key:string;deltaFen:number}[]};
  intact(o&&o.paymentId===paymentId&&o.sourceKind===designationUsageRefundKind&&o.orderId===orderId&&
   o.customerId===customerId&&src?.designationId&&refund.method==='WECHAT_ORIGINAL');
  const v=await settlementSource(tx,{orderId,paymentId,designationId:src.designationId});
  const obligations=await checkedObligations(tx,v);
  const evidence=await performanceFor(tx,v,now);
  const paid=obligations.find(r=>r.id===o.id);
  intact(evidence&&paid?.sourceHash===o.sourceHash&&paid.refunds.some(r=>r.id===refundId)&&
   !v.cash.hasConflict&&v.p.customerId===customerId&&v.p.billId===refund.payment.billId&&
   paid.refunds.reduce((n,r)=>n+(refundReceiptIdentity(r)?normalRefundAmount(r):0),0)<=o.amount);
  const receipt=fromCheckout(v),source=designationConsumption(receipt);
  intact(source.length===entries.length);
  for(const c of source){
   intact(c.kind==='SETTLE');
   const entry=entries.find(l=>l.lineId===c.line.id),line=state.lines.find(l=>l.id===c.line.id);
   const posted=await tx.luxuryPointsJournal.findUnique({where:{customerId_commandKey:{customerId,commandKey:pointsCommandKey(c)}}});
   intact(line&&entry&&canonicalHash(c.line)===canonicalHash(line)&&entry.amountFen===c.amountFen&&
    entry.eligible===(line.feeKind!=='TRANSPORT')&&posted?.requestHash===canonicalHash(c));
  }
  const reversals=designationCashReturn(receipt,src.lines,refund.amount,refund.id);
  await post(tx,reversals,now,state.updatedAt);
 });
}
