import {checkRecoveredBill,type BillCollision} from './billing-conflict';
import type {Bill,Order,Prisma} from '@prisma/client';
import {z} from 'zod';
import {audit,key} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {lockOrder,requireContractReady} from '../offline-documents/readiness';
import {shanghaiDay} from '../usage/rules';
import {requireBlindBoxDeliveryDocuments} from './allocation-signing';
import {flexAccount} from './flex-account';
import {pauseLog} from './flex-pause-events';
import {advanceScope,verifiedIntent} from './flex-advance-funding';
import {advanceIntent,advanceSlot,type NextUse} from './flex-advance-policy';
import {flexMillis,flexRule,type FlexBalance} from './flex-policy';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxKind} from './reservations';
import {verifiedDrawUse,type DrawUse} from './segment-source';
import {readBlindBoxWindowStock} from './stock';

type Tx=Prisma.TransactionClient;
type Customer={appId:string;customerId:string};
const enabled=()=>process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true'&&process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED==='true';
function requireAdvance(){
 ensure(enabled(),503,'DRAW_ADVANCE_DISABLED','续月付款暂未开放');
}
const submit=z.object({sourceHash:z.string().regex(/^[a-f0-9]{64}$/),sequence:z.number().int().min(2).max(12),
 idempotencyKey:key.trim()}).strict();

async function continuedUse(tx:Tx,p:DrawUse,s:FlexBalance):Promise<NextUse|null>{
 const {order,signed,r}=p;
 const c=p.custodies.at(-1);
 if(!c||order.status!=='ACTIVE'||s.paidLeftMs||!s.totalLeftMs||!s.expiresAt||!s.firstAt)return null;
 const last=p.assignments.at(-1);
 const exchange=c.returnKind==='EXCHANGE_RETURN';
 const recovery=exchange&&s.state==='RETURNED'&&last?.endAt&&p.drivers.get(last.id)?.source==='DESIGNATED';
 if(exchange&&!recovery&&s.state!=='PAUSED')return (await import('./flex-exchange-advance')).exchangeContinuation(tx,p,s);
 if(s.state==='ACTIVE'&&order.currentAssignmentId===c.assignmentId&&!c.returnedAt){
  // Time still available on the present VIN (e.g. a resumed part-used month).
  // An unsigned stay after its deadline must never be converted into a renewal.
  const from=s.asOf-s.unpaidUsedMs;
  if(from>=+c.rotationDueAt){
   const slot=await (await import('./retention-advance')).retainedSlot(tx,c,from,s.asOf);
   return slot?{kind:'ACTIVE',from,allocationId:c.allocationId,...slot}:null;
  }
  return {kind:'ACTIVE',proof:c.deliveryHandoverId,allocationId:c.allocationId,
   from,until:Math.min(+c.rotationDueAt,+c.segmentEndAt,from+flexMillis.period)};
 }
 const resume=s.state==='PAUSED'&&(c.returnKind==='SEGMENT_RETURN'||exchange);
 if((!resume&&!recovery&&(s.state!=='RETURNED'||c.returnKind!=='ROTATION'))||order.currentAssignmentId||!c.receiptEventId||!c.returnedAt)return null;
 const row=await tx.luxuryBlindBoxAllocation.findFirst({where:{
  sourceKey:resume?{startsWith:'resume:'}:(recovery?'recovery:':'rotation:')+c.id,...(resume?{custodies:{none:{}},startsAt:{gte:c.returnedAt}}:{}),
  orderId:order.id,status:'CONFIRMED',
  customerId:signed.customerId,appId:signed.appId,contractId:signed.contractId,ruleVersionId:flexRule,poolVersionId:r.poolVersionId}});
 const at=new Date(s.asOf);
 if(!row?.currentVehicleId||!row.currentHoldId||(!resume&&!recovery&&row.currentVehicleId===c.vehicleId)||row.updatedAt>at||
  row.startsAt>at||row.endsAt<=at||!await tx.vehicleHold.count({where:{id:row.currentHoldId,orderId:order.id,
   vehicleId:row.currentVehicleId,blindBoxAllocationId:row.id,status:'HELD',kind:blindBoxKind}}))return null;
 const restart=resume?await (await import('./flex-resume-events')).resumeEvidence(tx,row,c):null;
 const receipt=restart?.receipt??{id:c.receiptEventId,receivedAt:+c.returnedAt};
 let bridge:string|undefined;
 if(recovery){
  const {verifyRecoveryDelivery,requireLiveRecovery}=await import('./designation-recovery');
  const {source}=await verifyRecoveryDelivery(tx,row,at,at);
  await requireLiveRecovery(tx,source);
  if(!last?.returnHandoverId||!last.endAt||!source.receipt||+last.endAt!==+source.receipt||
   last.returnHandoverId!==source.s.active[2]?.handoverId||source.s.custody.id!==c.id)return null;
  bridge=canonicalHash({binding:source.binding,receipt:last.returnHandoverId,returnedAt:+last.endAt,delivery:last.deliveryHandoverId});
 }
 const pkg=parseBlindBoxPackageSnapshot(r.packageSnapshot);
 const stock=await readBlindBoxWindowStock(tx,{startsAt:at,
  endsAt:new Date(Math.min(s.expiresAt,s.asOf+s.totalLeftMs,s.asOf+flexMillis.period,recovery?+row.endsAt:Infinity)),scope:pkg.scope},at,
  {vehicleId:row.currentVehicleId,ownHold:{id:row.currentHoldId,vehicleId:row.currentVehicleId},requireInsurance:true});
 if(!stock.some(car=>car.id===row.currentVehicleId))return null;
 const docs=await requireBlindBoxDeliveryDocuments(tx,row.id,order.id,row.currentVehicleId,at);
 return {kind:resume?'RESUME':recovery?'RECOVERY':'ROTATION',proof:canonicalHash({...(bridge?{bridge}:{}),receipt:receipt.id,returnedAt:receipt.receivedAt,
  hold:row.currentHoldId,vehicle:row.currentVehicleId,revision:row.revision,docs}),
  allocationId:row.id,from:Math.max(recovery?+last.endAt!:receipt.receivedAt,+row.startsAt,+row.updatedAt),until:+row.endsAt};
}

