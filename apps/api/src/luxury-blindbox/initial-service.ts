import {z} from 'zod';
import {requireDrawSalesVersion} from './sales-version';
import {requireListedPackage} from '../luxury-maincar/catalog-settings';
import type {LuxuryBlindBoxRequest,Prisma} from '@prisma/client';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {requestedTerm} from './term-plan';
import {acceptConsents,requireCurrentConsents} from '../auth/consents';
import {drawNotice,requireDrawNotice,currentDrawNotice} from './draw-notice';
import {luxuryAppId} from '../business-scope/policy';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {applicationProfile,captureCustomerProfileSnapshot} from '../customers/profile';
import {archiveCommand} from '../offline-documents/command';
import {shanghaiDay} from '../usage/rules';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxReservationStore} from './reservations-store';
import {blindBoxKind,cancelBlindBoxReservation,type BlindBoxReservationOwner} from './reservations';
import {
 cancelInitialBlindBoxInput,listInitialBlindBoxInput,openBlindBoxInitialStatuses,requireBlindBoxInitialEnabled,
 reserveInitialBlindBoxInput,reviewInitialBlindBoxInput,submitInitialBlindBoxInput,
} from './initial-input';

export const initialResource='luxury-blind-box-requests';
export type InitialTx=Prisma.TransactionClient;

export function requireInitialScope(owner:BlindBoxReservationOwner){
 ensure(owner.appId===luxuryAppId,404,'NOT_FOUND','盲盒申请不存在');
}

export async function initialRequest(tx:InitialTx,id:string,owner?:BlindBoxReservationOwner,lock=false){
 if(owner)requireInitialScope(owner);
 const where={id,appId:luxuryAppId,...(owner?{customerId:owner.customerId}:{})};
 if(lock)await tx.$queryRaw`SELECT id FROM "LuxuryBlindBoxRequest" WHERE id=${id} AND "appId"=${luxuryAppId} AND (${owner?.customerId??null}::text IS NULL OR "customerId"=${owner?.customerId??null}) FOR UPDATE`;
 const row=await tx.luxuryBlindBoxRequest.findFirst({where});
 ensure(row,404,'NOT_FOUND','盲盒申请不存在');
 return row;
}

export function checkInitialRevision(row:LuxuryBlindBoxRequest,revision:number){
 ensure(row.revision===revision,409,'REVISION_CONFLICT','盲盒申请已更新，请重新核对');
}

export async function updateInitialRequest(tx:InitialTx,row:LuxuryBlindBoxRequest,data:Prisma.LuxuryBlindBoxRequestUncheckedUpdateInput){
 return tx.luxuryBlindBoxRequest.update({where:{id:row.id,revision:row.revision},data:{...data,revision:{increment:1}}});
}

export async function initialRequestView(tx:InitialTx,row:LuxuryBlindBoxRequest,staff:boolean,now=new Date()){
 const pack=parseBlindBoxPackageSnapshot(row.packageSnapshot);
 const app=row.applicationId?await tx.application.findFirst({
  where:{id:row.applicationId,customerId:row.customerId,originAppId:row.appId,businessKind:blindBoxKind},
  select:{id:true,status:true,revision:true,order:{select:{id:true,status:true,customerId:true,businessKind:true,originAppId:true,contractMode:true}}},
 }):null;
 const reservation=row.reservationId?await tx.luxuryBlindBoxReservation.findFirst({
  where:{id:row.reservationId,customerId:row.customerId,appId:row.appId},select:{id:true,status:true,revision:true,expiresAt:true},
 }):null;
 const orderCandidate=app?.order;
 const order=orderCandidate&&orderCandidate.customerId===row.customerId&&orderCandidate.originAppId===row.appId&&
  orderCandidate.businessKind===blindBoxKind&&orderCandidate.contractMode==='ELECTRONIC'?orderCandidate:null;
 const quote=row.quote??null;
 const active=openBlindBoxInitialStatuses.includes(row.status);
 const held=reservation?.status==='HELD'&&reservation.expiresAt>now;
 const enabled=process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true';
 const actions={
  cancel:active,creditReview:!!app&&active&&held&&['IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION'].includes(app.status),
  confirm:enabled&&row.status==='QUOTED'&&app?.status==='AWAITING_CONFIRMATION'&&held&&!!row.quoteHash,
  electronicWorkspace:row.status==='CONFIRMED'&&order?.status==='AWAITING_SIGNATURE',
 };
 const dto={
  id:row.id,revision:row.revision,status:row.status,packageKey:pack.packageKey,packageName:pack.name,ruleVersionId:pack.ruleVersionId,
  poolVersionId:row.poolVersionId,packageHash:row.packageHash,requestedStartDate:row.requestedStartDate,segmentMonths:row.segmentMonths,
  note:row.note,quote,quoteHash:row.quoteHash,applicationId:app?.id??null,orderId:order?.id??null,actions,
  createdAt:row.createdAt,updatedAt:row.updatedAt,
 };
 if(!staff)return dto;
 const candidate=app?await tx.finalPlan.findFirst({
  where:{applicationId:app.id},orderBy:{revision:'desc'},
  select:{id:true,revision:true,commercialHash:true,reviewStatus:true,creditVerificationId:true,commercialTerms:true},
 }):null;
 const {commercialTerms,...candidateSummary}=candidate??{};
 const terms= commercialTerms as {blindBoxQuote?:{orderTerms?:unknown}}|undefined;
 return {
  ...dto,customerId:row.customerId,reservationId:reservation?.id??null,reservation,applicationRevision:app?.revision??null,
  applicationStatus:app?.status??null,orderStatus:order?.status??null,candidate:candidate?candidateSummary:null,orderTerms:terms?.blindBoxQuote?.orderTerms,
 };
}

