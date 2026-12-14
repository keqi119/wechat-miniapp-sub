import type {LuxuryBlindBoxPauseEvent,Prisma} from '@prisma/client';
import {audit,notify} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {luxuryAppId} from '../business-scope/policy';
import {blindBoxKind} from './reservations';
import {segmentProof} from './segment-source';
import {pauseInput,pauseNext,type PauseState,type PauseAction} from './pause-policy';
import {bindPauseMeter,closePauseProjections,pauseSource} from './pause-source';

type Tx=Prisma.TransactionClient;
type Customer={appId:string;customerId:string};
type Source=Awaited<ReturnType<typeof pauseSource>>;
type Event=LuxuryBlindBoxPauseEvent;
type Actor={customer:Customer}|{staffId:string};

function check(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_PAUSE_CHANGED','暂停依据已变化，请重新读取后核对');
}
function digest(e:Omit<Event,'id'|'eventHash'|'source'>){
 const {orderId,reservationId,customerId,appId,revision,reason,sourceHash,previousHash,actorType,actorId,action,state,occurredAt}=e;
 return canonicalHash({orderId,reservationId,customerId,appId,revision,reason,sourceHash,previousHash,
  actorType,actorId,action,state,occurredAt:occurredAt.toISOString()});
}

export async function pauseHistory(tx:Tx,scope:Customer,orderId:string,reservationId:string){
 const history=await tx.luxuryBlindBoxPauseEvent.findMany({where:{reservationId},orderBy:{revision:'asc'}});
 let state:PauseState='NONE',prior:Event|null=null;
 for(const [i,e] of history.entries()){
  const source=e.source as Source['basis'];
  check(e.revision===i+1&&e.customerId===scope.customerId&&e.orderId===orderId&&e.appId===scope.appId&&
   e.previousHash===(prior?.eventHash??null)&&e.eventHash===digest(e)&&e.sourceHash===canonicalHash(source)&&
   source?.version==='R4_B08_PAUSE_V1'&&source.orderId===orderId&&source.reservationId===reservationId&&
   (e.actorType==='ADMIN'||(e.actorType==='CUSTOMER'&&e.actorId===scope.customerId)));
  const next=pauseNext(state,e.action as PauseAction,!!source.receipt,true);
  check(next===e.state&&(!['APPROVED','SUBMITTED'].includes(next)||source.preview&&source.funds)&&
   (next!=='APPROVED'||prior?.sourceHash===e.sourceHash));
  state=next;prior=e;
 }
 return {state,last:prior,history};
}
async function load(tx:Tx,orderId:string,now:Date,customer?:Customer){
 const data=await segmentProof(tx,orderId,now,customer);
 const source=await pauseSource(tx,data);
 return {...await pauseHistory(tx,data.signed,orderId,source.basis.reservationId),source,
  scope:{appId:data.signed.appId,customerId:data.signed.customerId}};
}
type RecordView=Awaited<ReturnType<typeof load>>;
function actions(row:RecordView,staff:boolean){
 const {source,state,last}=row;
 const options:PauseAction[]=[];
 const awaiting=state==='REQUESTED'||state==='ARRANGED';
 const start=state==='NONE'||state==='WITHDRAWN'||state==='DECLINED';
 if(awaiting||state==='SUBMITTED')options.push(staff?'DECLINE':'WITHDRAW');
 if(source.blocked)return options;
 if(staff){
  if(state==='REQUESTED'&&source.inCar)options.unshift('ARRANGE');
  if(state==='SUBMITTED'&&source.basis.preview&&source.sourceHash===last?.sourceHash)options.unshift('APPROVE');
 }else{
  if(start&&source.inCar)options.unshift('REQUEST');
  if((start||awaiting)&&source.basis.preview)options.unshift('CONFIRM');
 }
 return options;
}
function present(row:RecordView,staff:boolean){
 const {source,last,state,history}=row;
 const saved=last?.source as Source['basis']|undefined;
 const approved=state==='APPROVED';
 const stale=(state==='SUBMITTED'||approved)&&last?.sourceHash!==source.sourceHash;
 const {basis}=source;
 const reason=history.filter(e=>e.actorType==='ADMIN').at(-1);
 const enabled=process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';
 return {state,revision:last?.revision??0,sourceHash:source.sourceHash,actions:enabled?actions(row,staff):[],
  enabled,policy:basis.version,...(staff?{orderId:basis.orderId}:{}),
  consent:(approved||state==='SUBMITTED'?saved:basis)?.consent??null,
  blocked:stale?'CHANGED':source.blocked,hasReturned:!!basis.receipt,
  effectiveAt:approved?saved?.receipt?.returnedAt??null:null,
  preview:approved?saved?.preview??null:source.basis.preview,
  total:basis.total,expiresAt:basis.expiresAt,
  depositFen:(approved?saved:basis)?.funds?.depositFen??null,
  reason:reason&&reason===last?reason.reason:'',
  history:history.map(e=>({action:e.action,at:+e.occurredAt,reason:e.reason,...(staff?{actorId:e.actorId}:{})}))};
}

