import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
/** Precise new-family sources; old-family receipt guards retain their original meaning. */
export async function guardSegmentedBill(tx:any,bill:any,order:any){
 if(!isSegmentedMainCar(order))return false;
 ensure(order.contractMode==='ELECTRONIC'&&order.customerId===bill.customerId&&order.id===bill.orderId,409,'SEGMENT_BILL_SOURCE');
 const s=await tx.luxurySubscription.findUnique({where:{orderId:order.id}});ensure(s?.customerId===order.customerId&&canonicalHash(s.snapshot)===s.snapshotHash,409,'SEGMENT_BILL_SOURCE');
 if(bill.type==='EXTRA_FEE')await(await import('../luxury-subscription/finance-late-return')).guardSegmentLateReturnBill(tx,bill);
 if(bill.type==='SUBSCRIPTION'){
  const segment=bill.luxurySegmentId&&await tx.luxuryServiceSegment.findUnique({where:{id:bill.luxurySegmentId}});
  ensure(segment?.orderId===order.id&&segment.customerId===order.customerId&&segment.subscriptionId===s.id&&canonicalHash(segment.snapshot)===segment.snapshotHash&&['CONFIRMED','ACTIVE','RETURNED'].includes(segment.status)&&bill.amount===s.monthlyFeeAmount,409,'SEGMENT_BILL_SOURCE');
  const reductions=await tx.luxurySegmentBillReduction.findMany({where:{billId:bill.id}});
  for(const r of reductions)ensure(r.sourceHash===canonicalHash(r.source)&&r.orderId===order.id&&r.customerId===order.customerId&&r.segmentId===segment.id,409,'SEGMENT_REDUCTION_SOURCE');
  ensure(reductions.reduce((n:number,r:any)=>n+r.amount,0)<bill.amount,409,'SEGMENT_BILL_CANCELLED');
 }
 if(bill.type==='LUXURY_SUBSCRIPTION_SETTLEMENT'){
  const r=await tx.luxurySubscriptionSettlement.findUnique({where:{chargeBillId:bill.id}});
  ensure(r?.status==='EXECUTED'&&r.orderId===order.id&&r.customerId===order.customerId&&canonicalHash(r.source)===r.sourceHash&&r.source.amounts.chargeAmount===bill.amount,409,'SUBSCRIPTION_SETTLEMENT_SOURCE');
 }
 if(['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(bill.type))ensure(!s.closedAt,409,'SUBSCRIPTION_CLOSED');
 return true;
}