async function current(tx:Tx,orderId:string,at:Date,customer?:Customer){
 const proof=await verifiedDrawUse(tx,orderId,at,customer);
 ensure(proof.signed.ruleVersionId===flexRule,409,'DRAW_ADVANCE_EDITION','请按原签订阅版本办理');
 const history=await pauseLog(tx,proof);
 const {balance}=await flexAccount(tx,proof,at,true,history);
 const use=await continuedUse(tx,proof,balance);
 const slot=advanceSlot(balance,use&&history.plan?{...use,until:Math.min(use.until,history.plan.plannedAt)}:use);
 return {proof,balance,intent:slot?advanceIntent(advanceScope(proof),slot):null};
}

export async function advanceView(tx:Tx,orderId:string,customer?:Customer){
 const {proof,balance:b,intent}=await current(tx,orderId,new Date(),customer);
 if(!intent)return {state:!b.totalLeftMs?'CLOSED':b.paidLeftMs?'PREPAID':b.state==='PAUSED'?'PAUSED':'WAITING'};
 const pending=await tx.luxuryDrawAdvance.findUnique({where:{orderId_sequence:{orderId,sequence:intent.sequence}}});
 const fields={kind:intent.kind,amountFen:intent.amountFen,sequence:intent.sequence,until:intent.until,
  enabled:enabled()};
 if(pending){
  if(verifiedIntent(proof,pending).sourceHash!==intent.sourceHash)return {state:'REVIEW'};
  return {...fields,state:'PENDING',billId:pending.billId};
 }
 return {...fields,state:'DUE',sourceHash:intent.sourceHash};
}

