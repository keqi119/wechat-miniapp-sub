import type {Prisma} from '@prisma/client';
import {billBalanceInclude} from '../billing/bill-balance';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {sceneAmendmentKind} from '../luxury-scenarios/amendment-policy';
import {requireSignedSceneAmendment} from '../luxury-scenarios/amendment-proof';
import {requireScenarioAgreement} from '../luxury-scenarios/contracts';
import {customerChargeAmount} from '../luxury-scenarios/finance';
import {requireScenarioLegSource} from '../luxury-scenarios/source';
import {sceneClaimKey} from './rent-scene-claim';
import {postingMonth} from './rent-base-claim';
import {scopedRentDrive} from './rent-service-preview';
import {sceneFunds,type ReductionRef} from './rent-scene-funds';
import {sceneCheck,sceneParticipation,sceneIncome,type SceneCharge} from './rent-scene-policy';
import {sceneReduction} from './rent-scene-reduction';

type Tx=Prisma.TransactionClient;
type Context=Awaited<ReturnType<typeof scopedRentDrive>>;
type Bill=Prisma.BillGetPayload<{include:typeof billBalanceInclude}>;

async function verifiedScene(tx:Tx,{focus:{drive:d,proof},now}:Context){
 const a=await tx.vehicleAssignment.findUniqueOrThrow({where:{id:d.id}});
 sceneCheck(a.changeId);
 const source=await requireScenarioLegSource(tx,a.changeId);
 const {booking,change,q,s}=source;
 sceneCheck(booking.orderId===d.orderId&&booking.closedAt&&booking.closedAt<=now&&change.status==='APPLIED'&&
  change.leg==='OUTBOUND'&&change.deliveryHandoverId===d.deliveryId&&change.targetVehicleId===d.vehicleId&&
  s.termsSourceId===d.segmentId&&s.serviceScope==='SEGMENT');
 const contract=await requireScenarioAgreement(tx,source);
 sceneCheck(d.archiveIds.includes(contract.archiveVersionId));
 const state=sceneParticipation(d,proof.term,booking.reason);
 if(state!=='INCLUDED')return {state} as const;
 const bill=await tx.bill.findUnique({where:{scenarioQuoteId:q.id},include:billBalanceInclude});
 sceneCheck(bill&&bill.scenarioId===booking.id&&bill.amount===customerChargeAmount(s));
 const due=Date.parse(s.endAt);
 const charge:SceneCharge={kind:'SCENE',billId:bill.id,assignmentId:d.id,quoteId:q.id,quoteHash:q.commercialHash,
  days:(due-Date.parse(s.startAt))/86400000,dailyUpgradeFen:s.price.dailyUpgradeFen,upgradeFen:s.price.upgradeFen,
  serviceFen:s.price.serviceFeeFen,transportFen:s.price.transportFen,grossFen:s.price.totalFen};
 const reduction=await sceneReduction(tx,d,booking.id,charge,due,now);
 if(!reduction)return {state:'REVIEW'} as const;

 async function entry(b:Bill,base:SceneCharge,archiveId:string,scheduled:{from:string;to:string},decision:ReductionRef|null,repriced?:Parameters<typeof sceneIncome>[3]){
  const line=sceneIncome(d,proof.term,base,repriced);
  const paymentId={in:b.payments.map(p=>p.id)};
  if(await tx.partnerRevenueEvent.count({where:{paymentId}}))return null;
  const debts=await tx.refundObligation.findMany({where:{paymentId},include:{refunds:true}});
  const funds=sceneFunds(b,debts,d,line,decision,now);
  if(!funds)return null;
  const trace={schema:'C03_SCENE_V1',drive:d.digest,bookingId:booking.id,archiveId,line,decision,...funds};
  return {line:{...line,sourceHash:canonicalHash(trace)},bookingId:booking.id,archiveId,scheduled,decision,...funds};
 }
 const primary=await entry(bill,charge,contract.archiveVersionId,{from:s.startAt,to:s.endAt},reduction.decision,reduction.amounts);
 if(!primary)return {state:'FUNDS'} as const;
 const entries=primary.line.basisFen?[primary]:[];
 const amendments=await tx.orderChange.findMany({where:{scenarioId:booking.id,kind:sceneAmendmentKind,status:'APPLIED'},
  orderBy:[{actualCompletedAt:'asc'},{id:'asc'}]});
 let previous=due;
 for(const item of amendments){
  sceneCheck(item.activeQuoteId);
  const ext=await requireSignedSceneAmendment(tx,item.activeQuoteId);
  sceneCheck(ext.assignment.id===d.id&&ext.booking.id===booking.id&&ext.outbound.id===q.id&&ext.s.serviceScope==='SEGMENT');
  if(ext.s.luxuryFulfillmentAmendment.kind!=='RETURN_EXTENSION')return {state:'REVIEW'} as const;
  const x=ext.s.extensionCharge;
  sceneCheck(ext.s.previousReturnAt===previous&&x.fromAt>=previous&&x.dailyUpgradeFen===charge.dailyUpgradeFen);
  if(d.endAt<x.toAt)return {state:'REVIEW'} as const;
  previous=x.toAt;
  const idempotencyKey='luxury-extension:'+ext.q.id;
  const extension=await tx.bill.findUnique({where:{orderId_idempotencyKey:{orderId:d.orderId,idempotencyKey}},include:billBalanceInclude});
  if(!x.amountFen){sceneCheck(!extension);continue;}
  sceneCheck(extension&&extension.amount===x.amountFen);
  const extra=await entry(extension,{kind:'EXTENSION',assignmentId:d.id,quoteId:ext.q.id,quoteHash:ext.q.commercialHash,
   billId:extension.id,days:x.days,dailyUpgradeFen:x.dailyUpgradeFen,grossFen:x.amountFen,upgradeFen:x.amountFen,
   serviceFen:0,transportFen:0},ext.proof.archiveVersionId,{from:new Date(x.fromAt).toISOString(),to:new Date(x.toAt).toISOString()},null);
  if(!extra)return {state:'FUNDS'} as const;
  entries.push(extra);
 }
 return entries.length?{state:'READY',entries} as const:{state:'ZERO'} as const;
}

