import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {blindBoxKind} from './reservations';
import {verifiedDrawUse} from './segment-source';
import {flexAccount} from './flex-account';
import {randomUUID} from 'node:crypto';
import {schedulingType} from '../luxury-scenarios/scheduling-policy';
import {pauseLog} from './flex-pause-events';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {resumeInput,resumeLead,resumeWindow,requireResumeTime} from './flex-resume-policy';
import {appendResume,resumeLog,type Info} from './flex-resume-events';
import {claimResume,releaseResume,resumeSupply} from './flex-resume-stock';

type Tx=Prisma.TransactionClient;
type Scope={customerId:string;appId:string};
type Actor={customer:Scope}|{staffId:string};
const gate=()=>process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';

async function view(tx:Tx,orderId:string,customer?:Scope){
 const at=new Date();
 const proof=await verifiedDrawUse(tx,orderId,at,customer);
 const pause=await pauseLog(tx,proof);
 const {balance:b}=await flexAccount(tx,proof,at,true,pause);
 const log=await resumeLog(tx,pause.head);
 const pkg=parseBlindBoxPackageSnapshot(proof.r.packageSnapshot);
 const c=proof.custodies.at(-1);
 const received=!!c&&['SEGMENT_RETURN','EXCHANGE_RETURN'].includes(c.returnKind??'')&&c.returnedAt&&pause.last&&
  ['RECEIVE','EXCUSE'].includes(pause.last.action)&&(pause.last.source as {custodyId?:string}).custodyId===c.id;
 const available=!!received&&b.state==='PAUSED'&&!proof.order.currentAssignmentId&&proof.order.status==='ACTIVE';
 const last=received?log.byPause.get(pause.last!.eventHash):null;
 const x=last?.source as Info|undefined;
 const pending=last?.action==='REQUEST',approved=last?.action==='APPROVE';
 const excused=pause.last?.action==='EXCUSE';
 const scarce=pkg.poolMappings.some(x=>x.scarce);
 const ordinary=pkg.poolMappings.some(x=>!x.scarce);
 let normal:ReturnType<typeof resumeLead>|null=null;
 const wanted=available&&!pending&&!approved;
 if(wanted&&ordinary){
  const docs=excused?[]:await tx.legalDocument.findMany({where:{type:schedulingType,status:'PUBLISHED'},take:2});
  try{normal=resumeLead(b,docs.length===1?docs[0]:null,false,excused);}catch{/* An unverified calendar cannot open ordinary dates. */}
 }
 const rare=wanted&&scarce?resumeLead(b,null,true,excused):null;
 const window=normal??rare;
 const state=approved?'APPROVED':!available?b.state==='ACTIVE'?'IN_USE':b.state==='EXPIRED'?'EXPIRED':'UNAVAILABLE':
  pending?'REQUESTED':!window?'CALENDAR_REQUIRED':window.from>window.through&&(!rare||rare.from>rare.through)?'NO_WINDOW':'AVAILABLE';
 const allocation=approved?await tx.luxuryBlindBoxAllocation.findFirstOrThrow({where:{id:x!.allocationId,orderId,
  sourceKey:'resume:'+last!.eventHash}}):null;
 const actions:string[]=[];
 if(gate()){
  if(customer){
   if(state==='REQUESTED')actions.push('WITHDRAW');
   if(state==='AVAILABLE')actions.push('REQUEST');
  }else if(state==='REQUESTED'){
   if(+at<=x!.plannedAt)actions.push('APPROVE');
   actions.push('DECLINE');
  }else if(allocation&&['READY','DRAWN'].includes(allocation.status))actions.push('CANCEL');
 }
 const sourceHash=canonicalHash({head:pause.head,revision:proof.order.revision,pause:pause.last?.eventHash??null,
  resume:log.last?.eventHash??null,calendar:normal?.calendar??null,state,allocation:allocation?.revision??null,
  status:allocation?.status??null,paid:b.paidMonths});
 const dates=(w:typeof normal)=>w?{from:w.from,through:w.through,excused:w.excused,scarce:w.scarce}:null;
 const data={...(customer?{}:{orderId}),asOf:+at,state,enabled:gate(),actions,revision:log.last?.revision??0,sourceHash,
  window:dates(window),rareWindow:dates(rare),paidLeftMs:b.paidLeftMs,totalLeftMs:b.totalLeftMs,
  expiresAt:b.expiresAt,earliestResumeAt:b.earliestResumeAt,reason:x?.reason??'',
  ...(x&&(pending||approved)?{requestedAt:x.requestedAt,plannedAt:x.plannedAt,location:x.location,scarce:x.lead.scarce}:{}),
  ...(allocation?{allocationId:allocation.id,allocationStatus:allocation.status,receiver:x!.receiver,
   returnLocation:x!.returnLocation,endsAt:+allocation.endsAt}:{}),
  ...(!customer&&pending&&available&&+at<=x!.plannedAt?
    {availableVehicles:(await resumeSupply(tx,pkg,b,x!,at,false)).length}:{})};
 return {data,proof,at,available,pause,log,x,b,normal,rare,c,pkg,allocation};
}

