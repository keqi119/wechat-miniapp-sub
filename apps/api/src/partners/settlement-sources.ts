import {sceneClaimKey,sceneClaimType} from './rent-scene-claim';
import {additionalClaimKey,additionalClaimType} from './rent-additional-claim';
import {ensure} from '../common/errors';
import {assertOriginalRefundCapacity,assertSourceShare,businessDayStart} from './revenue-types';
export type SettlementSource={sourceType:'PAYMENT'|'REFUND';sourceId:string;orderId:string;ruleVersionId:string|null;billType:string;amount:number;used:number;available:number;occurredAt:string;paymentId:string;disputed:boolean;originalLines:Array<{id:string;settlementId:string;sourceShareAmount:number;payableAmount:number}>};
export const reservedSettlementStates=['SUBMITTED','APPROVED','PAYMENT_RECORDED','PAID','OFFSET_REQUIRED'];
async function allocated(tx:any,sourceType:string,sourceId:string,excludeSettlementId?:string){const lines=await tx.partnerSettlementLine.findMany({where:{sourceType,sourceId,...(excludeSettlementId?{settlementId:{not:excludeSettlementId}}:{})}});if(!lines.length)return[];const settlements=await tx.partnerSettlement.findMany({where:{id:{in:lines.map((l:any)=>l.settlementId)},status:{in:reservedSettlementStates}}});return lines.filter((l:any)=>settlements.some((s:any)=>s.id===l.settlementId));}
export async function readSettlementSource(tx:any,ownerId:string,type:'PAYMENT'|'REFUND',id:string,excludeSettlementId?:string):Promise<SettlementSource>{
 const refund=type==='REFUND'?await tx.refund.findUnique({where:{id}}):null;
 ensure(type!=='REFUND'||refund?.status==='SUCCEEDED',409,'SETTLEMENT_SOURCE_INVALID','退款尚未成功');
 const payment=await tx.payment.findUnique({where:{id:refund?.paymentId||id},include:{bill:{include:{order:true}},refunds:true}});
 ensure(payment?.status==='SUCCEEDED'&&payment.bill.order.finalPlanSnapshot?.lessorSnapshot?.ownerId===ownerId&&!payment.reconciliationRequired,409,'SETTLEMENT_SOURCE_INVALID','来源不是本合作商已核对的真实收款');
 const order=payment.bill.order;ensure(!payment.bill.type.toUpperCase().includes('DEPOSIT'),409,'DEPOSIT_NOT_REVENUE','押金不能作为分润来源');
 const extra=['BLIND_BOX_DESIGNATION_PREPAY','BLIND_BOX_RETENTION_RENT'].includes(payment.bill.type);
 const scene=['LUXURY_SCENE','LUXURY_EXTENSION'].includes(payment.bill.type);
 const claimed=payment.bill.id&&await tx.partnerSettlementLine.count({where:scene?
  {orderId:order.id,sourceType:sceneClaimType,rentClaimKey:sceneClaimKey(payment.bill.id)}:extra?
  {orderId:order.id,sourceType:additionalClaimType,rentClaimKey:additionalClaimKey(payment.bill.id)}:
  {orderId:order.id,sourceType:'C03_BASE',rentClaimKey:{not:null},sourceSnapshot:{path:['preview','month','billId'],equals:payment.bill.id}}});
 const pendingRefund=payment.refunds.some((r:any)=>['PENDING_APPROVAL','PROCESSING'].includes(r.status));
 const openFeedback=await tx.archiveFeedback.count({where:{status:'OPEN',version:{archive:{orderId:order.id}}}});
 const shares=await allocated(tx,type,id,excludeSettlementId);let used=shares.reduce((n:number,l:any)=>n+l.sourceShareAmount,0);if(type==='PAYMENT'&&shares.length){const corrections=await tx.partnerSettlementLine.findMany({where:{originalSettlementLineId:{in:shares.map((l:any)=>l.id)}}});const finalStates=await tx.partnerSettlement.findMany({where:{id:{in:corrections.map((l:any)=>l.settlementId)},status:{in:['PAID','OFFSET_REQUIRED']}}});used-=corrections.filter((l:any)=>finalStates.some((s:any)=>s.id===l.settlementId)).reduce((n:number,l:any)=>n+l.sourceShareAmount,0);}
 const refunded=payment.refunds.filter((r:any)=>r.status==='SUCCEEDED').reduce((n:number,r:any)=>n+r.amount,0);
 const sourceAmount=refund?refund.amount:Math.max(0,payment.amount-refunded);
 let originals=refund?await allocated(tx,'PAYMENT',payment.id):[];if(originals.length){const completed=await tx.partnerSettlement.findMany({where:{id:{in:originals.map((l:any)=>l.settlementId)},status:{in:['PAID','OFFSET_REQUIRED']}}});originals=originals.filter((l:any)=>completed.some((s:any)=>s.id===l.settlementId));}
 return{sourceType:type,sourceId:id,paymentId:payment.id,orderId:order.id,ruleVersionId:(order.finalPlanSnapshot as any)?.revenueRuleSnapshot?.versionId||null,billType:payment.bill.type,amount:sourceAmount,used,available:Math.max(0,sourceAmount-used),occurredAt:(refund?.updatedAt||payment.updatedAt).toISOString(),disputed:!!claimed||pendingRefund||openFeedback>0,originalLines:originals.map((l:any)=>({id:l.id,settlementId:l.settlementId,sourceShareAmount:l.sourceShareAmount,payableAmount:l.payableAmount}))};
}
export async function validateSourceAllocation(tx:any,ownerId:string,line:any,settlementId?:string,additional={share:0,payable:0}){const source=await readSettlementSource(tx,ownerId,line.sourceType,line.sourceId,settlementId);ensure(source.orderId===line.orderId&&!source.disputed,409,'SETTLEMENT_SOURCE_DISPUTED','来源归属不匹配或存在待处理退款/争议');assertSourceShare(source,line.sourceShareAmount);if(line.sourceType==='REFUND'){const original=source.originalLines.find(l=>l.id===line.originalSettlementLineId);ensure(original,409,'SETTLEMENT_ORIGINAL_REQUIRED','退款调整必须关联原已完成结算中的收入行');const prior=await tx.partnerSettlementLine.findMany({where:{originalSettlementLineId:original.id,...(settlementId?{settlementId:{not:settlementId}}:{})}}),states=await tx.partnerSettlement.findMany({where:{id:{in:prior.map((l:any)=>l.settlementId)},status:{in:reservedSettlementStates}}}),active=prior.filter((l:any)=>states.some((s:any)=>s.id===l.settlementId));assertOriginalRefundCapacity(original,{share:additional.share+active.reduce((n:number,l:any)=>n+l.sourceShareAmount,0),payable:additional.payable+active.reduce((n:number,l:any)=>n+Math.abs(l.payableAmount),0)},line.sourceShareAmount,line.payableAmount);}return source;}
export async function getSettlementSources(tx:any,ownerId:string,period:{start:string;end:string}):Promise<SettlementSource[]>{
 const start=businessDayStart(period.start),end=businessDayStart(period.end);ensure(end>start,400,'VALIDATION','账期无效');
 const payments=await tx.payment.findMany({where:{status:'SUCCEEDED',bill:{order:{finalPlanSnapshot:{path:['lessorSnapshot','ownerId'],equals:ownerId}}},OR:[{updatedAt:{gte:start,lt:end}},{refunds:{some:{status:'SUCCEEDED',updatedAt:{gte:start,lt:end}}}}]},include:{refunds:true,bill:true},orderBy:{createdAt:'desc'},take:501});ensure(payments.length<=500,409,'SETTLEMENT_SOURCE_RANGE','该账期流水过多，请缩小查询时间范围');const result:SettlementSource[]=[];
 for(const payment of payments){if(payment.bill.type.toUpperCase().includes('DEPOSIT')||payment.reconciliationRequired)continue;if(payment.updatedAt>=start&&payment.updatedAt<end)result.push(await readSettlementSource(tx,ownerId,'PAYMENT',payment.id));for(const refund of payment.refunds)if(refund.status==='SUCCEEDED'&&refund.updatedAt>=start&&refund.updatedAt<end)result.push(await readSettlementSource(tx,ownerId,'REFUND',refund.id));}
 return result;
}
