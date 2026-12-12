import {shanghaiDay} from '../usage/rules';
import {storedDate} from '../asset-costs/types';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {extensionsFunded,guardExtensionBill} from './finance-extension';
export {ensureSignedExtensionCharge,readSignedExtensionFunding} from './finance-extension';
import {readBillBalance} from '../billing/bill-balance';
import {requireScenarioAgreement} from './contracts';
import {quoteScenario} from './pricing';
import {DAY_MS,sceneDailyRentPricingRule} from './pricing-types';
import {requireScenarioLegSource} from './source';

/** Funding is tied to the accepted outbound revision for both physical legs. */
export async function readScenarioLegFunding(tx:any,changeId:string){
 const {booking,order,outbound,change}=await requireScenarioLegSource(tx,changeId),s=outbound.snapshot;
 const extensionReady=change.leg!=='RETURN'||await extensionsFunded(tx,booking.id);
 const source={bookingId:booking.id,quoteId:outbound.id,commercialHash:outbound.commercialHash};
 if(booking.reason==='PROVIDER_REPLACEMENT'){
  const [work,assignment]=await Promise.all([
   tx.assetWorkOrder.findUnique({where:{id:booking.workOrderId??''}}),
   tx.vehicleAssignment.findUnique({where:{id:s.originalAssignmentId}}),
  ]);
  ensure(work&&s.workOrder?.id===work.id&&s.workOrder.kind===work.kind&&['REPAIR','MAINTENANCE'].includes(work.kind)&&work.vehicleId===s.workOrder.vehicleId&&work.vehicleId===assignment?.vehicleId&&assignment.orderId===order.id&&assignment.customerId===order.customerId&&+work.occurredAt===Date.parse(s.workOrder.occurredAt),409,'SCENE_WORK_ORDER_REQUIRED','供应方代用须保留原核定工单及车辆来源');
  const expected=quoteScenario({...(s.serviceScope?{serviceScope:s.serviceScope}:{}),reason:'PROVIDER_REPLACEMENT',workOrderId:work.id,startAt:Date.parse(s.startAt),endAt:Date.parse(s.endAt),serviceEndAt:s.price.serviceEndAt,termsSourceId:s.termsSourceId,mainMonthlyFen:s.mainMonthlyFen,sceneMonthlyFen:s.sceneMonthlyFen,region:s.region,distanceMeters:s.distanceMeters,distanceEvidenceId:s.evidence.id});
  ensure(canonicalHash(s.price)===canonicalHash(expected)&&expected.totalFen===0,409,'SCENE_CHARGE_SOURCE_CHANGED','核定代用费用与原报价不符');
  return {ready:extensionReady,blockers:extensionReady?[]:[{code:'SCENE_EXTENSION_FEES_UNPAID',message:'已签延期费用待核验'}],source};
 }
 const amount=customerChargeAmount(outbound.snapshot);
 const bill=await tx.bill.findUnique({where:{scenarioQuoteId:outbound.id},include:{payments:{include:{refunds:true}}}});
 const matches=(s.serviceScope!=='SEGMENT'||bill?.luxurySegmentId===s.termsSourceId)&&bill?.orderId===order.id&&bill.customerId===order.customerId&&bill.scenarioId===booking.id&&bill.amount===amount&&bill.type==='LUXURY_SCENE';
 const balance=matches?await readBillBalance(tx,bill.id):null;
 const ready=extensionReady&&!!balance&&bill.status==='PAID'&&balance.payableAmount===0&&balance.cashRefundDueAmount===0&&
  bill.payments.every((p:any)=>!['CREATING','PENDING'].includes(p.status)&&p.refunds.every((r:any)=>!['PENDING_APPROVAL','PROCESSING'].includes(r.status)));
 return {ready,blockers:ready?[]:[{code:'SCENE_FEES_UNPAID',message:'已确认的场景费用须完成收款核验'}],source};
}