const result=(row:{billId:string;amountFen:number;sequence:number})=>({billId:row.billId,amountFen:row.amountFen,sequence:row.sequence});
export async function requestAdvance(tx:Tx,orderId:string,customer:Customer,raw:unknown,race?:BillCollision){
 requireAdvance();
 const input=submit.parse(raw);
 await lockOrder(tx,orderId);
 const seen=await tx.luxuryDrawAdvance.findUnique({where:{customerId_appId_idempotencyKey:{
  customerId:customer.customerId,appId:customer.appId,idempotencyKey:input.idempotencyKey}}});
 if(seen){
  ensure(seen.orderId===orderId&&seen.sequence===input.sequence&&seen.sourceHash===input.sourceHash,
   409,'IDEMPOTENCY_CONFLICT','本次续月请求与前次不一致');
  if(race){
   verifiedIntent(await verifiedDrawUse(tx,orderId,new Date(),customer),seen);
   await checkRecoveredBill(tx,race,{id:seen.billId,orderId,customerId:customer.customerId,type:'SUBSCRIPTION',
    amount:seen.amountFen,sequence:seen.sequence,idempotencyKey:'draw-month:'+seen.sequence});
  }
  return result(seen);
 }
 if(race)throw race;
 const at=new Date(),{intent}=await current(tx,orderId,at,customer);
 ensure(intent,409,'DRAW_ADVANCE_NOT_DUE','请核对已付余额、还车状态及后续用车安排');
 ensure(input.sourceHash===intent.sourceHash&&input.sequence===intent.sequence,409,'DRAW_ADVANCE_CHANGED','续月方案已变化，请刷新核对');
 const {amountFen,sequence,reservationId,sourceHash,customerId,appId}=intent;
 ensure(!await tx.bill.count({where:{type:'SUBSCRIPTION',orderId,sequence}}),409,'DRAW_ADVANCE_EXISTS','本月已有账单，请刷新查看');
 const bill=await tx.bill.create({data:{orderId,customerId,type:'SUBSCRIPTION',sequence,status:'PENDING',
  amount:amountFen,description:'随机抽卡订阅 · 第 '+sequence+' 个月（30 天）',dueDate:new Date(shanghaiDay(at)),createdAt:at,
  idempotencyKey:'draw-month:'+sequence}});
 const saved=await tx.luxuryDrawAdvance.create({data:{orderId,reservationId,customerId,appId,billId:bill.id,
  sequence,amountFen,requestedAt:at,source:intent,sourceHash,idempotencyKey:input.idempotencyKey}});
 await audit(tx,customerId,'DRAW_ADVANCE_REQUESTED','bills',bill.id,{orderId,sequence,amountFen,sourceHash},'CUSTOMER');
 return result(saved);
}

export function advanceBill(bill:Pick<Bill,'type'|'sequence'>,order:Pick<Order,'businessKind'|'finalPlanSnapshot'>){
 const plan=order.finalPlanSnapshot as {blindBoxPackageSnapshot?:{ruleVersionId?:string}}|null;
 return order.businessKind===blindBoxKind&&plan?.blindBoxPackageSnapshot?.ruleVersionId===flexRule&&
  bill.type==='SUBSCRIPTION'&&bill.sequence>1;
}

export async function guardAdvance(tx:Tx,bill:Bill,order:Order,now:Date,capture?:{at?:Date}){
 // New payment intents are gated. Reconcile money the provider already collected even after a switch closes.
 if(!capture)requireAdvance();
 ensure(advanceBill(bill,order)&&order.contractMode==='ELECTRONIC'&&order.status==='ACTIVE'&&
  order.id===bill.orderId&&order.customerId===bill.customerId&&!bill.luxurySegmentId&&!bill.serviceStageId&&
  !bill.paidAmount&&bill.status==='PENDING',409,'DRAW_ADVANCE_SOURCE','续月账单与原订单不符');
 await requireContractReady(tx,order.id,'PAYMENT');
 const row=await tx.luxuryDrawAdvance.findUnique({where:{billId:bill.id}});
 ensure(row&&row.amountFen===bill.amount&&row.sequence===bill.sequence&&row.appId===order.originAppId&&
  row.orderId===bill.orderId&&row.customerId===bill.customerId,409,'DRAW_ADVANCE_SOURCE','本期应付金额或续月来源不一致');
 const {proof,intent}=await current(tx,order.id,now);
 const origin=verifiedIntent(proof,row);
 ensure(intent&&intent.sourceHash===origin.sourceHash&&row.requestedAt<=now&&
  (!capture||capture.at&&row.requestedAt<=capture.at&&capture.at<=now&&+capture.at<origin.until),
  409,'DRAW_ADVANCE_CHANGED','付款前续月依据已变化，请核对当前实际交还和有效时长');
}
