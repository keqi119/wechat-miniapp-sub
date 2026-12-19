import type {Prisma,Bill,LuxuryBlindBoxDesignationCheckout,Order,Payment} from '@prisma/client';
import {runBillingCommand} from './billing-conflict';
import type {Db} from '../common/db';
import type {z} from 'zod';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {requireContractReady} from '../offline-documents/readiness';
import {shanghaiDay} from '../usage/rules';
import {canCollectDesignation,checkoutInput,designationBillType,receiptWindow} from './designation-checkout-policy';
import {unchangedSource,type DesignationScope} from './designation-document-source';
import {archivedDesignation} from './designation-documents';
import {lockOfferVehicles} from './designation-offer-release';
import {assertOfferHolds,designationHoldKind} from './designation-offer-state';
import {designationLines} from './designation-sheets';
import {requireBlindBoxInitialEnabled} from './initial-input';

type Tx=Prisma.TransactionClient;
type Command=z.infer<typeof checkoutInput>;
type Actor={customerId:string;appId:string};
type Checkout=LuxuryBlindBoxDesignationCheckout;
type Receipt={payment:Payment;paidAt?:Date;transactionId?:string};
function intact(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_DESIGNATION_BILL','本次换车账单或预留有变化，请刷新后核对，暂勿重复支付');
}

async function checkoutSource(tx:Tx,scope:DesignationScope,actor:Actor,command:Pick<Command,'signingId'|'fingerprint'>,now:Date){
 const {orderId,offerId,designationId}=scope,{signingId,fingerprint}=command;
 const offer=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{id:offerId,orderId,designationId,
  customerId:actor.customerId,designation:{appId:actor.appId,status:'REQUESTED'},status:'HELD',expiresAt:{gt:now},
  checkout:{isNot:{status:{in:['CONFIRMED','REVIEW','VOID']}}}},include:{holds:true}});
 ensure(offer,409,'BLIND_BOX_DESIGNATION_CLOSED','预留已结束或收款待核对，请查看本次换车记录');
 const legs=assertOfferHolds(offer,offer.holds);
 await lockOfferVehicles(tx,legs.map(l=>l.stock.id));
 const signing=await tx.luxuryBlindBoxDesignationSigning.findFirst({where:{id:signingId,offerId},select:{id:true}});
 unchangedSource(signing);
 const {f,proof}=await archivedDesignation(tx,signingId,now);
 unchangedSource(f.orderId===orderId&&f.designationId===designationId&&f.offerId===offerId&&f.offerHash===offer.sourceHash&&
  f.offerRevision===offer.revision&&f.customerId===actor.customerId&&f.appId===actor.appId&&f.fingerprint===fingerprint);
 ensure(canCollectDesignation(f.terms,f.baseTerms.channel,now),409,'BLIND_BOX_DESIGNATION_COLLECTION','请核对本次费用的收退款主体和微信支付渠道');
 await requireContractReady(tx,orderId,'PAYMENT');
 const lines=designationLines(f),amountFen=f.manifest.totalFen;
 intact(Number.isSafeInteger(amountFen)&&amountFen>0&&lines.every(l=>Number.isSafeInteger(l.amountFen)&&l.amountFen>0)&&
  lines.reduce((a,line)=>a+line.amountFen,0)===amountFen);
 return {kind:'R4_DESIGNATION_PREPAY' as const,orderId,designationId,offerId,signingId,fingerprint,
  customerId:f.customerId,appId:f.appId,signingHash:canonicalHash(f),receiptId:f.receiptId,contractId:f.contractId,
  expiresAt:f.manifest.expiresAt,offerHash:f.offerHash,quoteHash:f.quoteHash,proof,lines,amountFen,platformId:f.platformId,
  legs:legs.map(({role,holdId,stock})=>({role,holdId,vehicleId:stock.id,agreementVersionId:stock.agreementVersionId}))};
}
type Source=Awaited<ReturnType<typeof checkoutSource>>;
export function verifiedCheckout(row:Checkout){
 const s=row.source as unknown as Source;
 intact(s?.kind==='R4_DESIGNATION_PREPAY'&&canonicalHash(s)===row.sourceHash&&s.appId===row.appId&&s.customerId===row.customerId&&
  s.orderId===row.orderId&&s.offerId===row.offerId&&s.signingId===row.signingId&&s.amountFen===row.amountFen&&s.expiresAt===row.expiresAt.toISOString());
 return s;
}
function summary(row:Checkout){
 const s=verifiedCheckout(row);
 return {orderId:row.orderId,designationId:s.designationId,offerId:row.offerId,signingId:row.signingId,fingerprint:s.fingerprint,
  status:row.status,amountFen:row.amountFen,billId:row.billId,expiresAt:row.expiresAt.toISOString()};
}
const billKey=(id:string)=>'b04-designation:'+id;
function enabled(){
 requireBlindBoxInitialEnabled();
 ensure(process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED==='true',503,'BLIND_BOX_CHECKOUT_DISABLED','指定换车线上预付暂未开放');
}

