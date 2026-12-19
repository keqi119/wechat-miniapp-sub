import {checkRecoveredBill,type BillCollision} from './billing-conflict';
import type {Prisma,LuxuryBlindBoxDesignationLate} from '@prisma/client';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {lockOrder,requireContractReady} from '../offline-documents/readiness';
import {shanghaiDay} from '../usage/rules';
import {assessLate,lateBillType,lateConfirm,lateCollection,lateInput,type LateRow} from './designation-late-policy';
import {performanceFor} from './designation-performance-source';
import {intact,safeFile,settlementSource,type Scope,type Settlement} from './designation-settlement-source';
import {lateAuthorization} from './designation-sheets';
import {assertNoOtherOverdue} from './rotation-settlement';
import {requireSignedDraw} from './r4-contract';

type Tx=Prisma.TransactionClient;
type Usage=NonNullable<Awaited<ReturnType<typeof performanceFor>>>;
const stale='交还记录、授权期限或归责凭证已变化，请重新核对';
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_DESIGNATION_LATE_CHANGED',stale);
}
async function assess(tx:Tx,v:Settlement,usage:Usage,reviewer:string,intervals:LateRow[],at:Date){
 const {p,d,f,checkout}=v,{facts,quote}=usage;
 const signed=await requireSignedDraw(tx,d.orderId);
 const vin=f.manifest.vin,orderId=d.orderId,customerId=d.customerId;
 valid(signed.contractId===f.contractId&&signed.customerId===customerId&&signed.appId===f.appId&&
  signed.packageHash===f.packageHash&&f.stock.lessorName===f.manifest.lessorName&&
  quote.endAt===+d.endsAt&&+d.endsAt===Date.parse(f.manifest.endsAt)&&quote.endAt<=Date.parse(f.segmentEndAt)&&
  Date.parse(facts.returnedAt)<=+at&&!p.reconciliationRequired&&!v.cash.hasConflict);
 // A voluntary exchange is a separate B08 assignment, never an extension of a B02 custody cycle.
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{OR:[{assignmentId:facts.assignmentId},
  {deliveryHandoverId:facts.deliveryId},{returnHandoverId:facts.returnId}]},select:{id:true}});
 valid(!custody);
 const detail=assessLate(quote.endAt,Date.parse(facts.returnedAt),intervals);
 const ids=[...new Set(intervals.map(r=>r.evidenceFileId))];
 const files=await tx.storedFile.findMany({where:{...safeFile,adminId:reviewer,id:{in:ids}},
  select:{id:true,sha256:true,size:true},orderBy:{id:'asc'}});
 ensure(files.length===ids.length&&files.every(r=>/^[a-f0-9]{64}$/.test(r.sha256)),409,
  'BLIND_BOX_DESIGNATION_LATE_EVIDENCE','请上传本人核对过的本次归责或排除凭证');
 const authority=lateAuthorization(f);
 valid(!authority||authority.creditor===f.manifest.lessorName);
 const collection=lateCollection(f.terms.lateAuthority,detail.amountFen,at.toISOString());
 return {kind:lateBillType,orderId,customerId,checkoutId:checkout.id,returnId:facts.returnId,designationId:d.id,
  paymentId:p.id,contractId:f.contractId,reviewer,binding:v.binding,facts,vin,authority,intervals,files,collection,...detail};
}
type Source=Awaited<ReturnType<typeof assess>>;
function result(s:Source,status:'PREVIEW'|'FINAL',billId:string|null,now:Date){
 const {dueAt,returnedAt,spans,graceMs,excludedMs,billableMs,dailyFen,attributableMs,amountFen,authority,collection}=s;
 const expired=!!(billId&&authority&&Date.parse(authority.endsAt)<=+now);
 return {dueAt,returnedAt,spans,graceMs,excludedMs,billableMs,dailyFen,attributableMs,amountFen,authority,collection,
  status,billId,expired,...(status==='PREVIEW'?{sourceHash:canonicalHash(s)}:{})};
}
function stored(row:LuxuryBlindBoxDesignationLate){
 const s=row.source as unknown as Source;
 valid(s?.kind===lateBillType&&s.checkoutId===row.checkoutId&&s.returnId===row.returnId&&s.reviewer===row.reviewedBy&&
  s.orderId===row.orderId&&s.customerId===row.customerId&&s.amountFen===row.amountFen&&
  (s.collection==='AUTHORIZED')===!!row.billId&&canonicalHash(s)===row.sourceHash);
 return s;
}
async function verify(tx:Tx,v:Settlement,usage:Usage,row:LuxuryBlindBoxDesignationLate,now:Date){
 const s=stored(row);
 valid(row.createdAt<=now&&row.sourceHash===canonicalHash(await assess(tx,v,usage,row.reviewedBy,s.intervals,row.createdAt)));
 return result(s,'FINAL',row.billId,now);
}
export async function readDesignationLate(tx:Tx,v:Settlement,usage:Usage,now:Date){
 if(Date.parse(usage.facts.returnedAt)<=usage.quote.endAt)return null;
 const row=await tx.luxuryBlindBoxDesignationLate.findUnique({where:{checkoutId:v.checkout.id}});
 if(row)return verify(tx,v,usage,row,now);
 return {status:'PENDING' as const,dueAt:v.d.endsAt.toISOString(),returnedAt:usage.facts.returnedAt,
  authority:lateAuthorization(v.f),dailyFen:100000};
}
export async function reviewDesignationLate(tx:Tx,scope:Scope,actor:string,raw:unknown,confirm:boolean,now:Date,race?:BillCollision){
 const command=confirm?lateConfirm.parse(raw):lateInput.parse(raw);
 const {orderId}=scope;
 await lockOrder(tx,orderId);
 const v=await settlementSource(tx,scope),usage=await performanceFor(tx,v,now);
 valid(usage);
 const prior=await tx.luxuryBlindBoxDesignationLate.findUnique({where:{checkoutId:v.checkout.id}});
 if(prior){
  valid(confirm&&'sourceHash' in command&&command.sourceHash===prior.sourceHash&&prior.reviewedBy===actor&&
   canonicalHash(stored(prior).intervals)===canonicalHash(command.intervals));
  const response=await verify(tx,v,usage,prior,now);
  if(race&&prior.billId)await checkRecoveredBill(tx,race,{id:prior.billId,orderId,customerId:prior.customerId,
   amount:prior.amountFen,type:lateBillType,idempotencyKey:'b08:designated-late:'+prior.returnId});
  return response;
 }
 if(race)throw race;
 const source=await assess(tx,v,usage,actor,command.intervals,now);
 if(!confirm)return result(source,'PREVIEW',null,now);
 const sourceHash=canonicalHash(source);
 valid('sourceHash' in command&&command.sourceHash===sourceHash&&command.intervals.length);
 const {amountFen,customerId,returnId,checkoutId,collection}=source;
 let billId=null;
 if(amountFen>0)await assertNoOtherOverdue(tx,orderId);
 if(collection==='AUTHORIZED'){
  await requireContractReady(tx,orderId,'PAYMENT');
  const count=await tx.bill.aggregate({where:{orderId,type:lateBillType},_max:{sequence:true}});
  const bill=await tx.bill.create({data:{orderId,customerId,type:lateBillType,sequence:(count._max.sequence??0)+1,
   amount:amountFen,description:'指定车迟还附加费 · '+source.vin+' · 已扣除非归责时段和一次宽限',
   reviewedBy:actor,reviewedAt:now,createdBy:actor,dueDate:new Date(shanghaiDay(now)),
   idempotencyKey:'b08:designated-late:'+returnId,status:'PENDING'}});
  billId=bill.id;
 }
 const row=await tx.luxuryBlindBoxDesignationLate.create({data:{checkoutId,returnId,customerId,orderId,billId,amountFen,
  source:source as Prisma.InputJsonObject,sourceHash,reviewedBy:actor,createdAt:now}});
 await audit(tx,actor,'BLIND_BOX_DESIGNATION_LATE_REVIEWED','orders',orderId,{checkoutId,returnId,amountFen,billId,collection,sourceHash});
 await notify(tx,customerId,'指定车交还核对完成',billId?'本次迟还明细已更新，请核对费用和收款方。':
  '请在指定换车结算查看本次收车时间和核对结果，当前没有新增线上账单。','bills',billId??v.p.billId);
 return result(source,'FINAL',row.billId,now);
}

export async function guardDesignationLateBill(tx:Tx,bill:any,order:any,at:Date){
 const row=await tx.luxuryBlindBoxDesignationLate.findUnique({where:{billId:bill.id}});
 valid(row&&order.businessKind==='LUXURY_BLIND_BOX'&&order.id===row.orderId&&order.customerId===row.customerId&&
  bill.type===lateBillType&&bill.orderId===row.orderId&&bill.customerId===row.customerId&&row.amountFen===bill.amount&&
  row.amountFen>0&&bill.idempotencyKey==='b08:designated-late:'+row.returnId);
 const s=stored(row);
 const v=await settlementSource(tx,s),usage=await performanceFor(tx,v,at);
 valid(usage&&order.originAppId===v.d.appId);
 const view=await verify(tx,v,usage,row,at);
 ensure(view.collection==='AUTHORIZED'&&!view.expired,409,'BLIND_BOX_DESIGNATION_LATE_EXPIRED','本次代收授权已到期，请联系平台核对后再付款');
 await assertNoOtherOverdue(tx,row.orderId);
}
