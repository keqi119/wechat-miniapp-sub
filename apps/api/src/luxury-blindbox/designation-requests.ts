import {z} from 'zod';
import type {LuxuryBlindBoxDesignation,LuxuryBlindBoxDesignationOffer,Prisma} from '@prisma/client';
import {audit,key} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {DAY_MS} from '../luxury-scenarios/pricing-types';
import {initialId} from './initial-input';
import {designatedOptionsQuery,readDesignatedAvailability} from './designated-preview';
import {offerSummary,verifiedOffer} from './designation-offer-state';
import {expireOrderOffer,releaseHeldOffer} from './designation-offer-release';
import {offersAtDecision} from './designation-decision-offer';
import {designationSubtotal} from './designated-price';
import {designationLimits} from './flex-designation';
import {flexRule} from './flex-policy';
import {requireSignedDraw} from './r4-contract';

type Tx=Prisma.TransactionClient;
type Availability=Awaited<ReturnType<typeof readDesignatedAvailability>>;
type Actor={customerId:string;appId:string};
const line=(length:number)=>z.string().trim().min(1).max(length).refine(s=>!/[\x00-\x1f\x7f]/.test(s));
export const designationQuery=designatedOptionsQuery.extend({custodyId:initialId});
export const designationInput=designationQuery.extend({
 days:z.number().int().min(3).max(14),modelId:initialId,availabilityHash:z.string().regex(/^[a-f0-9]{64}$/),
 outboundLocation:line(160),returnLocation:line(160),idempotencyKey:key.trim().refine(s=>!s.includes('\0')),
});
export const cancelInput=z.object({revision:z.number().int().nonnegative().max(2147483647)}).strict();
export const declineInput=cancelInput.extend({reason:line(240)});
type Command=z.infer<typeof designationInput>;

export function customerOptions(a:Availability){
 const pool=new Set(a.source.scope.flatMap(g=>g.years.map(y=>y.modelId)));
 const items=a.bound.map(({model,availabilityHash,returnPlan})=>({
  modelId:model.modelId,label:model.label,year:model.year,availabilityHash,fromOriginalPool:pool.has(model.modelId),returnKind:returnPlan.kind,
 }));
 return {...a.common,days:a.window.days,...designationSubtotal(a.window.days),items};
}

export function pickDesignation(a:Availability,input:Command){
 const options=customerOptions(a);
 const match=options.items.find(m=>m.modelId===input.modelId&&m.availabilityHash===input.availabilityHash);
 ensure(match&&options.custodyId===input.custodyId&&options.days===input.days&&options.startsAt===input.startsAt.toISOString(),
  409,'BLIND_BOX_DESIGNATED_STOCK_CHANGED','换出或返程车源已变化，请重新查询档期再选择车型');
 return {kind:'R4_DESIGNATION_REQUEST',orderId:options.orderId,custodyId:options.custodyId,
  contractId:a.source.contractId,segmentId:a.source.segmentId,packageHash:a.source.packageHash,...match,
  startsAt:options.startsAt,endsAt:options.endsAt,days:input.days,outboundLocation:input.outboundLocation,
  returnLocation:input.returnLocation,...designationSubtotal(input.days)};
}

export function publicState(row:Pick<LuxuryBlindBoxDesignation,'status'|'startsAt'>,now:Date){
 return row.status==='REQUESTED'&&row.startsAt<=now?'EXPIRED':row.status;
}

export function verifiedRequest(row:LuxuryBlindBoxDesignation){
 const s=row.source as ReturnType<typeof pickDesignation>;
 ensure(s?.kind==='R4_DESIGNATION_REQUEST'&&s.orderId===row.orderId&&s.contractId===row.contractId&&s.custodyId===row.custodyId&&
  s.modelId===row.modelId&&s.startsAt===row.startsAt.toISOString()&&s.endsAt===row.endsAt.toISOString()&&
  +row.endsAt-+row.startsAt===s.days*DAY_MS&&row.sourceHash===canonicalHash(s),
  409,'BLIND_BOX_DESIGNATION_CHANGED','申请记录有变化，请联系客服核对');
 return s;
}

