import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {blindBoxKind} from './reservations';
import {verifiedDrawUse} from './segment-source';
import {flexAccount} from './flex-account';
import {pauseLog,lastReason,appendPause,receiptOf} from './flex-pause-events';
import {flexPauseBody,pauseWindow,proposal,pausePlan} from './flex-pause-policy';

type Tx=Prisma.TransactionClient;
type Scope={customerId:string;appId:string};
type Actor={customer:Scope}|{staffId:string};
const gate=()=>process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';
async function view(tx:Tx,orderId:string,customer?:Scope){
 const at=new Date();
 const proof=await verifiedDrawUse(tx,orderId,at,customer);
 const log=await pauseLog(tx,proof);
 const {balance:b}=await flexAccount(tx,proof,at,!!customer,log);
 const {order,custodies}=proof;
 const latest=custodies.at(-1);
 const {head,last,request,plan}=log;
 const active=b.state==='ACTIVE'&&order.status==='ACTIVE'&&!!order.currentAssignmentId;
 const held=b.state==='PAUSED';
 const exchangeReturn=b.state==='RETURNED'&&latest?.returnKind==='EXCHANGE_RETURN'&&!order.currentAssignmentId&&
  proof.drives.at(-1)?.kind==='DESIGNATED_RETURN'?proof.assignments.at(-1)?.returnHandoverId:null;
 const returned=b.state==='RETURNED'&&(latest?.returnKind==='SEGMENT_RETURN'||!!exchangeReturn&&!customer);
 const current=active&&!!latest&&(b.designatedDueAt!==null||!latest.returnedAt&&latest.assignmentId===order.currentAssignmentId);
 const window=active?pauseWindow(b):null;
 const due=b.designatedDueAt??b.retainedUntil??b.rotationAt;
 const state=held?'PAUSED':returned?'REVIEW':!active?'UNAVAILABLE':plan?'APPROVED':request?'REQUESTED':
  last?.action==='DECLINE'?'DECLINED':last?.action==='WITHDRAW'?'WITHDRAWN':'NONE';
 const actions:string[]=[];
 if(gate()){
  if(active&&request&&!plan){
   if(customer)actions.push('WITHDRAW');
   else{
    if(+at<=request.plannedAt)actions.push('APPROVE');
    actions.push('DECLINE');
   }
  }else if(customer&&active&&!request&&window)actions.push('REQUEST');
  if(!customer&&returned&&b.totalLeftMs>0)actions.push('EXCUSE');
 }
 const sourceHash=canonicalHash({head,first:b.firstAt,valid:b.expiresAt,paid:b.paidMonths,state,
  current:order.currentAssignmentId,revision:order.revision,approval:last?.eventHash??null,
  returned:exchangeReturn??latest?.receiptEventId??null,rotation:current?due:null});
 const arranged=held?log.arranged:plan;
 const data={...(customer?{}:{orderId}),state,revision:last?.revision??0,sourceHash,actions,enabled:gate(),asOf:+at,
  window:request?null:window,requestedAt:(arranged??request)?.requestedAt??null,plannedAt:(arranged??request)?.plannedAt??null,
  location:arranged?.location??'',receiver:arranged?.receiver??'',approvedAt:arranged?.approvedAt??null,
  effectiveAt:held?log.events.at(-1)!.at:null,earliestResumeAt:b.earliestResumeAt,
  ...(!customer&&exchangeReturn?{exchangeReturnedAt:proof.drives.at(-1)!.end!}:{}),
  ...(active&&b.designatedDueAt!==null?{designatedDueAt:b.designatedDueAt}:{}),
  directAt:current&&window&&due&&due>=window.from&&due<=window.through?due:null,
  reason:lastReason(last)};
 return {proof,log,latest,data,b,exchangeReturn};
}

export async function readFlexPause(tx:Tx,orderId:string,customer?:Scope){
 return (await view(tx,orderId,customer)).data;
}

export async function changeFlexPause(tx:Tx,orderId:string,actor:Actor,raw:unknown){
 ensure(gate(),503,'BLIND_BOX_TRANSACTIONS_DISABLED','抽卡订阅办理暂未开放');
 const staff='staffId' in actor;
 const input=flexPauseBody(raw,staff);
 const customer=staff?undefined:actor.customer;
 const actorId=staff?actor.staffId:actor.customer.customerId;
 const actorType=staff?'ADMIN':'CUSTOMER';
 const order=await tx.order.findFirst({where:{id:orderId,businessKind:blindBoxKind,originAppId:luxuryAppId,
  ...(customer?{customerId:customer.customerId}:{})},select:{id:true}});
 ensure(order&&(!customer||customer.appId===luxuryAppId),404,'NOT_FOUND','未找到本订单');
 await lockOrder(tx,orderId);
 return archiveCommand(tx,{id:actorId,role:actorType},'flex-pause:'+orderId,'B08_'+input.action,input,async()=>{
  const {log,latest,data,b,exchangeReturn}=await view(tx,orderId,customer);
  ensure(data.revision===input.revision,409,'REVISION_CONFLICT','暂停记录已更新，请重新读取');
  ensure(data.sourceHash===input.sourceHash,409,'DRAW_PAUSE_CHANGED','暂停申请或交还依据已更新，请重新核对');
  ensure(data.actions.includes(input.action),409,'DRAW_PAUSE_STATE','请核对申请、交还及剩余订阅时长');
  const now=new Date(b.asOf);
  const record=(x:Parameters<typeof appendPause>[5])=>
   appendPause(tx,log.head,log.last,{actorId,actorType},input.action,x,now);
  switch(input.action){
   case 'REQUEST':await record(proposal(b,input.plannedAt));break;
   case 'APPROVE':await record(pausePlan(log.request!,b.asOf,input.location,input.receiver));break;
   case 'WITHDRAW':await record({});break;
   case 'DECLINE':await record({reason:input.reason});break;
   case 'EXCUSE':{
    const {originalFiles}=await import('./physical-handover');
    const evidence=await originalFiles(tx,actorId,orderId,input.fileIds);
    const receipt=exchangeReturn?
     await (await import('./designation-pause')).excuseDesignatedReturn(tx,latest!,exchangeReturn,actorId,now):
     receiptOf(latest!);
    await record({cause:input.cause,reason:input.reason,evidence,receipt,custodyId:latest!.id});break;
   }
  }
  return readFlexPause(tx,orderId,customer);
 });
}