type BoundCheckout={scope:DesignationScope;actor:Actor;cmd:Command};
export async function startDesignationCheckout(db:Pick<Db,'serial'>,bind:(tx:Tx)=>Promise<BoundCheckout>){
 return runBillingCommand(db,'checkout',async(tx,race)=>{
  const {scope,actor,cmd}=await bind(tx);
  return openCheckout(tx,scope,actor,cmd,new Date(),race);
 });
}

async function openCheckout(tx:Tx,scope:DesignationScope,actor:Actor,cmd:Command,now:Date,race?:Prisma.PrismaClientKnownRequestError){
 const {orderId,offerId}=scope,{customerId,appId}=actor,{idempotencyKey,signingId}=cmd;
 const replay=await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{customerId_appId_idempotencyKey:{customerId,appId,idempotencyKey}}});
 ensure(!replay||replay.offerId===offerId,409,'IDEMPOTENCY_MISMATCH','请求已用于其他预留');
 const prior=replay??await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{offerId}});
 if(prior){
  const s=verifiedCheckout(prior);
  unchangedSource(prior.orderId===orderId&&prior.customerId===customerId&&prior.appId===appId&&prior.signingId===signingId&&
   s.designationId===scope.designationId&&s.fingerprint===cmd.fingerprint);
  if(prior.status==='CONFIRMED'){
   const live=await tx.luxuryBlindBoxDesignationOffer.findUnique({where:{id:prior.offerId},select:{status:true}});
   return {...summary(prior),status:live?.status==='CANCELLED'?'CANCELLED':prior.status};
  }
  intact(prior.status==='AWAITING_PAYMENT');
  const bill=await tx.bill.findUniqueOrThrow({where:{id:prior.billId},include:{order:true}});
  await guardDesignationBill(tx,bill,bill.order,now);
  return summary(prior);
 }
 if(race)throw race;
 enabled();
 const source=await checkoutSource(tx,scope,actor,cmd,now);
 const expiresAt=new Date(source.expiresAt),amountFen=source.amountFen;
 const seq=await tx.bill.aggregate({where:{orderId,type:designationBillType},_max:{sequence:true}});
 const bill=await tx.bill.create({data:{customerId,orderId,type:designationBillType,amount:amountFen,paidAmount:0,status:'PENDING',
  sequence:(seq._max.sequence??0)+1,dueDate:new Date(shanghaiDay(expiresAt)),createdAt:now,idempotencyKey:billKey(offerId),
  description:'指定换车预付 · '+source.lines.map(l=>l.label+' ¥'+(l.amountFen/100).toFixed(2)).join('、')}});
 const row=await tx.luxuryBlindBoxDesignationCheckout.create({data:{customerId,appId,orderId,offerId,signingId,billId:bill.id,
  source,sourceHash:canonicalHash(source),createdAt:now,expiresAt,amountFen,idempotencyKey}});
 await audit(tx,customerId,'BLIND_BOX_DESIGNATION_BILLED','bills',bill.id,{orderId,offerId,amountFen,sourceHash:row.sourceHash},'CUSTOMER');
 return summary(row);
}

