import type {Prisma,LuxuryDrawStay} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {Head} from './flex-pause-events';
import {rotationUseChargeFen} from './rotation-pricing';

type Tx=Prisma.TransactionClient;
type Event=Omit<LuxuryDrawStay,'id'|'eventHash'>;
export type StayInfo={custodyId:string;deliveryId:string;startsAt:number;endsAt:number;through:number;estimatedFen:number;
 requestedAt:number;reason?:string;offerId?:string};
type Payload=StayInfo&{contractId:string;packageHash:string};
function check(ok:unknown):asserts ok{
 ensure(ok,409,'DRAW_STAY_CHANGED','原车留用记录已更新，请刷新后重新核对');
}
function digest(e:Event){
 const {reservationId,orderId,customerId,appId,revision,actorType,actorId,action,priorHash,source,occurredAt}=e;
 return canonicalHash({kind:'R5_STAY',reservationId,orderId,customerId,appId,revision,actorType,actorId,
  action,priorHash,source,occurredAt:+occurredAt});
}
export async function stayLog(tx:Tx,head:Head){
 const rows=await tx.luxuryDrawStay.findMany({where:{reservationId:head.reservationId},orderBy:{revision:'asc'}});
 let last:LuxuryDrawStay|null=null;
 const byCar=new Map<string,LuxuryDrawStay>();
 for(const row of rows){
  const x=row.source as Payload;
  const prior=byCar.get(x.custodyId);
  check(row.revision===(last?.revision??0)+1&&row.priorHash===(last?.eventHash??null)&&
   (!last||last.occurredAt<=row.occurredAt)&&row.eventHash===digest(row)&&row.orderId===head.orderId&&
   head.appId===row.appId&&head.customerId===row.customerId&&head.contractId===x.contractId&&head.packageHash===x.packageHash&&
   (['REQUEST','WITHDRAW'].includes(row.action)?row.actorType==='CUSTOMER'&&row.actorId===head.customerId:row.actorType==='ADMIN'));
  if(row.action==='REQUEST'){
   check(prior?.action!=='REQUEST'&&x.custodyId&&x.deliveryId&&x.requestedAt===+row.occurredAt&&
    x.requestedAt<=x.startsAt&&x.startsAt<x.endsAt&&x.endsAt<=x.through&&x.estimatedFen===rotationUseChargeFen(x.endsAt-x.startsAt));
  }else{
   const {offerId,reason,...original}=x;
   check(prior?.action==='REQUEST'&&canonicalHash(original)===canonicalHash(prior.source)&&
    (row.action==='WITHDRAW'||row.action==='OFFER'&&offerId||row.action==='DECLINE'&&reason));
  }
  last=row;
  byCar.set(x.custodyId,row);
 }
 return {last,byCar};
}

export async function appendStay(tx:Tx,head:Head,last:LuxuryDrawStay|null,actor:{actorId:string;actorType:'CUSTOMER'|'ADMIN'},
 action:'REQUEST'|'WITHDRAW'|'DECLINE'|'OFFER',value:StayInfo,at:Date){
 const {contractId,packageHash,...scope}=head;
 const row={...scope,...actor,action,occurredAt:at,revision:(last?.revision??0)+1,priorHash:last?.eventHash??null,
  source:{...value,packageHash,contractId} as unknown as Prisma.InputJsonObject};
 const saved=await tx.luxuryDrawStay.create({data:{...row,eventHash:digest(row as Event)}});
 await tx.order.update({where:{id:head.orderId},data:{revision:{increment:1}}});
 await audit(tx,actor.actorId,'DRAW_STAY_'+action,'orders',head.orderId,
  {eventId:saved.id,revision:saved.revision,eventHash:saved.eventHash},actor.actorType);
 if(actor.actorType==='ADMIN'){
  const title=action==='OFFER'?'原车留用报价待确认':'留用安排有更新';
  await notify(tx,head.customerId,title,'请在本单「继续使用当前车辆」中核对结果。请按原交还安排用车，留用以各方签署生效为准。','luxury-blind-box-stay',head.orderId);
 }
 return saved;
}
