import type {LuxuryDrawPause,LuxuryBlindBoxCustody,Prisma} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {flexMillis,flexRule,type FlexEvent} from './flex-policy';
import {pausedEvent,type Plan,type Proposal,type ReturnProof} from './flex-pause-policy';
import type {DrawUse} from './segment-source';

type Tx=Prisma.TransactionClient;
export type Head={orderId:string;reservationId:string;customerId:string;appId:string;contractId:string;packageHash:string};
type Stage='REQUEST'|'APPROVE'|'DECLINE'|'WITHDRAW'|'EXCUSE'|'RECEIVE';
type Snapshot=Partial<Plan>&{contractId:string;packageHash:string;proofHash?:string;reason?:string;
 cause?:'SUPPLIER'|'REFUSED_RETURN';evidence?:unknown;receipt?:ReturnProof;custodyId?:string};
type Row=Omit<LuxuryDrawPause,'id'|'eventHash'>;
function ok(valid:unknown):asserts valid{
 ensure(valid,409,'DRAW_PAUSE_CHANGED','暂停申请或实车交还记录有变化，请重新核对');
}
export function pauseHead({signed,r}:DrawUse):Head{
 const {orderId,contractId,customerId,appId,packageHash}=signed;
 ok(r.ruleVersionId===flexRule&&signed.ruleVersionId===flexRule&&packageHash===r.packageHash);
 return {orderId,reservationId:r.id,contractId,customerId,appId,packageHash};
}
function digest(row:Row){
 const {reservationId,orderId,customerId,appId,revision,actorType,actorId,action,priorHash,source,occurredAt}=row;
 return canonicalHash({reservationId,orderId,customerId,appId,revision,actorType,actorId,action,priorHash,source,occurredAt:+occurredAt});
}
function receiptOf(c:LuxuryBlindBoxCustody){
 ok(c.returnKind==='SEGMENT_RETURN'&&c.receiptEventId&&c.returnHandoverId&&c.returnedAt);
 return {id:c.receiptEventId,receivedAt:+c.returnedAt,proof:c.returnHandoverId};
}
export function derivePauses(head:Head,rows:LuxuryDrawPause[],cars:LuxuryBlindBoxCustody[],
 designated=new Map<string,ReturnProof>()){
 let previous:LuxuryDrawPause|null=null,request:Proposal|null=null,plan:Plan|null=null;
 const events:FlexEvent[]=[];
 let arranged:Plan|null=null;
 for(const [index,row] of rows.entries()){
  const x=row.source as Snapshot;
  ok(row.revision===index+1&&row.priorHash===(previous?.eventHash??null)&&
   (!previous||previous.occurredAt<=row.occurredAt)&&row.eventHash===digest(row)&&
   row.orderId===head.orderId&&row.appId===head.appId&&row.reservationId===head.reservationId&&row.customerId===head.customerId&&
   x.contractId===head.contractId&&x.packageHash===head.packageHash&&
   (['REQUEST','WITHDRAW'].includes(row.action)?row.actorType==='CUSTOMER'&&row.actorId===head.customerId:row.actorType==='ADMIN'));
  if(row.action==='REQUEST'){
   ok(!request&&x.requestedAt===+row.occurredAt&&x.plannedAt&&x.plannedAt-x.requestedAt>=72*flexMillis.hour);
   request={requestedAt:x.requestedAt,plannedAt:x.plannedAt};
  }else if(row.action==='APPROVE'){
   ok(request&&!plan&&x.location&&x.receiver&&x.approvedAt===+row.occurredAt&&x.approvedAt<=request.plannedAt);
   plan={...request,location:x.location,receiver:x.receiver,approvedAt:x.approvedAt};
  }else if(row.action==='DECLINE'||row.action==='WITHDRAW'){
   ok(request&&!plan);
   request=null;
  }else{
   const c=cars.find(c=>c.id===x.custodyId);
   const actual=c?.returnKind==='EXCHANGE_RETURN'?designated.get(c.id):c&&receiptOf(c);
   ok(c&&actual&&c.contractId===head.contractId&&c.segmentReservationId===head.reservationId&&
    x.receipt&&canonicalHash(actual)===canonicalHash(x.receipt)&&x.receipt.receivedAt<=+row.occurredAt);
   if(row.action==='RECEIVE'){
    const paused=plan&&pausedEvent(plan,x.receipt);
    ok(paused);events.push(paused);arranged=plan;
   }else{
    ok(row.action==='EXCUSE'&&x.reason&&(x.cause==='SUPPLIER'||x.cause==='REFUSED_RETURN')&&Array.isArray(x.evidence)&&x.evidence.length);
    arranged=null;events.push({kind:'EXCUSED',at:x.receipt.receivedAt,reason:x.cause,approval:x.receipt.id});
   }
   request=null;plan=null;
  }
  previous=row;
 }
 return {last:previous,request,plan,arranged,events};
}