export async function reviewedSceneRent(tx:Tx,ownerId:string,raw:unknown){
 const context=await scopedRentDrive(tx,ownerId,raw);
 const {reader,focus,now,identity}=context;
 const d=focus.drive;
 const {order}=await reader.checkedOrder(d.orderId);
 ensure(order.businessKind==='LUXURY_MAINCAR'&&d.source==='SCENE',404,'NOT_FOUND','无此场景车交接');
 ensure(!await tx.vehicleAssignment.findFirst({where:{id:{not:d.id},startAt:{lt:new Date(d.endAt)},
  AND:[{OR:[{vehicleId:d.vehicleId},{orderId:d.orderId}]},{OR:[{endAt:null},{endAt:{gt:new Date(d.startAt)}}]}]},select:{id:true}}),
  409,'C03_OCCUPATION_CONFLICT','实际交接存在重叠，请先核对');
 return {focus,now,identity,result:await verifiedScene(tx,context)};
}

export async function previewSceneRent(tx:Tx,ownerId:string,raw:unknown){
 const {identity,focus,now,result}=await reviewedSceneRent(tx,ownerId,raw);
 const view={...identity,driveHash:focus.drive.digest};
 if(result.state!=='READY')return {...view,result};
 const claimed=await tx.partnerSettlementLine.findMany({where:{ownerId,rentClaimKey:{in:result.entries.map(r=>sceneClaimKey(r.line.billId))}},
  select:{rentClaimKey:true}});
 const keys=new Set(claimed.map(l=>l.rentClaimKey));
 const lines=result.entries.map(({line,payments})=>({...line,posting:keys.has(sceneClaimKey(line.billId))?{state:'CLAIMED'}:
  postingMonth({grossFen:line.grossFen,cashFen:line.grossFen,depositFen:0},payments,+now)}));
 return {...view,result:{state:result.state,lines}};
}
