import {z} from 'zod';
import {ensure} from '../common/errors';
import {segmentCalendar,chargedServiceMonths,dayValue} from './rules';
import {monthlyBillingPolicy} from './monthly-policy';

const amount=z.number().int().min(0).max(2147483647),id=z.string().min(1).max(200);
export const responsibilityCommand=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:z.string().min(8).max(128)}).strict();
export const responsibilityProposal=responsibilityCommand.extend({chargedMonths:z.number().int().min(0).max(12),compensationAmount:amount,basis:z.string().trim().min(10).max(3000),evidenceFileIds:z.array(id).min(1).max(20).refine(a=>new Set(a).size===a.length),terminationId:id.optional(),reductions:z.array(z.object({billId:id,amount,commitmentCreditAmount:amount}).strict()).min(1).max(12)}).strict();

/** Ordinary provider/legal responsibility has no agreed automatic tariff. Staff must supply every figure. */
export function ordinaryResponsibilityAmounts(physical:any,bills:any[],input:any){
 ensure(['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(physical.reason)&&bills.length===physical.months&&new Set(bills.map(b=>b.id)).size===bills.length,409,'RESPONSIBILITY_SOURCE_CHANGED');
 ensure(Number.isInteger(input.chargedMonths)&&input.chargedMonths>=0&&input.chargedMonths<=physical.startedMonths&&Number.isSafeInteger(input.compensationAmount)&&input.compensationAmount>=0&&input.compensationAmount<=2147483647,400,'RESPONSIBILITY_AMOUNT');
 ensure(Array.isArray(input.reductions)&&input.reductions.length===bills.length&&new Set(input.reductions.map((r:any)=>r.billId)).size===bills.length,400,'RESPONSIBILITY_BILL_SOURCE');
 let original=0,reduction=0,commitmentCreditAmount=0;
 if(physical.billingPolicy===monthlyBillingPolicy){
  for(const bill of bills){
   const row=input.reductions.find((r:any)=>r.billId===bill.id);
   ensure(Number.isSafeInteger(bill.maxReductionAmount)&&bill.maxReductionAmount>=0&&bill.maxReductionAmount<=bill.amount&&
    row?.amount<=bill.maxReductionAmount,400,'RESPONSIBILITY_AMOUNT','本段减免不得占用此前已经履行的月租份额');
  }
 }
 for(const [index,bill] of bills.entries()){const row=input.reductions.find((r:any)=>r.billId===bill.id);ensure(Number.isSafeInteger(bill.amount)&&bill.amount>0&&row&&Number.isSafeInteger(row.amount)&&row.amount>=0&&row.amount<=bill.amount,400,'RESPONSIBILITY_AMOUNT');ensure(Number.isSafeInteger(row.commitmentCreditAmount)&&row.commitmentCreditAmount>=0&&row.commitmentCreditAmount<=row.amount&&(index<input.chargedMonths||row.commitmentCreditAmount===0),400,'RESPONSIBILITY_COMMITMENT_CREDIT','仅已核定消耗的服务月可依明确合意计入最低承诺，未开始月份退款不可计入');original+=bill.amount;reduction+=row.amount;commitmentCreditAmount+=row.commitmentCreditAmount;}
 ensure(Number.isSafeInteger(original)&&original<=2147483647&&reduction<=original,400,'RESPONSIBILITY_AMOUNT_OVERFLOW');
 return {chargedMonths:input.chargedMonths,originalRentAmount:original,rentReductionAmount:reduction,retainedRentAmount:original-reduction,compensationAmount:input.compensationAmount,commitmentCreditAmount};
}

export function ordinaryReturnFacts(order:any,segment:any,delivery:any,h:any,assignment:any,receipt:any,restoration:any=null){
 const match=(v:any)=>v?.orderId===order.id&&v.customerId===order.customerId;
 ensure(match(segment)&&segment.status==='RETURNED'&&segment.actualDeliveryAt&&segment.actualReturnAt&&+segment.actualReturnAt>=+segment.actualDeliveryAt,409,'RESPONSIBILITY_RETURN_SOURCE');
 ensure(match(delivery)&&delivery.luxurySegmentId===segment.id&&delivery.status==='COMPLETED'&&(restoration?restoration.changeId===assignment?.changeId&&delivery.changeId===restoration.changeId&&delivery.id===restoration.deliveryHandoverId&&delivery.type==='SWAP_DELIVERY'&&+delivery.actualAt>=+segment.actualDeliveryAt:delivery.id===segment.deliveryHandoverId&&delivery.type==='DELIVERY'&&!delivery.changeId&&+delivery.actualAt===+segment.actualDeliveryAt),409,'RESPONSIBILITY_RETURN_SOURCE');
 ensure(match(h)&&h.id===segment.returnHandoverId&&h.luxurySegmentId===segment.id&&h.type==='RETURN'&&!h.changeId&&h.status==='COMPLETED'&&+h.actualAt===+segment.actualReturnAt&&['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(h.segmentReturnReason),409,'RESPONSIBILITY_RETURN_SOURCE');
 ensure(match(assignment)&&(!assignment.changeId||restoration?.changeId===assignment.changeId)&&assignment.id===h.assignmentId&&assignment.id===delivery.assignmentId&&assignment.vehicleId===h.vehicleId&&assignment.vehicleId===delivery.vehicleId&&assignment.status==='CLOSED'&&assignment.deliveryHandoverId===delivery.id&&assignment.returnHandoverId===h.id&&+assignment.startAt===+delivery.actualAt&&+assignment.endAt===+h.actualAt&&assignment.startReadingKm===delivery.readingKm&&assignment.endReadingKm===h.readingKm&&h.readingKm>=delivery.readingKm,409,'RESPONSIBILITY_RETURN_SOURCE');
 ensure(receipt?.orderId===order.id&&receipt.handoverId===h.id&&receipt.assignmentId===assignment.id&&receipt.vehicleId===h.vehicleId&&receipt.factHash&&+receipt.receivedAt===+h.actualAt&&receipt.readingKm===h.readingKm,409,'RESPONSIBILITY_RETURN_SOURCE');
 return {schema:'LUXURY_SEGMENT_RESPONSIBILITY_V1',orderId:order.id,customerId:order.customerId,segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,months:segment.months,startedMonths:chargedServiceMonths(segmentCalendar(dayValue(segment.startDate),segment.months),h.actualAt),reason:h.segmentReturnReason,initialDeliveryHandoverId:segment.deliveryHandoverId,deliveryHandoverId:delivery.id,deliveryManifestHash:delivery.manifestHash,restoration,returnHandoverId:h.id,returnManifestHash:h.manifestHash,assignmentId:assignment.id,vehicleId:h.vehicleId,actualDeliveryAt:segment.actualDeliveryAt.toISOString(),assignmentStartAt:delivery.actualAt.toISOString(),actualReturnAt:h.actualAt.toISOString(),startReadingKm:delivery.readingKm,returnReadingKm:h.readingKm,returnReceiptId:receipt.id,returnReceiptHash:receipt.factHash,returnReceiptRevision:receipt.revision};
}