export async function pauseLog(tx:Tx,p:DrawUse){
 const head=pauseHead(p);
 const rows=await tx.luxuryDrawPause.findMany({where:{reservationId:head.reservationId},orderBy:{revision:'asc'}});
 const designated=new Map<string,ReturnProof>();
 for(const row of rows){
  if(!['RECEIVE','EXCUSE'].includes(row.action))continue;
  const c=p.custodies.find(c=>c.id===(row.source as Snapshot).custodyId);
  if(c?.returnKind==='EXCHANGE_RETURN'){
   const {designatedReturn}=await import('./designation-pause');
   designated.set(c.id,(await designatedReturn(tx,c)).receipt);
  }
 }
 return {head,...derivePauses(head,rows,p.custodies,designated)};
}

export async function appendPause(tx:Tx,head:Head,last:LuxuryDrawPause|null,actor:{actorId:string;actorType:'CUSTOMER'|'ADMIN'},
 action:Stage,payload:Omit<Snapshot,'contractId'|'packageHash'>,at:Date){
 const {contractId,packageHash,...scope}=head;
 const row={...scope,...actor,action,source:{...payload,contractId,packageHash} as Prisma.InputJsonObject,
  revision:(last?.revision??0)+1,priorHash:last?.eventHash??null,occurredAt:at};
 const saved=await tx.luxuryDrawPause.create({data:{...row,eventHash:digest(row as Row)}});
 await tx.order.update({where:{id:head.orderId},data:{revision:{increment:1}}});
 await audit(tx,actor.actorId,'DRAW_PAUSE_'+action,'orders',head.orderId,
  {eventId:saved.id,revision:saved.revision,eventHash:saved.eventHash},actor.actorType);
 if(actor.actorType==='ADMIN'){
  const title={APPROVE:'暂停交还安排已确认',DECLINE:'请核对暂停申请',RECEIVE:'车辆已收回，订阅已暂停',EXCUSE:'车辆交还原因已核对'}[action as 'APPROVE'|'DECLINE'|'RECEIVE'|'EXCUSE'];
  await notify(tx,head.customerId,title,'在本单「服务月与里程」中查看交还安排及剩余时长。','luxury-blind-box-pause',head.orderId);
 }
 return saved;
}

// A pickup is received even if the requested time or minimum duration was
// missed. Such a return stays reviewable. It cannot manufacture a paid month.
export async function recordPauseReceipt(tx:Tx,c:LuxuryBlindBoxCustody,actorId:string,now:Date,
 alternate?:{receipt:ReturnProof;endsAt:number}){
 const last=await tx.luxuryDrawPause.findFirst({where:{reservationId:c.segmentReservationId},orderBy:{revision:'desc'}});
 if(last?.action!=='APPROVE')return;
 const receipt=alternate?.receipt??receiptOf(c),x=last.source as Snapshot;
 const request=await tx.luxuryDrawPause.findUniqueOrThrow({where:{eventHash:last.priorHash!}});
 const planned=(request.source as Snapshot).plannedAt;
 if(!planned||receipt.receivedAt<planned)return;
 const head={orderId:c.orderId,customerId:c.customerId,reservationId:c.segmentReservationId,
  contractId:c.contractId,appId:last.appId,packageHash:x.packageHash};
 const before=await tx.luxuryDrawPause.findFirst({where:{reservationId:c.segmentReservationId,action:{in:['RECEIVE','EXCUSE']}},
  orderBy:{revision:'desc'}});
 const previous=before?(before.source as Snapshot).receipt?.receivedAt:null;
 const legs=await tx.vehicleAssignment.findMany({where:{orderId:c.orderId},select:{startAt:true,endAt:true}});
 const continuous=legs.reduce((ms,a)=>ms+(a.endAt&&+a.startAt>=(previous??0)?+a.endAt-+a.startAt:0),0);
 if(continuous<flexMillis.period||receipt.receivedAt>=(alternate?.endsAt??+c.segmentEndAt))return;
 return appendPause(tx,head,last,{actorId,actorType:'ADMIN'},'RECEIVE',{receipt,custodyId:c.id},now);
}
export function lastReason(row:LuxuryDrawPause|null){
 return row?.action==='DECLINE'?(row.source as Snapshot).reason??'':'';
}
export {receiptOf};
