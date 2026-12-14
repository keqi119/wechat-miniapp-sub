import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {key} from '../common/data';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {blindBoxKind} from './reservations';
import {verifiedDrawUse} from './segment-source';
import {flexAccount} from './flex-account';
import {flexRule} from './flex-policy';
import {stayLog,appendStay,type StayInfo} from './flex-stay-events';
import {pauseLog} from './flex-pause-events';
import {createRetentionOffer} from './retention';
import {readEffectiveRotationDeadline} from './retention-policy';
import {rotationUseChargeFen} from './rotation-pricing';

type Tx=Prisma.TransactionClient;
type Scope={customerId:string;appId:string};
type Actor={customer:Scope}|{staff:{id:string;role:string}};
const gate=()=>process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';
const common=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
 idempotencyKey:key.trim().min(8)}).strict();
const request=z.discriminatedUnion('action',[
 common.extend({action:z.literal('REQUEST'),endsAt:z.number().int().positive().max(8e15)}),
 common.extend({action:z.literal('WITHDRAW')})]);
const decision=z.discriminatedUnion('action',[
 common.extend({action:z.literal('OFFER'),handoverLocation:z.string().trim().min(2).max(200).regex(/^[^{}【】\r\n]+$/)}),
 common.extend({action:z.literal('DECLINE'),reason:z.string().trim().min(1).max(320)})]);

async function view(tx:Tx,orderId:string,customer?:Scope){
 const at=new Date();
 const proof=await verifiedDrawUse(tx,orderId,at,customer);
 ensure(proof.signed.ruleVersionId===flexRule,409,'DRAW_STAY_EDITION','请按已签订阅版本办理');
 const pause=await pauseLog(tx,proof);
 const log=await stayLog(tx,pause.head);
 const {balance:b}=await flexAccount(tx,proof,at,true,pause);
 const c=proof.custodies.at(-1);
 const inUse=!!c&&!c.returnedAt&&proof.order.currentAssignmentId===c.assignmentId&&proof.order.status==='ACTIVE'&&b.state==='ACTIVE';
 const latest=c?log.byCar.get(c.id):null;
 const x=latest?.source as StayInfo|undefined;
 const deadline=c?+(await readEffectiveRotationDeadline(tx,c)):0;
 const through=c?+c.segmentEndAt:0;
 const live=c?await tx.luxuryBlindBoxRetention.findFirst({where:{orderId,custodyId:c.id,
  OR:[{status:'OFFERED',startsAt:{gte:at}},{status:{in:['AWAITING_SIGNATURE','REVIEW']}}]},
  orderBy:{createdAt:'desc'},select:{id:true,status:true,revision:true,endsAt:true,startsAt:true}}):null;
 const rotation=c?await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'rotation:'+c.id},
  select:{status:true,revision:true}}):null;
 const canUse=inUse&&+at<=deadline&&deadline<through&&(!rotation||['READY','CANCELLED'].includes(rotation.status));
 const pending=latest?.action==='REQUEST'&&x?.startsAt===deadline&&inUse;
 const state=!inUse?'UNAVAILABLE':live?live.status:pending?+at<=deadline?'REQUESTED':'EXPIRED':
  !canUse?deadline>+c!.rotationDueAt?'EFFECTIVE':'UNAVAILABLE':
  latest?.action==='DECLINE'&&x?.startsAt===deadline?'DECLINED':deadline>+c!.rotationDueAt?'EFFECTIVE':'AVAILABLE';
 const planned=pause.last?.action==='APPROVE'?(pause.last.source as {plannedAt:number}).plannedAt:null;
 const actions:string[]=[];
 if(gate()){
  if(customer){
   if(pending&&state==='REQUESTED')actions.push('WITHDRAW');
   else if(canUse&&!pending&&!live&&(!planned||planned>deadline))actions.push('REQUEST');
  }else if(pending&&state==='REQUESTED'){
   actions.push('DECLINE');
   if(canUse&&(!planned||planned>=x!.endsAt))actions.push('OFFER');
  }
 }
 const sourceHash=canonicalHash({head:pause.head,custody:c?.id??null,log:log.last?.eventHash??null,
  rotation,pause:pause.last?.eventHash??null,deadline,through,state,live});
 const endsAt=live?+live.endsAt:pending?x!.endsAt:null;
 const startsAt=live?+live.startsAt:deadline;
 const data={state,actions,sourceHash,revision:log.last?.revision??0,enabled:gate(),
  ...(customer?{}:{orderId,custodyId:c?.id,vin:c?.vin}),
  asOf:+at,startsAt,through,endsAt,expiresAt:b.expiresAt,dailyFen:99900,
  requestThrough:planned?Math.min(planned,through):through,
  reason:state==='DECLINED'?x!.reason:'',offerId:live?.id??null,
  requestedAt:pending?x!.requestedAt:null,estimatedFen:endsAt?rotationUseChargeFen(endsAt-startsAt):null};
 return {data,log,c,latest,x,head:pause.head,at};
}
export async function readStay(tx:Tx,orderId:string,customer?:Scope){
 return (await view(tx,orderId,customer)).data;
}