export function customerChargeAmount(s:any){
 const startAt=Date.parse(s.startAt),endAt=Date.parse(s.endAt);
 const pricingRule=s.rule?.pricingRule;
 ensure(pricingRule===undefined||pricingRule===sceneDailyRentPricingRule&&typeof s.sceneProductVersionId==='string'&&s.sceneProductVersionId.trim(),409,'SCENE_CHARGE_SOURCE_CHANGED');
 const expected=quoteScenario({...(s.serviceScope?{serviceScope:s.serviceScope}:{}),reason:'CUSTOMER_SCENE',pricingRule,days:(endAt-startAt)/DAY_MS,startAt,endAt,serviceEndAt:s.price.serviceEndAt,termsSourceId:s.termsSourceId,mainMonthlyFen:s.mainMonthlyFen,sceneMonthlyFen:s.sceneMonthlyFen,region:s.region,distanceMeters:s.distanceMeters,distanceEvidenceId:s.evidence.id});
 ensure(canonicalHash(expected)===canonicalHash(s.price),409,'SCENE_CHARGE_SOURCE_CHANGED');
 return expected.totalFen;
}
export async function requireUntouchedScenarioDrafts(tx:any,bookingId:string){
 const rows=await tx.bill.findMany({where:{scenarioId:bookingId,status:{not:'VOID'}},include:{_count:{select:{payments:true,credits:true,adjustments:true}}}});
 ensure(rows.every((b:any)=>b.status==='DRAFT'&&b.paidAmount===0&&!b.reviewedAt&&!Object.values(b._count).some(Boolean)),409,'SCENE_FEE_ALREADY_COMMITTED');
}
export async function ensureScenarioChargeBills(tx:any,bookingId:string){
 const out=await tx.orderChange.findFirstOrThrow({where:{scenarioId:bookingId,leg:'OUTBOUND',kind:'LUXURY_SCENE'}});
 const src=await requireScenarioLegSource(tx,out.id);
 if(src.booking.reason==='PROVIDER_REPLACEMENT'){
  await readScenarioLegFunding(tx,out.id);return [];
 }
 const amount=customerChargeAmount(src.s);
 const active=await tx.bill.findMany({where:{scenarioId:bookingId,status:{not:'VOID'}},include:{_count:{select:{payments:true,credits:true,adjustments:true}}}});
 for(const b of active){
  ensure(b.orderId===out.orderId&&b.customerId===out.customerId&&b.type==='LUXURY_SCENE',409,'SCENE_CHARGE_SOURCE_CHANGED');
  if(b.scenarioQuoteId===src.q.id){ensure(b.amount===amount&&(src.s.serviceScope!=='SEGMENT'||b.luxurySegmentId===src.s.termsSourceId),409,'SCENE_CHARGE_SOURCE_CHANGED');continue;}
  ensure(b.status==='DRAFT'&&!b.paidAmount&&!b.reviewedAt&&!Object.values(b._count).some(Boolean),409,'SCENE_FEE_ALREADY_COMMITTED');
  await tx.bill.update({where:{id:b.id},data:{status:'VOID'}});
 }
 const current=active.find((b:any)=>b.scenarioQuoteId===src.q.id);
 if(current)return [current.id];
 const type='LUXURY_SCENE',max=await tx.bill.aggregate({where:{orderId:out.orderId,type},_max:{sequence:true}});
 const bill=await tx.bill.create({data:{...(src.s.serviceScope==='SEGMENT'?{luxurySegmentId:src.s.termsSourceId}:{}),scenarioId:bookingId,scenarioQuoteId:src.q.id,orderId:out.orderId,customerId:out.customerId,type,sequence:(max._max.sequence??0)+1,amount,status:'DRAFT',dueDate:storedDate(shanghaiDay(new Date(src.s.startAt))),description:src.s.price.pricingRule===sceneDailyRentPricingRule?'场景用车服务费、场景换用补差及取送费用':'场景用车服务费、升级差额及取送费用',createdBy:src.q.createdBy??null}});
 return [bill.id];
}
export async function guardScenarioCharge(tx:any,bill:any){
 if(await guardExtensionBill(tx,bill))return true;
 if(bill.type==='LUXURY_SETTLEMENT'){
  const l=await tx.luxurySettlementLine.findUnique({where:{chargeBillId:bill.id},include:{settlement:true}});
  ensure(l&&l.settlement.status==='EXECUTED'&&l.orderId===bill.orderId&&l.customerId===bill.customerId&&bill.amount===(l.direction===-1?l.sourceJson?.recoveryAmount:l.amount),409,'SETTLEMENT_CHARGE_SOURCE');return true;
 }
 if(bill.type!=='LUXURY_SCENE')return false;
 const q=await tx.delayQuote.findUnique({where:{id:bill.scenarioQuoteId??''}});
 ensure(q&&bill.scenarioId,409,'SCENE_CHARGE_SOURCE_CHANGED');
 const src=await requireScenarioLegSource(tx,q.changeId);
 ensure(src.change.leg==='OUTBOUND'&&src.booking.reason==='CUSTOMER_SCENE'&&src.booking.id===bill.scenarioId&&src.q.id===q.id&&src.order.id===bill.orderId&&src.order.customerId===bill.customerId&&(src.s.serviceScope!=='SEGMENT'||bill.luxurySegmentId===src.s.termsSourceId)&&bill.amount===customerChargeAmount(src.s),409,'SCENE_CHARGE_SOURCE_CHANGED');
 await requireScenarioAgreement(tx,src);
 return true;
}