export async function readResume(tx:Tx,orderId:string,customer?:Scope){
 return (await view(tx,orderId,customer)).data;
}

export async function changeResume(tx:Tx,orderId:string,actor:Actor,raw:unknown){
 ensure(gate(),503,'BLIND_BOX_TRANSACTIONS_DISABLED','抽卡订阅办理暂未开放');
 const staff='staffId' in actor;
 const input=resumeInput(raw,staff);
 const customer=staff?undefined:actor.customer;
 const actorId=staff?actor.staffId:actor.customer.customerId;
 const actorType=staff?'ADMIN':'CUSTOMER';
 const order=await tx.order.findFirst({where:{id:orderId,businessKind:blindBoxKind,originAppId:luxuryAppId,
  ...(customer?{customerId:customer.customerId}:{})},select:{id:true}});
 ensure(order&&(!customer||customer.appId===luxuryAppId),404,'NOT_FOUND','未找到本订单');
 await lockOrder(tx,orderId);
 return archiveCommand(tx,{id:actorId,role:actorType},'flex-resume:'+orderId,'B02_RESUME_'+input.action,input,async()=>{
  const {data,proof,at,available,pause,log,x,b,normal,rare,c,pkg,allocation}=await view(tx,orderId,customer);
  ensure(data.revision===input.revision,409,'REVISION_CONFLICT','恢复预约已更新，请重新读取');
  ensure(data.sourceHash===input.sourceHash,409,'DRAW_RESUME_CHANGED','恢复安排或收车记录已更新，请重新核对');
  ensure(data.actions.includes(input.action)&&c&&pause.last,409,'DRAW_RESUME_STATE','请核对收车、恢复安排及剩余权益');
  const append=(value:Info)=>appendResume(tx,pause.head,log.last,{actorId,actorType},input.action,value,at);
  if(input.action==='REQUEST'){
   const lead=input.scarce?rare:normal;
   ensure(available&&lead&&b.expiresAt,409,'DRAW_RESUME_CALENDAR','请核对预约类型及可用工作日历');
   requireResumeTime(lead,input.plannedAt);
   await append({receiptId:(pause.last.source as {receipt:{id:string}}).receipt.id,custodyId:c.id,pauseHash:pause.last.eventHash,location:input.location,plannedAt:input.plannedAt,
    requestedAt:+at,lead,totalLeftMs:b.totalLeftMs,expiresAt:b.expiresAt});
  }else{
   ensure(x,409,'DRAW_RESUME_STATE','请重新读取恢复预约');
   if(input.action==='APPROVE'){
    ensure(available&&x.expiresAt===b.expiresAt&&x.totalLeftMs===b.totalLeftMs,409,'DRAW_RESUME_CHANGED','交还或余额已发生变化');
    const options=await resumeSupply(tx,pkg,b,x,at,true);
    ensure(options.length,409,'DRAW_RESUME_NO_STOCK','原签套餐暂无保险和合作有效且可覆盖本次档期的实车');
    const allocationId=randomUUID(),fallback=options[0];
    const window=resumeWindow(b,x.plannedAt);
    const decision=await append({...x,allocationId,fallback,segmentEndAt:window.segmentEndAt,receiver:input.receiver,returnLocation:input.returnLocation});
    await claimResume(tx,proof,decision,window);
   }else if(input.action==='WITHDRAW')await append(x);
   else{
    if(input.action==='CANCEL'){
     ensure(allocation,409,'DRAW_RESUME_STATE','未找到本次恢复安排');
     await releaseResume(tx,allocation,at);
    }
    await append({...x,reason:input.reason});
   }
  }
  return readResume(tx,orderId,customer);
 });
}