export async function changeStay(tx:Tx,orderId:string,actor:Actor,raw:unknown){
 ensure(gate(),503,'BLIND_BOX_TRANSACTIONS_DISABLED','抽卡订阅办理暂未开放');
 const staff='staff' in actor;
 const input=staff?decision.parse(raw):request.parse(raw);
 const customer=staff?undefined:actor.customer;
 const actorId=staff?actor.staff.id:actor.customer.customerId;
 const actorType=staff?'ADMIN':'CUSTOMER';
 const order=await tx.order.findFirst({where:{id:orderId,businessKind:blindBoxKind,originAppId:luxuryAppId,
  ...(customer?{customerId:customer.customerId}:{})},select:{id:true}});
 ensure(order&&(!customer||customer.appId===luxuryAppId),404,'NOT_FOUND','未找到本订单');
 await lockOrder(tx,orderId);
 return archiveCommand(tx,{id:actorId,role:actorType},'flex-stay:'+orderId,'B04_STAY_'+input.action,input,async()=>{
  const {data,log,c,latest,x,head,at}=await view(tx,orderId,customer);
  ensure(data.revision===input.revision,409,'REVISION_CONFLICT','留用申请已更新，请重新读取');
  ensure(data.sourceHash===input.sourceHash,409,'DRAW_STAY_CHANGED','车辆或安排已更新，请重新核对');
  ensure(c&&data.actions.includes(input.action),409,'DRAW_STAY_STATE','请核对当期车辆、留用及交还安排');
  let payload:StayInfo;
  if(input.action==='REQUEST'){
   ensure(data.startsAt<input.endsAt&&input.endsAt<=data.requestThrough,409,'DRAW_STAY_TIME','结束时间须晚于轮换截止，且在本次剩余使用范围内');
   payload={custodyId:c.id,deliveryId:c.deliveryHandoverId,requestedAt:+at,startsAt:data.startsAt,endsAt:input.endsAt,
    through:data.through,estimatedFen:rotationUseChargeFen(input.endsAt-data.startsAt)};
  }else{
   ensure(latest?.action==='REQUEST'&&x&&x.deliveryId===c.deliveryHandoverId,409,'DRAW_STAY_CHANGED');
   payload=x;
   if(input.action==='DECLINE')payload={...x,reason:input.reason};
   if(input.action==='OFFER'&&staff){
    const offer=await createRetentionOffer(tx,orderId,{custodyId:c.id,startsAt:new Date(x.startsAt).toISOString(),
     endsAt:new Date(x.endsAt).toISOString(),handoverLocation:input.handoverLocation,idempotencyKey:'stay-'+latest.eventHash.slice(0,32)},
     actor.staff,at,latest.eventHash);
    ensure(offer.status==='OFFERED',409,'DRAW_STAY_CHANGED');
    payload={...x,offerId:offer.id};
   }
  }
  await appendStay(tx,head,log.last,{actorId,actorType},input.action,payload,at);
  return readStay(tx,orderId,customer);
 });
}
