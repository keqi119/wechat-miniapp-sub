import {flexRule} from './flex-policy';
import {initialMonths} from './term-plan';
import type {Bill,Order,Prisma} from '@prisma/client';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {verifiedSubscriptionEffectiveAt} from '../electronic-documents/subscription';
import {lockOrder,requireContractReady} from '../offline-documents/readiness';
import {blindBoxReservationStore} from './reservations-store';
import {blindBoxKind,type BlindBoxReservation} from './reservations';
import {checkInitialBlindBoxWindow} from './initial-policy';

type Tx=Prisma.TransactionClient;
type Terms=Pick<BlindBoxReservation,'orderId'|'customerId'|'segmentMonths'>&{
 packageSnapshot:Pick<BlindBoxReservation['packageSnapshot'],'depositFen'|'monthlyFen'>&{ruleVersionId?:string};
};
type InitialBill=Pick<Bill,'orderId'|'customerId'|'type'|'sequence'|'amount'|'serviceStageId'|'luxurySegmentId'>;
export function initialBlindBoxBillMatches(source:Terms,bill:InitialBill){
 if(source.orderId!==bill.orderId||source.customerId!==bill.customerId||bill.serviceStageId||bill.luxurySegmentId)return false;
 return bill.type==='DEPOSIT'?bill.sequence===0&&bill.amount===source.packageSnapshot.depositFen:
  bill.type==='SUBSCRIPTION'&&Number.isInteger(bill.sequence)&&bill.sequence>=1&&bill.sequence<=initialMonths(source.packageSnapshot,source.segmentMonths)&&bill.amount===source.packageSnapshot.monthlyFen;
}

export function checkBlindBoxCaptureTime(cutoff:Date,capturedAt:Date|undefined,effectiveAt?:Date){
 ensure(Number.isFinite(+cutoff)&&capturedAt&&Number.isFinite(+capturedAt)&&capturedAt<cutoff&&(!effectiveAt||capturedAt>=effectiveAt),
  409,'BLIND_BOX_CAPTURE_OUTSIDE_RESERVATION','到账时刻超出本单签署后预留期限，请核对原渠道收退款');
}

async function findHeldOrderSource(tx:Tx,order:Order){
 const ref=await tx.luxuryBlindBoxReservation.findUnique({where:{orderId:order.id},select:{id:true,appId:true}});
 ensure(order.businessKind===blindBoxKind&&order.originAppId&&ref?.appId===order.originAppId,
  409,'BLIND_BOX_ORDER_SOURCE','订单未关联有效的盲盒预留');
 const store=blindBoxReservationStore(tx);
 const reservation=await store.lockReservation(ref.id,{customerId:order.customerId,appId:ref.appId});
 ensure(reservation?.status==='HELD'&&reservation.orderId===order.id&&await store.verifyOrderSource(reservation,order.id),
  409,'BLIND_BOX_RESERVATION_CLOSED','盲盒档期预留已变化，请联系运营');
 return {store,reservation};
}

async function readInitialBlindBoxDraftBills(tx:Tx,order:Order,effectiveAt:Date,at:Date){
 const {store,reservation}=await findHeldOrderSource(tx,order);
 ensure(at<reservation.expiresAt,409,'BLIND_BOX_RESERVATION_CLOSED','盲盒档期预留已截止');
 checkInitialBlindBoxWindow(reservation,effectiveAt);
 await store.requireHeldStock(reservation,at);
 const rows=await tx.bill.findMany({where:{orderId:order.id,type:{in:['SUBSCRIPTION','DEPOSIT']}},orderBy:{sequence:'asc'}});
 ensure(rows.length===initialMonths(reservation.packageSnapshot,reservation.segmentMonths)+1&&rows.every((bill,index)=>
  initialBlindBoxBillMatches(reservation,bill)&&bill.sequence===index&&bill.status==='DRAFT'&&bill.paidAmount===0),
  409,'BLIND_BOX_INITIAL_BILL_CHANGED','盲盒首段账单与签约金额不一致');
 return rows;
}

export async function publishInitialBlindBoxBills(tx:Tx,order:Order,effectiveAt:Date,at:Date){
 let rows:Bill[];
 try{rows=await readInitialBlindBoxDraftBills(tx,order,effectiveAt,at);}
 catch(error){
  if(!(error instanceof HttpException)||error.getStatus()!==409)throw error;
  return {blocker:(error.getResponse() as {error?:{code?:string}}).error?.code??'BLIND_BOX_INITIAL_BILL_CHANGED'};
 }
 const changed=await tx.bill.updateMany({where:{id:{in:rows.map(bill=>bill.id)},status:'DRAFT',paidAmount:0},data:{status:'PENDING'}});
 ensure(changed.count===rows.length,409,'BLIND_BOX_INITIAL_BILL_CHANGED','盲盒首段账单已变化');
 return {blocker:null};
}

export async function guardInitialBlindBoxPayment(tx:Tx,bill:Bill,order:Order,now:Date,capture?:{at?:Date}){
 ensure(order.status==='AWAITING_PAYMENT'&&order.contractMode==='ELECTRONIC',409,'BLIND_BOX_PAYMENT_STATE','盲盒首期账单尚不可支付');
 const {store,reservation}=await findHeldOrderSource(tx,order);
 ensure(initialBlindBoxBillMatches(reservation,bill),409,'BLIND_BOX_INITIAL_BILL_CHANGED','账单不属于本次已签首段费用');
 const ready=await requireContractReady(tx,order.id,'PAYMENT');
 ensure('taskId' in ready&&typeof ready.taskId==='string',409,'BLIND_BOX_SIGNING_REQUIRED','请核对盲盒合同归档');
 const task=await tx.electronicSigningTask.findUnique({where:{id:ready.taskId},include:{parties:true}});
 const effectiveAt=verifiedSubscriptionEffectiveAt(task);
 checkInitialBlindBoxWindow(reservation,effectiveAt);
 if(capture)checkBlindBoxCaptureTime(reservation.expiresAt,capture.at,effectiveAt);
 else ensure(now<reservation.expiresAt,409,'BLIND_BOX_RESERVATION_CLOSED','盲盒档期预留已截止');
 await store.requireHeldStock(reservation,now);
}

/** Run after a receipt is committed. A failed allocation cannot roll back verified funds. */
export async function advancePaidBlindBoxOrder(tx:Tx,orderId:string,at:Date){
 await lockOrder(tx,orderId);
 const order=await tx.order.findUnique({where:{id:orderId}});
 if(order?.businessKind!==blindBoxKind)return false;
 const rule=(order.finalPlanSnapshot as {blindBoxPackageSnapshot?:{ruleVersionId?:string}}|null)?.blindBoxPackageSnapshot?.ruleVersionId;
 if(order.status==='ACTIVE'&&rule===flexRule)return (await import('./flex-month')).activateThroughUsage(tx,order.id,at);
 if(order.status!=='AWAITING_PAYMENT')return false;
 const {store,reservation}=await findHeldOrderSource(tx,order);
 const proof=await store.verifyPromotionProof(reservation,at);
 if(!proof)return false;
 ensure(at<reservation.startsAt,409,'BLIND_BOX_RESERVATION_CLOSED','已超过约定交付时刻，请联系运营核对');
 await store.requireHeldStock(reservation,at);
 await store.promote(reservation,proof,at);
 const changed=await tx.order.updateMany({where:{id:orderId,status:'AWAITING_PAYMENT'},data:{status:'AWAITING_HANDOVER',revision:{increment:1}}});
 ensure(changed.count===1,409,'ORDER_CHANGED','盲盒订单已变化');
 return true;
}
