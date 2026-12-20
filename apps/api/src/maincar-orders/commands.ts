import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {orderDocuments} from './settings';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import {acceptConsents,requireCurrentConsents} from '../auth/consents';
import {requireBusinessKind} from '../business-scope/policy';
import type {CustomerBusinessScope} from '../business-scope/types';
import {shanghaiDay} from '../usage/rules';
import {commandInput} from '../luxury-maincar/types';
import {luxuryApplicationType} from '../luxury-maincar/application-notices';
import {activeRequestStates} from '../luxury-maincar/views';
import {placeInput,vehicleChoices} from './vehicles';
import {currentOrder,lockCheckout,expirePending,pending,reserveVehicle,releasePending} from './reservations';
import {orderIdentity} from './views';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';

function orderNumber(now:Date){
 return 'MC'+shanghaiDay(now).replaceAll('-','')+randomUUID().replaceAll('-','').slice(0,16).toUpperCase();
}
export async function placeOrder(tx:any,scope:CustomerBusinessScope,raw:unknown){
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 const input=placeInput.parse(raw),{customerId,appId}=scope,actor={id:customerId,role:'CUSTOMER' as const};
 await tx.$executeRaw`UPDATE "Customer" SET id=id WHERE id=${customerId}`;
 return archiveCommand(tx,actor,'maincar-order:'+appId,'PLACE',input,async()=>{
  const now=new Date();
  await expirePending(tx,{OR:[{customerId},{vehicleId:input.vehicleId}]},now);
  ensure(!await tx.mainCarCheckout.count({where:{customerId,phase:{in:pending}}})&&
    !await tx.mainCarRequest.count({where:{customerId,status:{in:activeRequestStates}}})&&
    !await tx.application.count({where:{customerId,businessKind:'LUXURY_MAINCAR',status:{in:['SUBMITTED','IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION']}}}),
    409,'ACTIVE_APPLICATION','已有主驾订单或申请待处理，请在原单继续办理');
  await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${input.vehicleId} FOR UPDATE`;
  const {view,snapshot,settings}=await vehicleChoices(tx,input,customerId,input.vehicleId,now);
  ensure(view.canSubmit&&view.credit&&view.notice&&settings,409,'MAINCAR_ORDER_UNAVAILABLE',view.blockers.join('')||'请重新选择可用车辆');
  const selected=view.items[0];
  ensure(selected&&selected.id===input.vehicleId&&selected.selectionHash===input.selectionHash,
   409,'SELECTION_CHANGED','车辆、价格或预留规则已变化，请重新核对');
  const {sharing,selectionHash,...vehicleSnapshot}=selected;
  ensure(input.ownerSharing.lessorHash===sharing.lessorHash&&input.ownerSharing.noticeHash===sharing.noticeHash,
   409,'OWNER_SHARING_CONSENT','请核对当前实际出租方告知');
  ensure(input.credit.documentId===view.credit.id&&input.credit.version===view.credit.version,409,'CONSENT_VERSION','请重新阅读信用核验说明并单独选择');
  await requireCurrentConsents(tx,customerId,['terms','privacy']);
  await acceptConsents(tx,customerId,input.consents,[luxuryApplicationType],'MAINCAR_ORDER');
  const id=orderNumber(now),at=now.toISOString(),{monthlyFen,depositFen}=view.fees;
  const row=await tx.mainCarCheckout.create({data:{
   id,customerId,originAppId:appId,vehicleId:input.vehicleId,offerVersionId:input.offerVersionId,
   requestedStartDate:input.requestedStartDate,subscriptionMonths:input.subscriptionMonths,monthlyFen,depositFen,offerSnapshot:snapshot,
   vehicleSnapshot,selectionHash,consents:input.consents,credit:{...input.credit,at,hash:view.credit.contentHash},
   ownerSharing:{...input.ownerSharing,acceptedAt:at},settingsRevision:settings.revision,signingHours:settings.signingHours,
   phase:'PENDING_REVIEW',createdAt:now,expiresAt:new Date(+now+settings.reviewHours*3600000)
  }});
  const hold=await reserveVehicle(tx,row);
  await audit(tx,customerId,'PLACE','maincar-orders',id,{snapshotHash:snapshot.snapshotHash,vehicleId:row.vehicleId,
   holdId:hold.id,expiresAt:row.expiresAt,notice:view.notice,credit:input.credit,ownerSharing:input.ownerSharing},'CUSTOMER');
  return orderIdentity(row);
 });
}
const note=z.string().trim().min(1).max(600);
export const decisionInput=commandInput.extend({decision:z.enum(['NEEDS_INFO','REJECTED']),reason:note}).strict();
export async function reviewPending(tx:any,actor:StaffActor,id:string,raw:unknown){
 await orderOperator(tx,actor,true);
 const input=decisionInput.parse(raw),row=await lockCheckout(tx,id);
 return archiveCommand(tx,actor,'maincar-order:'+id,'REVIEW',input,async()=>{
  currentOrder(row,input.revision);
  const now=new Date();
  ensure(row.expiresAt>now,409,'CHECKOUT_EXPIRED','预留已过期，请刷新');
  if(input.decision==='REJECTED')await releasePending(tx,row,now);
  else ensure(row.phase==='PENDING_REVIEW',409,'ORDER_STATE','客户正在补充资料');
  const updated=await tx.mainCarCheckout.update({where:{id,revision:row.revision},data:{
   phase:input.decision,revision:{increment:1},reason:input.reason,reviewedBy:actor.id,reviewedAt:now}});
  await audit(tx,actor.id,input.decision,'maincar-orders',id,{revision:row.revision,reason:input.reason});
  return orderIdentity(updated);
 });
}
export async function customerAction(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown,action:'RESUBMIT'|'CANCEL'){
 const input=action==='RESUBMIT'?commandInput.extend({note}).strict().parse(raw):commandInput.parse(raw);
 const {customerId,appId}=scope;
 const row=await lockCheckout(tx,id,customerId,appId);
 return archiveCommand(tx,{id:customerId,role:'CUSTOMER'},'maincar-order:'+id,action,input,async()=>{
  if(action==='CANCEL'&&row.phase==='APPROVED'){
   ensure(row.revision===input.revision,409,'REVISION_CONFLICT','订单状态已变化，请重新核对');
   const {withdrawDirect}=await import('./signing-expiry');
   return orderIdentity(await withdrawDirect(tx,row,new Date(),customerId));
  }
  currentOrder(row,input.revision,action==='RESUBMIT'?['NEEDS_INFO']:pending);
  const now=new Date();
  ensure(row.expiresAt>now,409,'CHECKOUT_EXPIRED','预留已过期，请刷新');
  if(action==='CANCEL')await releasePending(tx,row,now);
  const updated=await tx.mainCarCheckout.update({where:{id,revision:row.revision},data:{
   revision:{increment:1},phase:action==='CANCEL'?'CANCELLED':'PENDING_REVIEW',reason:'',
   ...('note' in input?{supplement:input.note}:{})}});
  await audit(tx,customerId,action,'maincar-orders',id,{revision:row.revision},'CUSTOMER');
  return orderIdentity(updated);
 });
}
export async function orderOperator(tx:any,actor:StaffActor,write:boolean){
 const current=await requireCurrentStaff(tx,actor,'orders',write);
 ensure(['ADMIN','OPERATIONS'].includes(current.role),403,'FORBIDDEN','请由有主驾订单权限的运营人员办理');
}

// Privacy access is read-only and independent of stock, expiry and settlement.
const privacyQuery=z.object({page:z.coerce.number().int().min(1).max(50000).default(1)}).strict();
export async function listCreditAuthorizations(tx:any,scope:CustomerBusinessScope,raw:unknown){
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 const {page}=privacyQuery.parse(raw),pageSize=15,now=new Date();
 const where={customerId:scope.customerId,originAppId:scope.appId};
 const rows=await tx.mainCarCheckout.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize,
  select:{id:true,revision:true,credit:true,createdAt:true,phase:true,expiresAt:true,vehicleSnapshot:true}});
 const items=rows.map((row:any)=>{
  const {decision,at,acceptedAt,documentId,version}=row.credit;
  return {id:row.id,revision:row.revision,createdAt:row.createdAt,model:row.vehicleSnapshot.model,
   creditDecision:decision,credit:{documentId,version},acceptedAt:decision==='ACCEPT'?at:acceptedAt??null,
   withdrawnAt:decision==='WITHDRAW'?at:null,canAuthorize:decision!=='ACCEPT'&&pending.includes(row.phase)&&row.expiresAt>now};
 });
 return {page,pageSize,items,total:await tx.mainCarCheckout.count({where})};
}

// An independent, revocable credit consent. No decision can extend the hold,
// replace the selected vehicle or rewrite the locked deposit.
const creditChange=commandInput.extend({credit:placeInput.shape.credit.extend({
 decision:z.enum(['ACCEPT','DECLINE','WITHDRAW'])
}).strict()}).strict();
export async function updateCredit(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const input=creditChange.parse(raw);
 const row=await lockCheckout(tx,id,scope.customerId,scope.appId);
 return archiveCommand(tx,{id:scope.customerId,role:'CUSTOMER'},'maincar-order:'+id,'CREDIT',input,async()=>{
  const now=new Date();
  const next=input.credit;
  ensure(row.revision===input.revision,409,'REVISION_CONFLICT','当前授权或订单已更新，请重新核对');
  let digest=row.credit.hash;
  if(next.decision==='WITHDRAW'){
   ensure(row.credit.decision==='ACCEPT'&&row.credit.documentId===next.documentId&&row.credit.version===next.version,
    409,'CONSENT_VERSION','原授权已变化，请重新核对');
   if(row.applicationId){
    // Stop further verification against this consent. Issued terms, billing,
    // prior verification and the signed risk snapshot are immutable.
    const change=await tx.creditConsent.updateMany({where:{applicationId:row.applicationId,customerId:scope.customerId,
     documentId:next.documentId,version:next.version,status:'ACCEPTED',idempotencyKey:hash(['maincar-direct',row.id,'consent'])},
     data:{status:'WITHDRAWN',withdrawnAt:now,withdrawalKey:input.idempotencyKey}});
    ensure(change.count===1,409,'CONSENT_VERSION','原核验授权已变化，请刷新后核对本单');
   }
  }else{
   currentOrder(row,input.revision);
   ensure(row.expiresAt>now,409,'CHECKOUT_EXPIRED','订单预留已过期');
   ensure(row.credit.decision!=='ACCEPT',409,'CONSENT_VERSION','本单已授权。如需变更，请先撤回原授权');
   const {credit}=await orderDocuments(tx);
   ensure(credit?.id===next.documentId&&credit.version===next.version,409,'CONSENT_VERSION','核验说明有更新，请重新阅读');
   digest=hash(credit.content);
  }
  const credit={...next,at:now.toISOString(),hash:digest,...(next.decision==='WITHDRAW'?{acceptedAt:row.credit.at}:{})};
  const updated=await tx.mainCarCheckout.update({where:{id,revision:row.revision},data:{credit,revision:{increment:1}}});
  await audit(tx,scope.customerId,'CREDIT_'+next.decision,'maincar-orders',id,{from:row.credit,to:credit},'CUSTOMER');
  return orderIdentity(updated);
 });
}