const staffRequestList=listInitialBlindBoxInput.extend({queue:z.literal('open').optional()}).refine(q=>!q.queue||!q.status);
export async function listInitialBlindBoxRequests(tx:InitialTx,raw:unknown,owner?:BlindBoxReservationOwner){
 if(owner)requireInitialScope(owner);
 const {page,pageSize,status,queue}=owner?{...listInitialBlindBoxInput.parse(raw),queue:undefined}:staffRequestList.parse(raw);
 const where={appId:luxuryAppId,...(owner?{customerId:owner.customerId}:{}),...(queue?{status:{in:openBlindBoxInitialStatuses}}:status?{status}:{})};
 const [rows,total]=await Promise.all([
  tx.luxuryBlindBoxRequest.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize}),
  tx.luxuryBlindBoxRequest.count({where}),
 ]);
 return {items:await Promise.all(rows.map(row=>initialRequestView(tx,row,!owner))),total,page,pageSize};
}

export async function submitInitialBlindBoxRequest(tx:InitialTx,{customerId,appId}:BlindBoxReservationOwner,raw:unknown,now=new Date()){
 const owner={customerId,appId};
 requireInitialScope(owner);requireBlindBoxInitialEnabled();
 const input=submitInitialBlindBoxInput.parse(raw);
 await tx.$executeRaw`UPDATE "Customer" SET id=id WHERE id=${owner.customerId}`;
 return archiveCommand(tx,{id:owner.customerId,role:'CUSTOMER'},initialResource+':'+owner.appId,'SUBMIT',input,async()=>{
  ensure(input.requestedStartDate>=shanghaiDay(now),400,'INVALID_START_DATE','申请起租日须为今日或未来日期');
  ensure(await tx.wechatIdentity.findUnique({where:{customerId_appId:owner},select:{id:true}}),403,'MINIAPP_SESSION_MISMATCH','请重新登录当前小程序');
  ensure(!await tx.luxuryBlindBoxRequest.count({where:{...owner,status:{in:openBlindBoxInitialStatuses}}}),
   409,'ACTIVE_APPLICATION','已有进行中的盲盒订阅申请');
  const pack=await blindBoxReservationStore(tx).readPublishedPackage(input.poolVersionId);
  await requireDrawSalesVersion(tx,pack.packageKey,input.poolVersionId);
  await requireListedPackage(tx,pack.packageKey);
  ensure(pack.snapshotHash===input.packageHash,409,'BLIND_BOX_PACKAGE_CHANGED','盲盒包版本已更新，请重新核对');
  const segmentMonths=requestedTerm(pack.ruleVersionId,input);
  ensure(segmentMonths>=pack.minimumSegmentMonths&&segmentMonths<=pack.validityMonths,
   400,'BLIND_BOX_RESERVATION_WINDOW','请选择本次启用的完整服务月数');
  await requireCurrentConsents(tx,owner.customerId,['terms','privacy']);
  if('subscriptionMonths' in input)await currentDrawNotice(tx);
  await acceptConsents(tx,owner.customerId,input.consents,[drawNotice(pack.ruleVersionId)],'BLIND_BOX_REQUEST');
  const row=await tx.luxuryBlindBoxRequest.create({data:{
   ...owner,poolVersionId:input.poolVersionId,packageSnapshot:pack,packageHash:pack.snapshotHash,
   requestedStartDate:input.requestedStartDate,segmentMonths,consents:input.consents,
  }});
  await audit(tx,owner.customerId,'SUBMIT',initialResource,row.id,{poolVersionId:row.poolVersionId,packageHash:row.packageHash},'CUSTOMER');
  return initialRequestView(tx,row,false,now);
 });
}

async function releaseUnconfirmed(tx:InitialTx,row:LuxuryBlindBoxRequest,status:'CANCELLED'|'REJECTED',now:Date){
 if(row.applicationId){
  // Credit and risk reviews acquire the same row lock before changing approval facts.
  await tx.$queryRaw`SELECT id FROM "Application" WHERE id=${row.applicationId} FOR UPDATE`;
  const updated=await tx.application.updateMany({
   where:{id:row.applicationId,customerId:row.customerId,originAppId:row.appId,businessKind:blindBoxKind,order:{is:null}},
   data:{status,revision:{increment:1}},
  });
  ensure(updated.count===1,409,'STATE_CONFLICT','申请已进入订单办理');
 }
 if(row.reservationId){
  const store=blindBoxReservationStore(tx);
  const reservation=await store.lockReservation(row.reservationId,{customerId:row.customerId,appId:row.appId});
  ensure(reservation,409,'BLIND_BOX_RESERVATION_SOURCE','档期预留与申请来源不一致');
  await cancelBlindBoxReservation(store,reservation,reservation.id,reservation.revision,now);
 }
}