export async function guardDesignationBill(tx:Tx,b:Bill,order:Order,now:Date,receipt?:Receipt){
 if(!receipt)enabled();
 const row=await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{billId:b.id}});
 intact(row&&row.status==='AWAITING_PAYMENT'&&row.createdAt<=now&&now<row.expiresAt&&order.businessKind==='LUXURY_BLIND_BOX'&&
  order.status==='ACTIVE'&&order.contractMode==='ELECTRONIC'&&order.id===row.orderId&&order.customerId===row.customerId&&
  order.originAppId===row.appId&&b.orderId===row.orderId&&b.customerId===row.customerId&&b.type===designationBillType&&
  b.idempotencyKey===billKey(row.offerId)&&b.status==='PENDING'&&b.paidAmount===0&&b.amount===row.amountFen&&
  !b.scenarioId&&!b.scenarioQuoteId&&!b.luxurySegmentId&&!b.serviceStageId);
 const pending=await tx.bill.count({where:{id:b.id,adjustments:{none:{}},credits:{none:{}},depositApplications:{none:{}},
  payments:{none:{OR:[{status:'SUCCEEDED'},{reconciliationRequired:true}]}}}});
 intact(pending===1);
 if(receipt){
  const p=receipt.payment;
  intact(p.billId===b.id&&p.customerId===row.customerId&&p.appId===row.appId&&p.merchantId&&p.payerOpenId&&
   p.amount===row.amountFen&&!p.reconciliationRequired&&receipt.transactionId?.trim()&&
   receiptWindow(row.createdAt,row.expiresAt,now,receipt.paidAt));
  const owner=await tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:row.customerId,appId:row.appId}}});
  intact(owner&&owner.openId===p.payerOpenId);
 }
 const s=verifiedCheckout(row);
 const live=await checkoutSource(tx,s,s,s,now);
 intact(canonicalHash(live)===row.sourceHash);
 return row;
}

// Only the verified successful transition calls this function. Converting a quote does not deliver a vehicle.
export async function recordDesignationReceipt(tx:Tx,billId:string,paymentId:string,now:Date,paidAt:Date,reason:string|null){
 const row=await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{billId}});
 if(reason){
  if(row&&['AWAITING_PAYMENT','VOID'].includes(row.status)){
   await tx.luxuryBlindBoxDesignationCheckout.update({where:{id:row.id,status:row.status},data:{status:'REVIEW',paymentId,paidAt}});
   await tx.bill.updateMany({where:{id:billId,status:'PENDING',paidAmount:0},data:{status:'VOID'}});
  }
  await audit(tx,'payment-provider','BLIND_BOX_DESIGNATION_RECEIPT_REVIEW','payments',paymentId,{billId,reason},'PROVIDER');
  return;
 }
 intact(row&&row.status==='AWAITING_PAYMENT'&&receiptWindow(row.createdAt,row.expiresAt,now,paidAt));
 const s=verifiedCheckout(row);
 for(const leg of s.legs){
  const held=await tx.vehicleHold.updateMany({where:{id:leg.holdId,kind:designationHoldKind,status:'HELD',expiresAt:row.expiresAt,
   designationOfferId:row.offerId,capacityRole:leg.role,vehicleId:leg.vehicleId,orderId:row.orderId},data:{expiresAt:null}});
  intact(held.count===1);
 }
 await tx.luxuryBlindBoxDesignationOffer.update({where:{id:row.offerId,status:'HELD',revision:0},data:{status:'CONFIRMED',revision:1}});
 await tx.luxuryBlindBoxDesignation.update({where:{id:s.designationId,status:'REQUESTED',revision:0},data:{status:'CONFIRMED',revision:1}});
 await tx.luxuryBlindBoxDesignationCheckout.update({where:{id:row.id,status:'AWAITING_PAYMENT'},data:{status:'CONFIRMED',paidAt,confirmedAt:now,paymentId}});
 await audit(tx,'payment-provider','BLIND_BOX_DESIGNATION_CONFIRMED','payments',paymentId,{billId,orderId:row.orderId,sourceHash:row.sourceHash},'PROVIDER');
 await notify(tx,row.customerId,'指定换车预约已确认','已收到本次换车预付款，请按约定时间、地点交接车辆。','bills',billId);
}
