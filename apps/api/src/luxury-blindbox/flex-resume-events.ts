import type {Prisma,LuxuryDrawResume,LuxuryBlindBoxCustody,LuxuryBlindBoxAllocation} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {receiptOf,type Head} from './flex-pause-events';
import {flexRule,flexMillis} from './flex-policy';
import {resumeProof,type ResumeBridge,type resumeLead} from './flex-resume-policy';
import {blindBoxReservationStore} from './reservations-store';
import type {StockVehicle} from './candidates';

type Tx=Prisma.TransactionClient;
type Event=Omit<LuxuryDrawResume,'id'|'eventHash'>;
export type Request={custodyId:string;pauseHash:string;receiptId:string;location:string;plannedAt:number;requestedAt:number;
 lead:ReturnType<typeof resumeLead>;totalLeftMs:number;expiresAt:number};
type Decision={receiver:string;returnLocation:string;allocationId:string;fallback:StockVehicle;segmentEndAt:number};
export type Info=Request&Partial<Decision>&{reason?:string};
type Payload=Info&{contractId:string;packageHash:string};
function checked(ok:unknown):asserts ok{
 ensure(ok,409,'DRAW_RESUME_CHANGED','恢复预约、配车或交还记录已变化，请重新核对');
}
function digest(e:Event){
 const {reservationId,orderId,customerId,appId,revision,actorType,actorId,action,priorHash,source,occurredAt}=e;
 return canonicalHash({kind:'R5_RESUME',reservationId,orderId,customerId,appId,revision,actorType,actorId,
  action,priorHash,source,occurredAt:+occurredAt});
}
export async function resumeLog(tx:Tx,head:Head){
 const rows=await tx.luxuryDrawResume.findMany({where:{reservationId:head.reservationId},orderBy:{revision:'asc'}});
 let last:LuxuryDrawResume|null=null;
 const byPause=new Map<string,LuxuryDrawResume>();
 for(const row of rows){
  const x=row.source as Payload;
  const prior=byPause.get(x.pauseHash);
  checked(row.revision===(last?.revision??0)+1&&row.priorHash===(last?.eventHash??null)&&
   (!last||last.occurredAt<=row.occurredAt)&&row.eventHash===digest(row)&&row.orderId===head.orderId&&
   head.appId===row.appId&&head.customerId===row.customerId&&head.contractId===x.contractId&&head.packageHash===x.packageHash&&
   (['REQUEST','WITHDRAW'].includes(row.action)?row.actorType==='CUSTOMER'&&row.actorId===head.customerId:row.actorType==='ADMIN'));
  if(row.action==='REQUEST'){
   checked((!prior||['CANCEL','WITHDRAW','DECLINE'].includes(prior.action))&&x.pauseHash&&x.receiptId&&x.custodyId&&
    +row.occurredAt===x.requestedAt&&x.plannedAt>=x.lead.from&&x.plannedAt<=x.lead.through&&x.requestedAt<x.plannedAt&&x.location);
  }else{
   checked(prior&&(row.action==='CANCEL'?prior.action==='APPROVE':prior.action==='REQUEST'));
   const previous=prior.source as Record<string,unknown>;
   for(const key of Object.keys(previous))checked(canonicalHash(previous[key])===canonicalHash((row.source as Record<string,unknown>)[key]??null));
   if(row.action==='APPROVE')checked(x.receiver&&x.returnLocation&&x.allocationId&&x.fallback&&x.segmentEndAt&&+row.occurredAt<=x.plannedAt);
   else checked(row.action==='WITHDRAW'||(['CANCEL','DECLINE'].includes(row.action)&&x.reason));
  }
  last=row;
  byPause.set(x.pauseHash,row);
 }
 return {last,byPause};
}

export async function appendResume(tx:Tx,head:Head,last:LuxuryDrawResume|null,actor:{actorId:string;actorType:'CUSTOMER'|'ADMIN'},
 action:'REQUEST'|'WITHDRAW'|'APPROVE'|'CANCEL'|'DECLINE',value:Info,at:Date){
 const {contractId,packageHash,...scope}=head;
 const row={...scope,...actor,action,occurredAt:at,revision:(last?.revision??0)+1,priorHash:last?.eventHash??null,
  source:{...value,packageHash,contractId} as unknown as Prisma.InputJsonObject};
 const saved=await tx.luxuryDrawResume.create({data:{...row,eventHash:digest(row as Event)}});
 await tx.order.update({where:{id:head.orderId},data:{revision:{increment:1}}});
 await audit(tx,actor.actorId,'DRAW_RESUME_'+action,'orders',head.orderId,
  {eventId:saved.id,revision:saved.revision,eventHash:saved.eventHash},actor.actorType);
 if(actor.actorType==='ADMIN'){
  const title=action==='APPROVE'?'恢复用车安排已确认':action==='DECLINE'?'请核对恢复申请':'本次恢复预约已取消';
  await notify(tx,head.customerId,title,'请在本单「订阅余额、续月与暂停」核对本次安排。','luxury-blind-box-resume',head.orderId);
 }
 return saved;
}

