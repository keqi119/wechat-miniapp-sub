import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {initialId} from './initial-input';
import {cancellationInput,type Assessment} from './designation-cancellation-policy';
import {quoteDesignatedVehicle,settleDesignatedEarlyReturn,type DesignatedQuote} from './designated-price';

export const designationUsageRefundKind='R4_DESIGNATION_AFTER_DELIVERY';
const fen=z.number().int().nonnegative().max(2147483647);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const performanceInput=cancellationInput.pick({revision:true,idempotencyKey:true,reason:true,shareEvidence:true}).extend({
 cause:z.enum(['CUSTOMER_EARLY','ORDINARY','SUPPLIER_ADJUSTMENT','LEGAL_ADJUSTMENT']),handoverHash:digest,
 performedTransportFen:fen,transportEvidenceId:initialId.optional(),
 adjustedRentFen:fen.optional(),adjustedServiceFen:fen.optional(),adjustmentEvidenceId:initialId.optional(),
}).strict().refine(x=>{
 const relief=x.cause==='SUPPLIER_ADJUSTMENT'||x.cause==='LEGAL_ADJUSTMENT';
 return (x.performedTransportFen>0)===!!x.transportEvidenceId&&relief===!!x.adjustmentEvidenceId&&
  relief===(x.adjustedRentFen!==undefined)&&relief===(x.adjustedServiceFen!==undefined)&&
  (!x.adjustmentEvidenceId||x.adjustmentEvidenceId!==x.transportEvidenceId);
},'请核对实际运输及减免依据，分项提供凭证');
export type PerformanceInput=z.infer<typeof performanceInput>;
const pair=z.object({
 checkoutId:initialId,assignmentId:initialId,deliveredAt:z.string().datetime(),returnedAt:z.string().datetime(),
 deliveryId:initialId,returnId:initialId,deliveryHash:digest,returnHash:digest,
}).strict();
export type PerformanceFacts=z.infer<typeof pair>;
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_DESIGNATION_PERFORMANCE','请刷新并核对指定车交还时间、费用及凭据。各项实收不能超过原确认金额');
}
export function performanceSummary(f:PerformanceFacts,q:DesignatedQuote,expectedQuoteHash:string){
 valid(pair.safeParse(f).success&&f.deliveryId!==f.returnId&&f.deliveryHash!==f.returnHash&&
  q.quoteHash===expectedQuoteHash&&canonicalHash(quoteDesignatedVehicle(q.terms))===canonicalHash(q));
 const actualStartAt=Date.parse(f.deliveredAt),actualReturnAt=Date.parse(f.returnedAt);
 valid(actualStartAt>=q.startAt&&actualStartAt<q.endAt&&actualReturnAt>actualStartAt);
 const early=actualReturnAt<q.endAt;
 const {chargeDays,designatedFeeFen}=early?settleDesignatedEarlyReturn({quote:q,expectedQuoteHash,actualStartAt,actualReturnAt,
  performedTransportFen:0}):q;
 return {deliveredAt:f.deliveredAt,returnedAt:f.returnedAt,deliveryId:f.deliveryId,returnId:f.returnId,
  handoverHash:canonicalHash(f),early,days:chargeDays,reservedDays:q.chargeDays,rentFen:designatedFeeFen,
  serviceFen:q.serviceFeeFen,transportCapFen:q.transportFen};
}

// B04 §9 and B07 §6. This closes only the prepaid lines. Late liability is a separate determination.
export function assessUsage(input:PerformanceInput,f:PerformanceFacts,q:DesignatedQuote,expectedQuoteHash:string,
 paid:{key:string;amountFen:number}[],paidFen:number){
 const preview=performanceSummary(f,q,expectedQuoteHash);
 const relief=input.cause==='SUPPLIER_ADJUSTMENT'||input.cause==='LEGAL_ADJUSTMENT';
 valid(performanceInput.safeParse(input).success&&input.handoverHash===preview.handoverHash&&
  (relief||input.cause===(preview.early?'CUSTOMER_EARLY':'ORDINARY'))&&paidFen===q.totalFen);
 const original=new Map([['rent',q.designatedFeeFen],['service',q.serviceFeeFen],['transport',q.transportFen]]);
 const final=new Map([['rent',input.adjustedRentFen??preview.rentFen],['service',input.adjustedServiceFen??preview.serviceFen],
  ['transport',input.performedTransportFen]]);
 valid(new Set(paid.map(l=>l.key)).size===paid.length&&paid.reduce((n,l)=>n+l.amountFen,0)===paidFen&&
  input.performedTransportFen<=q.transportFen);
 const lines=paid.map(l=>{
  const costFen=final.get(l.key);
  valid(costFen!==undefined&&l.amountFen===original.get(l.key)&&l.amountFen>0&&costFen<=l.amountFen);
  return {key:l.key,paidFen:l.amountFen,costFen,disputedFen:0,refundFen:l.amountFen-costFen};
 });
 const costFen=lines.reduce((n,l)=>n+l.costFen,0);
 const usage={...preview,days:relief?null:preview.days,rentFen:final.get('rent')!,serviceFen:final.get('service')!,
  transportFen:input.performedTransportFen,transportEvidenceId:input.transportEvidenceId??null,
  adjustmentEvidenceId:input.adjustmentEvidenceId??null};
 return {paidFen,costFen,disputedFen:0,refundFen:paidFen-costFen,lines,costs:[],usage} satisfies Assessment&{usage:typeof usage};
}