// LBDO_values_check: only HELD or CONFIRMED has no release time, and the
// open-order index permits at most one. IDs and worker clocks are not a
// release sequence. Prefer the live reservation, then the latest closure.
export const lastOffer={offers:{take:1,orderBy:[
 {releasedAt:{sort:'desc',nulls:'first'}},{revision:'desc'},{createdAt:'desc'},{id:'desc'},
]}} satisfies Prisma.LuxuryBlindBoxDesignationInclude;
export function verifyRequestOffer(row:LuxuryBlindBoxDesignation,selected?:LuxuryBlindBoxDesignationOffer){
 const s=verifiedRequest(row);
 if(selected){
  const source=verifiedOffer(selected);
  ensure(selected.designationId===row.id&&source.requestSourceHash===row.sourceHash&&source.appId===row.appId&&
   source.contractId===row.contractId&&source.customerId===row.customerId&&source.orderId===row.orderId&&source.custodyId===row.custodyId&&
   source.target.modelId===row.modelId&&source.quote.chargeDays===s.days&&source.quote.designatedFeeFen===s.designatedFeeFen&&
   source.quote.serviceFeeFen===s.serviceFeeFen&&+selected.startsAt===+row.startsAt&&+selected.endsAt===+row.endsAt,
   409,'BLIND_BOX_OFFER_CHANGED','预留与申请不一致，请联系客服');
 }
 return s;
}
export function requestView(row:LuxuryBlindBoxDesignation&{offers?:LuxuryBlindBoxDesignationOffer[]},now:Date,selected=row.offers?.[0]){
 const s=verifyRequestOffer(row,selected);
 const offer=selected?offerSummary(selected,now):null;
 return {id:row.id,orderId:row.orderId,custodyId:row.custodyId,revision:row.revision,status:publicState(row,now),
  modelId:s.modelId,label:s.label,year:s.year,days:s.days,fromOriginalPool:s.fromOriginalPool,returnKind:s.returnKind,
  outboundLocation:s.outboundLocation,returnLocation:s.returnLocation,startsAt:s.startsAt,endsAt:s.endsAt,
  dailyFen:s.dailyFen,designatedFeeFen:s.designatedFeeFen,serviceFeeFen:s.serviceFeeFen,subtotalFen:s.subtotalFen,
  createdAt:row.createdAt,closedAt:row.closedAt,reason:row.closeReason,canPay:false,locked:offer?.status==='HELD'||offer?.status==='CONFIRMED',...(offer?{offer}:{})};
}