export async function readPause(tx:Tx,orderId:string,customer?:Customer){
 return present(await load(tx,orderId,new Date(),customer),!customer);
}

const titles:Partial<Record<PauseAction,string>>={ARRANGE:'请核对暂停交接安排',APPROVE:'本段暂停已确认',DECLINE:'请重新核对暂停申请'};

export async function changePause(tx:Tx,orderId:string,actor:Actor,raw:unknown){
 const staff='staffId' in actor;
 const input=pauseInput(raw,staff),{revision,action}=input;
 const customer=staff?undefined:actor.customer;
 const actorId=staff?actor.staffId:actor.customer.customerId;
 const actorType=staff?'ADMIN':'CUSTOMER';
 const scoped=await tx.order.findFirst({where:{id:orderId,originAppId:luxuryAppId,businessKind:blindBoxKind,
  ...(customer?{customerId:customer.customerId,originAppId:customer.appId}:{})},select:{id:true}});
 ensure(scoped&&(!customer||customer.appId===luxuryAppId),404,'NOT_FOUND','未找到本订单');
 await lockOrder(tx,orderId);
 return archiveCommand(tx,{id:actorId,role:actorType},'draw-pause:'+orderId,'B08_'+action,input,async()=>{
  const now=new Date(),row=await load(tx,orderId,now,customer);
  const {source,scope,state,last}=row;
  ensure((last?.revision??0)===revision,409,'REVISION_CONFLICT','暂停记录已更新，请重新读取');
  if(action==='APPROVE'||action==='CONFIRM')
   ensure(source.blocked!=='FUNDS',409,'BLIND_BOX_PAUSE_FUNDS','本段预付款或履约保证金需要复核');
  check(source.sourceHash===input.sourceHash);
  const next=pauseNext(state,action,!!source.basis.receipt,!source.blocked);
  ensure(actions(row,staff).includes(action),409,'BLIND_BOX_PAUSE_STATE','当前状态暂不能办理此项操作');
  if(action==='APPROVE')await closePauseProjections(tx,source);
  const reason='reason' in input?input.reason:'';
  const event={orderId,...scope,actorType,actorId,action,state:next,revision:revision+1,reason,
   sourceHash:source.sourceHash,previousHash:last?.eventHash??null,occurredAt:now,reservationId:source.basis.reservationId};
  const saved=await tx.luxuryBlindBoxPauseEvent.create({data:{...event,source:source.basis,eventHash:digest(event)}});
  if(action==='APPROVE')await bindPauseMeter(tx,source,saved.id);
  await tx.order.update({where:{id:orderId},data:{revision:{increment:1}}});
  await audit(tx,actorId,'BLIND_BOX_PAUSE_'+action,'orders',orderId,
   {eventId:saved.id,revision:saved.revision,sourceHash:saved.sourceHash,eventHash:saved.eventHash},actorType);
  if(staff)await notify(tx,scope.customerId,titles[action]!,
   '请在本单「服务月与里程」中查看暂停进度及交接记录。','luxury-blind-box-pause',orderId);
  return present({...row,state:next,last:saved,history:[...row.history,saved]},staff);
 });
}