export async function reviewInitialBlindBoxRequest(tx:InitialTx,actor:StaffActor,id:string,raw:unknown,now=new Date()){
 const input=reviewInitialBlindBoxInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 const row=await initialRequest(tx,id,undefined,true);
 return archiveCommand(tx,actor,initialResource+':'+id,'REVIEW',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(openBlindBoxInitialStatuses.includes(row.status),409,'STATE_CONFLICT','盲盒申请当前状态不支持审核');
  if(input.decision==='REJECTED')await releaseUnconfirmed(tx,row,'REJECTED',now);
  const updated=await updateInitialRequest(tx,row,{status:input.decision,note:input.note});
  await audit(tx,actor.id,'REVIEW',initialResource,id,{decision:input.decision,note:input.note});
  return initialRequestView(tx,updated,true,now);
 });
}

export async function cancelInitialBlindBoxRequest(tx:InitialTx,owner:BlindBoxReservationOwner,id:string,raw:unknown,now=new Date()){
 const input=cancelInitialBlindBoxInput.parse(raw),row=await initialRequest(tx,id,owner,true);
 return archiveCommand(tx,{id:owner.customerId,role:'CUSTOMER'},initialResource+':'+id,'CANCEL',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(openBlindBoxInitialStatuses.includes(row.status),409,'STATE_CONFLICT','已确认订单须通过订单入口办理取消');
  await releaseUnconfirmed(tx,row,'CANCELLED',now);
  const updated=await updateInitialRequest(tx,row,{status:'CANCELLED',note:input.reason});
  await audit(tx,owner.customerId,'CANCEL',initialResource,id,{reason:input.reason},'CUSTOMER');
  return initialRequestView(tx,updated,false,now);
 });
}

export async function reserveInitialBlindBoxRequest(tx:InitialTx,actor:StaffActor,id:string,raw:unknown,now=new Date()){
 requireBlindBoxInitialEnabled();
 const input=reserveInitialBlindBoxInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 const row=await initialRequest(tx,id,undefined,true);
 return archiveCommand(tx,actor,initialResource+':'+id,'ATTACH_HELD_WINDOW',input,async()=>{
  checkInitialRevision(row,input.revision);
  ensure(row.status==='IN_REVIEW'&&!row.applicationId&&!row.reservationId,409,'STATE_CONFLICT','请先审核申请并核定本次档期');
  const store=blindBoxReservationStore(tx),reservation=await store.lockReservation(input.reservationId,{customerId:row.customerId,appId:row.appId});
  ensure(reservation&&reservation.poolVersionId===row.poolVersionId&&reservation.packageHash===row.packageHash&&reservation.segmentMonths===row.segmentMonths,
   409,'BLIND_BOX_RESERVATION_SOURCE','档期预留与申请来源不一致');
  ensure(input.reservationRevision===reservation.revision,409,'REVISION_CONFLICT','盲盒预留已更新，请重新核对');
  ensure(reservation.status==='HELD'&&!reservation.orderId&&!reservation.allocationId&&reservation.expiresAt>now,
   409,'BLIND_BOX_RESERVATION_CLOSED','盲盒预留已截止或结束');
  ensure(!await tx.luxuryBlindBoxRequest.count({where:{reservationId:reservation.id}}),
   409,'BLIND_BOX_RESERVATION_BOUND','档期预留已用于其他盲盒申请');
  await store.requireHeldStock(reservation,now);
  await requireDrawNotice(tx,row.customerId,row.consents,reservation.ruleVersionId);
  const profile=applicationProfile(await captureCustomerProfileSnapshot(tx,row.customerId,'APPLICATION_SUBMISSION'),null);
  const app=await tx.application.create({data:{
   customerId:row.customerId,originAppId:row.appId,businessKind:blindBoxKind,vehicleId:reservation.vehicleId,status:'IN_REVIEW',
   blindBoxPackageSnapshot:reservation.packageSnapshot,consents:row.consents as Prisma.InputJsonValue,profile,
   idempotencyKey:'blind-box:'+id,requestHash:hash({id,packageHash:row.packageHash,reservationId:reservation.id,reservationRevision:reservation.revision}),
  }});
  const updated=await updateInitialRequest(tx,row,{applicationId:app.id,reservationId:reservation.id});
  await audit(tx,actor.id,'ATTACH_HELD_WINDOW',initialResource,id,{reservationId:reservation.id,applicationId:app.id});
  return initialRequestView(tx,updated,true,now);
 });
}