export async function listDesignations(tx:Tx,orderId:string,now:Date){
 const signed=await requireSignedDraw(tx,orderId);
 const scope={orderId,customerId:signed.customerId,appId:signed.appId,contractId:signed.contractId};
 const rows=await tx.luxuryBlindBoxDesignation.findMany({where:scope,include:lastOffer,orderBy:[{createdAt:'desc'},{id:'desc'}]});
 const reviews=await tx.luxuryBlindBoxDesignationCheckout.findMany({
  where:{orderId,customerId:signed.customerId,appId:signed.appId,status:'REVIEW',payment:{reconciliationRequired:true}},
  select:{offer:{select:{designationId:true}}}});
 const flagged=new Set(reviews.map(r=>r.offer.designationId));
 const received=await tx.luxuryBlindBoxDesignationCheckout.findMany({where:{orderId,customerId:signed.customerId,appId:signed.appId,
  bill:{payments:{some:{status:'SUCCEEDED'}}}},select:{offer:{select:{designationId:true}},status:true,
   transfers:{where:{handover:{status:{not:'SUPERSEDED'}}},select:{leg:true,handover:{select:{status:true,id:true,revision:true,actualAt:true}}}},bill:{select:{
   payments:{where:{status:'SUCCEEDED'},select:{reconciliationRequired:true}}}},settlements:{orderBy:{createdAt:'desc'},take:1,select:{kind:true}}}});
 const paid=new Map<string,string>();
 const transfers=new Map<string,{transferStage:string;handovers:{id:string;leg:string;revision:number;status:string;actualAt:Date|null}[]}>();
 for(const r of received){
  const id=r.offer.designationId;
  if(r.status==='CONFIRMED'&&r.transfers.length){
   const delivery=r.transfers.find(t=>t.leg==='DESIGNATED_DELIVERY')?.handover;
   const transferStage=r.transfers.some(t=>t.leg==='DESIGNATED_RETURN')?'RETURN_DUE':
    delivery?.status==='COMPLETED'?'IN_USE':delivery?.status??'ORIGINAL_RETURNED';
   const handovers=r.transfers.map(t=>({...t.handover,leg:t.leg}));
   transfers.set(id,{transferStage,handovers});
  }
  if(r.bill.payments.some(p=>p.reconciliationRequired))flagged.add(id);
  if(!paid.has(id)||r.settlements.length)paid.set(id,r.settlements[0]?.kind??'PAID');
 }
 const recovered=transfers.size?await tx.luxuryBlindBoxAllocation.findMany({where:{...scope,sourceKey:{in:rows
  .filter(r=>transfers.has(r.id)).map(r=>'recovery:'+r.custodyId)},status:{in:['READY','DRAWN','CONFIRMED']}},
  select:{id:true,sourceKey:true,status:true}}):[];
 const recoveries=new Map(recovered.map(r=>[r.sourceKey,{id:r.id,status:r.status}]));
 const paused=new Set<string>();
 if(signed.ruleVersionId===flexRule&&rows.some(r=>r.status==='CLOSED'&&transfers.has(r.id))){
  const events=await tx.luxuryDrawPause.findMany({where:{orderId,customerId:signed.customerId,appId:signed.appId,
   action:{in:['RECEIVE','EXCUSE']}},select:{source:true}});
  for(const row of events){
   const fact=row.source as {custodyId?:string;contractId?:string;receipt?:{proof?:string}};
   if(fact.contractId===signed.contractId&&fact.custodyId&&fact.receipt?.proof)paused.add(fact.custodyId+':'+fact.receipt.proof);
  }
 }
 const scheduled=new Map<string,number>();
 const lastPause=signed.ruleVersionId===flexRule&&transfers.size?await tx.luxuryDrawPause.findFirst({
  where:{orderId,customerId:signed.customerId,appId:signed.appId},orderBy:{revision:'desc'},select:{action:true,source:true}}):null;
 if(lastPause?.action==='APPROVE'){
  const plan=lastPause.source as {contractId:string;plannedAt:number};
  for(const r of rows){
   const transfer=transfers.get(r.id);
   if(r.status==='CONFIRMED'&&transfer?.transferStage==='IN_USE'&&plan.contractId===r.contractId&&plan.plannedAt<=+r.endsAt){
    recoveries.delete('recovery:'+r.custodyId);
    scheduled.set(r.id,plan.plannedAt);
   }
  }
 }
 const decisions=await offersAtDecision(tx,rows);
 const items=rows.map(r=>({...requestView(r,now,decisions.get(r.id)),...(scheduled.has(r.id)?{pauseAt:scheduled.get(r.id)}:{}),...(flagged.has(r.id)?{paymentReview:true}:{}),
  ...(paid.has(r.id)?{settlement:paid.get(r.id)}:{}),...transfers.get(r.id),
  ...(transfers.has(r.id)&&recoveries.has('recovery:'+r.custodyId)?{
   recovery:recoveries.get('recovery:'+r.custodyId),...(r.status==='CLOSED'?{transferStage:'RESTORED'}:{})}:
   r.status==='CLOSED'&&transfers.has(r.id)?{transferStage:paused.has(r.custodyId+':'+transfers.get(r.id)!.handovers.find(h=>h.leg==='DESIGNATED_RETURN')?.id)?'PAUSED':'RETURNED'}:{})}));
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{orderId,customerId:signed.customerId,contractId:signed.contractId,
  returnedAt:null,assignment:{status:'ACTIVE',endAt:null},allocation:{status:'CONFIRMED',appId:signed.appId}},
  select:{id:true,segmentEndAt:true,rotationDueAt:true,reservation:{select:{packageSnapshot:true}},
   assignment:{select:{order:{select:{status:true,currentAssignmentId:true}},id:true}}}});
 const base={orderId,checkedAt:now.toISOString(),items,...(signed.ruleVersionId===flexRule?{ruleVersionId:flexRule}:{})};
 const blocked=(message:string)=>({...base,current:null,message});
 const currentExchange=items.find(r=>r.status==='CONFIRMED');
 if(currentExchange){
  const stage=currentExchange.transferStage;
  if('recovery' in currentExchange&&currentExchange.recovery)return blocked(stage==='RETURN_DUE'?'指定车已收回，请查看返程安排。':'返程配车单已备好，请按约定归还指定车。');
  if(scheduled.has(currentExchange.id))return blocked('已安排直接交还指定车。实际收车后暂停计时，无需另接返程车。');
  return blocked(stage==='RETURN_DUE'?'指定车已收回，请按约定办理返程。':
   stage==='IN_USE'?'指定车使用中，请按约定时间和地点归还。':
   stage==='PUBLISHED'?'请核对指定车的交付凭据。':stage?'本次换车正在交接，请查看交接记录。':'已预付指定换车，请按约定时间和地点交接。');
 }
 if(items.some(r=>r.status==='REQUESTED'))return blocked(items.some(i=>i.locked)?'两程安排及费用已更新，预留期间可免费撤回。':'已有申请待处理，撤回后可重新选择。');
 if(!custody&&items[0]?.transferStage==='PAUSED')
  return blocked('上次交还指定车后已办理暂停。恢复用车后可以再次申请指定换车。');
 if(!custody||custody.assignment.order.status!=='ACTIVE'||custody.assignment.order.currentAssignmentId!==custody.assignment.id)
  return blocked('实际交付并开始用车后可申请指定换车。');
 const snapshot=custody.reservation.packageSnapshot as {designatedScope?:unknown[]};
 if(!snapshot?.designatedScope?.length)return blocked('本次签约套餐未开放指定车型。');
 const rotation=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'rotation:'+custody.id},select:{status:true}});
 if(rotation&&rotation.status!=='CANCELLED')return blocked('已有轮换安排，请先完成本次交接。');
 if(await tx.luxuryBlindBoxRetention.findFirst({where:{custodyId:custody.id,status:{in:['REVIEW','AWAITING_SIGNATURE','EFFECTIVE']}}}))
  return blocked('原车留用办理中或已确认，请先核对留用和交还安排。');
 const limits=signed.ruleVersionId===flexRule?await designationLimits(tx,orderId,custody.id,now):custody;
 if(!limits)return blocked('请先核对已付时长和交还安排。');
 const latest=Math.min(+custody.rotationDueAt,+limits.segmentEndAt-3*DAY_MS);
 if(latest<=+now)return blocked('当前档期已无法安排至少 3 个完整用车日，请核对用车段及轮换时间。');
 if(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED!=='true')return blocked('暂未开放指定换车申请。');
 return {...base,current:{custodyId:custody.id,...('paidUntil' in limits?{paidUntil:limits.paidUntil.toISOString()}:{}),latestStartAt:new Date(latest).toISOString(),
  segmentEndAt:limits.segmentEndAt.toISOString(),rotationDueAt:custody.rotationDueAt.toISOString()},message:''};
}

