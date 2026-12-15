import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import type {Supply} from '../partners/rent-performance-policy';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {readBlindBoxSigningSource} from './initial-signing-source';
import {requireSignedDraw,blindBoxR4RuleVersion} from './r4-contract';
import {flexRule,drawUseEnd} from './flex-policy';
import {flexAccount} from './flex-account';
import {segmentLedger,type SegmentFacts} from './segment-policy';
import {blindBoxKind} from './reservations';

type Tx=Prisma.TransactionClient;
type Scope={appId:string;customerId:string};
function evidence(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_SEGMENT_EVIDENCE','请先核对本单签署、用车段及实车交还凭据');
}

// Only a verified physical assignment affects elapsed time. A draw, a paid
// reservation, an online signature or the scheduled end alone cannot do so.
export async function verifiedDrawUse(tx:Tx,id:string,asOf:Date,customer?:Scope){
 const order=await tx.order.findFirst({where:{id,businessKind:blindBoxKind,
  ...(customer?{customerId:customer.customerId,originAppId:customer.appId}:{})}});
 ensure(order,404,'NOT_FOUND','未找到本订单');
 const signed=await requireSignedDraw(tx,order.id);
 const original=await readBlindBoxSigningSource(tx,order);
 const facts=original.printFacts;
 evidence(facts&&original.packageHash===signed.packageHash&&facts.ruleVersionId===signed.ruleVersionId);
 const supplies:Supply[]=[];
 const chain=await requireElectronicSwapChain(tx,order,supplies);
 evidence(chain.ready&&chain.original.contractId===signed.contractId);
 const [reservations,custodies,assignments]=await Promise.all([
  tx.luxuryBlindBoxReservation.findMany({where:{orderId:id},orderBy:{startsAt:'asc'}}),
  tx.luxuryBlindBoxCustody.findMany({where:{orderId:id},orderBy:{deliveredAt:'asc'}}),
  tx.vehicleAssignment.findMany({where:{orderId:id},orderBy:{startAt:'asc'}})
 ]);
 const r=reservations[0];
 evidence(reservations.length===1&&r.id===original.reservationId&&r.customerId===order.customerId&&
  r.appId===signed.appId&&r.poolVersionId===original.poolVersionId&&r.packageHash===original.packageHash&&
  r.ruleVersionId===signed.ruleVersionId&&r.startsAt.toISOString()===original.startsAt&&
  r.endsAt.toISOString()===original.endsAt&&r.segmentMonths===original.segmentMonths&&
  (r.status==='PROMOTED'||r.status==='HELD'&&!assignments.length));
 const drivers=new Map(supplies.map(s=>[s.assignmentId,s]));
 evidence(assignments.length===drivers.size&&drivers.size===supplies.length);
 const drives:SegmentFacts['segments'][number]['drives']=assignments.map(a=>{
  const proof=drivers.get(a.id);
  evidence(proof&&proof.vehicleId===a.vehicleId&&proof.segmentId===r.id&&a.customerId===order.customerId);
  const c=custodies.find(c=>c.assignmentId===a.id);
  let kind:null|'SEGMENT_RETURN'|'ROTATION'|'EXCHANGE_RETURN'|'DESIGNATED_RETURN'=null;
  if(proof.source==='DRAW'){
   evidence(c&&c.segmentReservationId===r.id&&+c.segmentEndAt===(signed.ruleVersionId===flexRule?
    drawUseEnd(r.segmentMonths,assignments.filter(x=>x.startAt<a.startAt),a.startAt):+r.endsAt)&&+c.deliveredAt===+a.startAt&&
    c.returnedAt?.getTime()===a.endAt?.getTime());
   const k=c.returnKind;
   evidence(k===null||k==='SEGMENT_RETURN'||k==='ROTATION'||k==='EXCHANGE_RETURN');kind=k;
  }else{
   evidence(proof.source==='DESIGNATED'&&!c);
   if(a.endAt)kind='DESIGNATED_RETURN';
  }
  return {assignmentId:a.id,start:+a.startAt,end:a.endAt?.getTime()??null,kind};
 });
 return {signed,facts,order,r,original,custodies,assignments,drivers,drives};
}

export type DrawUse=Awaited<ReturnType<typeof verifiedDrawUse>>;

function legacyProof({signed,facts,order,r,original,custodies,assignments,drives}:DrawUse,asOf:Date){
 ensure(signed.ruleVersionId===blindBoxR4RuleVersion,409,'BLIND_BOX_R4_CONTRACT_REQUIRED','本操作仅适用于已签 R4 订单');
 const ledger=segmentLedger({effective:+signed.effectiveAt,total:facts.terms.totalMonths,kilometers:facts.kilometersPerMonth,
  asOf:+asOf,segments:[{id:r.id,months:r.segmentMonths,start:+r.startsAt,end:+r.endsAt,drives}]});
 return {ledger,custodies,order,signed,original,assignments};
}

export async function segmentProof(tx:Tx,id:string,asOf:Date,customer?:Scope){
 return legacyProof(await verifiedDrawUse(tx,id,asOf,customer),asOf);
}

export async function readSegmentLedger(tx:Tx,id:string,customer?:Scope){
 const at=new Date(),proof=await verifiedDrawUse(tx,id,at,customer);
 if(proof.signed.ruleVersionId===flexRule){
  const base=await flexAccount(tx,proof,at,!!customer);
  const {readExpiryNotices}=await import('./expiry-service');
  return {...base,expiryNotices:await readExpiryNotices(tx,proof,base.balance)};
 }
 const {ledger}=legacyProof(proof,at);
 return customer?{...ledger,segments:ledger.segments.map(({id,...row})=>row)}:{...ledger,orderId:id};
}