// Check the immutable booking and receipt directly. This also runs while
// rebuilding older handovers, so it must not call the live account projection.
export async function resumeEvidence(tx:Tx,a:LuxuryBlindBoxAllocation,prior:LuxuryBlindBoxCustody|null){
 const parsed=resumeProof.safeParse(a.readinessSnapshot);
 checked(parsed.success&&prior&&a.ruleVersionId===flexRule&&a.sourceKey==='resume:'+parsed.data.approvalHash);
 const proof=parsed.data;
 const {orderId,contractId,customerId,appId}=a;
 const head={orderId,contractId,customerId,appId,reservationId:proof.segmentReservationId,packageHash:proof.packageHash};
 const exchange=prior.returnKind==='EXCHANGE_RETURN'?
  await (await import('./designation-pause')).designatedReturn(tx,prior):null;
 const receipt=exchange?.receipt??receiptOf(prior);
 checked(prior.id===proof.custodyId&&prior.customerId===customerId&&prior.contractId===contractId&&
  prior.orderId===orderId&&prior.segmentReservationId===head.reservationId&&receipt.id===proof.receiptId);
 const pause=await tx.luxuryDrawPause.findUnique({where:{eventHash:proof.pauseHash}});
 const p=pause?.source as {custodyId?:string;receipt?:unknown}|undefined;
 checked(pause&&pause.reservationId===head.reservationId&&pause.orderId===orderId&&pause.customerId===customerId&&
  pause.appId===appId&&['RECEIVE','EXCUSE'].includes(pause.action)&&p?.custodyId===prior.id&&
  canonicalHash(p.receipt??null)===canonicalHash(receipt));
 const accepted=(await resumeLog(tx,head)).byPause.get(proof.pauseHash);
 checked(accepted?.action==='APPROVE'&&accepted.eventHash===proof.approvalHash&&a.status!=='CANCELLED');
 const x=accepted.source as Payload;
 checked(x.allocationId===a.id&&x.custodyId===prior.id&&x.receiptId===receipt.id&&x.requestedAt>=+pause.occurredAt&&
  x.lead.excused===(pause.action==='EXCUSE')&&x.plannedAt>=receipt.receivedAt+(x.lead.excused?0:7*flexMillis.day)&&
  x.plannedAt===+a.startsAt&&x.segmentEndAt===Math.min(x.expiresAt,x.plannedAt+x.totalLeftMs)&&
  proof.segmentEndAt===x.segmentEndAt&&+a.endsAt===Math.min(proof.segmentEndAt,+a.startsAt+flexMillis.period)&&
  proof.handoverLocation===x.location&&proof.receiver===x.receiver&&proof.returnLocation===x.returnLocation&&
  proof.scarce===x.lead.scarce&&canonicalHash(x.fallback!)===canonicalHash(proof.fallback)&&
  (a.status!=='READY'||a.currentVehicleId===proof.fallback.id));
 const reservation=await blindBoxReservationStore(tx).readReservation(head.reservationId);
 checked(reservation?.appId===appId&&reservation.customerId===customerId&&reservation.orderId===orderId&&
  reservation.status==='PROMOTED'&&reservation.ruleVersionId===flexRule&&reservation.packageHash===head.packageHash&&
  reservation.poolVersionId===a.poolVersionId&&canonicalHash(reservation.packageSnapshot.scope)===canonicalHash(a.poolSnapshot));
 const bridge:ResumeBridge={...(exchange?{designated:{vehicleId:exchange.head.vehicleId,receivedAt:receipt.receivedAt}}:{}),
  custodyId:prior.id,sourceKey:a.sourceKey,reservationId:reservation.id,from:+a.startsAt,until:+a.endsAt};
 return {proof,bridge,reservation,prior,receipt,exchange};
}

export function resumeArchive(resumed:Awaited<ReturnType<typeof resumeEvidence>>){
 checked(resumed.proof.position&&resumed.prior.returnedAt);
 return {position:resumed.proof.position,resume:{approvalHash:resumed.proof.approvalHash,allocationId:resumed.prior.allocationId,
  oldVin:resumed.exchange?.vin??resumed.prior.vin,receiptId:resumed.receipt.id,receivedAt:new Date(resumed.receipt.receivedAt).toISOString(),
  returnLocation:resumed.proof.returnLocation,receiver:resumed.proof.receiver}};
}

export async function signedResume(tx:Tx,a:LuxuryBlindBoxAllocation){
 const {custodyId}=resumeProof.parse(a.readinessSnapshot);
 const prior=await tx.luxuryBlindBoxCustody.findFirst({where:{id:custodyId,orderId:a.orderId}});
 return resumeEvidence(tx,a,prior);
}

export async function liveResume(tx:Tx,a:LuxuryBlindBoxAllocation,at:Date){
 const order=await tx.order.findUnique({where:{id:a.orderId},select:{status:true,currentAssignmentId:true}});
 checked(order?.status==='ACTIVE'&&!order.currentAssignmentId&&a.endsAt>at);
 const prior=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId:a.orderId},orderBy:{deliveredAt:'desc'}});
 return resumeEvidence(tx,a,prior);
}