// The order lock is acquired by the calling command. No assignment, hold or bill is created here.
export async function submitDesignation(tx:Tx,orderId:string,actor:Actor,input:Command,now:Date){
 const {customerId,appId}=actor;
 const requestHash=canonicalHash({orderId,customerId,appId,...input,startsAt:input.startsAt.toISOString()});
 const existing=await tx.luxuryBlindBoxDesignation.findUnique({include:lastOffer,where:{customerId_appId_idempotencyKey:{
  customerId,appId,idempotencyKey:input.idempotencyKey}}});
 if(existing){
  ensure(existing.orderId===orderId&&existing.requestHash===requestHash,409,'IDEMPOTENCY_MISMATCH','申请内容已变化，请核对原申请');
  return requestView(existing,now,(await offersAtDecision(tx,[existing])).get(existing.id));
 }
 await expireOrderOffer(tx,orderId,now);
 const state=await listDesignations(tx,orderId,now);
 ensure(state.current?.custodyId===input.custodyId,409,'BLIND_BOX_DESIGNATION_BLOCKED',state.message||'当前用车信息已变更，请刷新');
 ensure(input.startsAt>now,409,'BLIND_BOX_DESIGNATED_WINDOW','请选择未来的换出时间');
 const a=await readDesignatedAvailability(tx,orderId,input.custodyId,input,now);
 const source=pickDesignation(a,input);
 await tx.luxuryBlindBoxDesignation.updateMany({where:{orderId,status:'REQUESTED',startsAt:{lte:now}},
  data:{status:'EXPIRED',revision:{increment:1},closedAt:now,closedBy:'SYSTEM',closeReason:'申请已过换出时间'}});
 const row=await tx.luxuryBlindBoxDesignation.create({data:{orderId,customerId,appId,custodyId:input.custodyId,
  contractId:a.source.contractId,modelId:input.modelId,startsAt:input.startsAt,endsAt:new Date(source.endsAt),createdAt:now,
  source,sourceHash:canonicalHash(source),requestHash,idempotencyKey:input.idempotencyKey}});
 await audit(tx,customerId,'BLIND_BOX_DESIGNATION_REQUEST','luxury-blind-box-designation',row.id,
  {orderId,sourceHash:row.sourceHash},'CUSTOMER');
 return requestView(row,now);
}

export async function decideDesignation(tx:Tx,orderId:string,id:string,decision:
 {action:'CANCELLED';actor:Actor;revision:number}|{action:'DECLINED';staffId:string;revision:number;reason:string},now:Date){
 const customer=decision.action==='CANCELLED';
 const row=await tx.luxuryBlindBoxDesignation.findFirst({include:lastOffer,where:{id,orderId,...(customer?{customerId:decision.actor.customerId,appId:decision.actor.appId}:{})}});
 ensure(row,404,'NOT_FOUND','未找到本单换车申请');
 verifiedRequest(row);
 const reason=customer?'客户已撤回':decision.reason;
 const actorId=customer?decision.actor.customerId:decision.staffId;
 if(row.status===decision.action&&row.closedBy===actorId&&row.closeReason===reason&&row.revision===decision.revision+1)
  return requestView(row,now,(await offersAtDecision(tx,[row])).get(row.id));
 ensure(publicState(row,now)==='REQUESTED'&&row.revision===decision.revision,409,'BLIND_BOX_DESIGNATION_CHANGED','申请状态已更新，请刷新查看');
 const held=row.offers.find(o=>o.status==='HELD');
 const released=held?await releaseHeldOffer(tx,held,now,actorId,reason,customer?'CUSTOMER':'ADMIN'):undefined;
 const updated=await tx.luxuryBlindBoxDesignation.update({include:lastOffer,where:{id,revision:decision.revision,status:'REQUESTED'},
  data:{status:decision.action,closedAt:now,closedBy:actorId,closeReason:reason,revision:{increment:1}}});
 await audit(tx,actorId,'BLIND_BOX_DESIGNATION_'+decision.action,'luxury-blind-box-designation',id,
  {orderId,revision:updated.revision},customer?'CUSTOMER':'ADMIN');
 return requestView(updated,now,released);
}
