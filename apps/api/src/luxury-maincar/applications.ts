import {ensure} from '../common/errors';
import {audit,hash} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {acceptConsents,requireCurrentConsents} from '../auth/consents';
import {approvedOrderNotice} from './order-notice';
import {luxuryApplicationType,requireRequestConsents} from './application-notices';
import {applicationProfile,captureCustomerProfileSnapshot} from '../customers/profile';
import {requireBusinessKind} from '../business-scope/policy';
import type {CustomerBusinessScope} from '../business-scope/types';
import {shanghaiDay} from '../usage/rules';
import {submitInput,confirmInput,cancelInput,reviewInput,requestQuery} from './types';
import {freezeMonthlyApplication,assertMainCarSnapshot,isSegmentedMainCar} from './policy';
import {visibleMainCarVersions} from './catalog-settings';
import {offerAvailable,checkOfferSources} from './offers';
import {bindMatchedPlan} from './matched-allocation';
import {claimMainCarHold,eligibleMainCarStock} from './holds';
import {requestDto,MainCarRequestDto,activeRequestStates} from './views';

const activeApplications=['SUBMITTED','IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION'];
async function noActiveApplication(tx:any,customerId:string){
 ensure(!await tx.application.count({where:{customerId,businessKind:'LUXURY_MAINCAR',status:{in:activeApplications}}}),409,'ACTIVE_APPLICATION','已有进行中的主驾订阅申请');
}
export async function submitMainCarRequest(tx:any,scope:CustomerBusinessScope,raw:unknown):Promise<MainCarRequestDto>{
 requireBusinessKind(scope,'LUXURY_MAINCAR');
 const input=submitInput.parse(raw),{customerId,appId}=scope;
 // Serialize competing commands for this customer even when no application exists yet.
 await tx.$executeRaw`UPDATE "Customer" SET id=id WHERE id=${customerId}`;
 return archiveCommand(tx,{id:customerId,role:'CUSTOMER'},'maincar-requests:'+appId,'SUBMIT',input,async()=>{
  if(await tx.mainCarOrderSettings.findUnique({where:{id:'MAINCAR'},select:{id:true}}))
    ensure(false,409,'MAINCAR_ORDER_REQUIRED','主驾订阅已升级，请在确认订阅页选择车辆后提交订单');
  const now=new Date();
  ensure(input.requestedStartDate>=shanghaiDay(now),400,'INVALID_START_DATE','申请起租日须为今日或未来日期');
  const offer=await tx.mainCarOfferVersion.findUnique({where:{id:input.offerVersionId}});
  ensure(offer&&(await visibleMainCarVersions(tx)).includes(offer.id),409,'MAINCAR_OFFER_UNAVAILABLE','商品已下架或更新，请重新选择');
  const base=assertMainCarSnapshot(offer.snapshot);
  // A phased rollout can publish the new product or notice before binding the
  // reservation settings. Never let a legacy command bypass vehicle selection.
  ensure(base.documentRelease!=='R8'&&!approvedOrderNotice(await tx.legalDocument.findFirst({
   where:{type:luxuryApplicationType,status:'PUBLISHED'},orderBy:{version:'desc'},select:{type:true,title:true,content:true}
  })),409,'MAINCAR_ORDER_REQUIRED','主驾订阅已升级，请在确认订阅页选择车辆后提交订单');
  ensure(!base.termMonthlyFees||input.billingPolicy,409,'MAINCAR_SUBSCRIPTION_TERM_REQUIRED','请更新小程序并选择 3、6 或 12 个月订阅周期');
  const snapshot=input.billingPolicy?freezeMonthlyApplication(base,input.subscriptionMonths,input.offerSnapshotHash):base;
  const segmented=isSegmentedMainCar(snapshot),months=input.subscriptionMonths??input.requestedMonths;
  ensure(segmented?Number.isInteger(months)&&months!>=1&&months!<=snapshot.months:input.requestedMonths===undefined||input.requestedMonths===3,400,'MAINCAR_SEGMENT_MONTHS_REQUIRED','请选择本次启用的完整服务月数');
  // Initial requests only. The server rechecks the entire delivery window here
  // and again with the selected VIN locked. No caller-provided exemption flag.
  ensure(await offerAvailable(tx,offer,input.requestedStartDate,input.billingPolicy?1:months,true,undefined,now),409,'MAINCAR_OFFER_UNAVAILABLE','所选日期暂无符合条件的可用档期或交付安排，请选择其他日期。');
  ensure(!await tx.mainCarRequest.count({where:{customerId,status:{in:activeRequestStates}}}),409,'ACTIVE_APPLICATION','已有进行中的主驾申请');
  await noActiveApplication(tx,customerId);
  await requireCurrentConsents(tx,customerId,['terms','privacy']);
  await acceptConsents(tx,customerId,input.consents,[luxuryApplicationType],'MAINCAR_REQUEST');
  const row=await tx.mainCarRequest.create({data:{customerId,originAppId:appId,offerVersionId:offer.id,requestedStartDate:input.requestedStartDate,...(segmented?{requestedMonths:months}:{}),consents:input.consents,offerSnapshot:snapshot}});
  await audit(tx,customerId,'SUBMIT','maincar-requests',row.id,{offerVersionId:offer.id,snapshotHash:snapshot.snapshotHash},'CUSTOMER');
  return requestDto(tx,row);
 });
}
async function lockRequest(tx:any,id:string,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 await tx.$queryRaw`SELECT id FROM "MainCarRequest" WHERE id=${id} FOR UPDATE`;
 const row=await tx.mainCarRequest.findFirst({where:{id,...(scope?{customerId:scope.customerId,originAppId:scope.appId}:{})}});
 ensure(row,404,'NOT_FOUND','主驾申请不存在');return row;
}
function checkRevision(row:any,revision:number){
 ensure(row.revision===revision,409,'REVISION_CONFLICT','申请版本已变化');
 ensure(activeRequestStates.includes(row.status)&&!row.applicationId,409,'STATE_CONFLICT','主驾申请当前状态不支持此操作');
}
export async function reviewMainCarRequest(tx:any,actor:StaffActor,id:string,raw:unknown){
 const input=reviewInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 const row=await lockRequest(tx,id);
 return archiveCommand(tx,actor,'maincar-request:'+id,'REVIEW',input,async()=>{
  checkRevision(row,input.revision);
  const updated=await tx.mainCarRequest.update({where:{id},data:{status:input.decision,note:input.note,revision:{increment:1}}});
  await audit(tx,actor.id,'REVIEW','maincar-requests',id,{decision:input.decision,note:input.note});
  return requestDto(tx,updated,true);
 });
}
export async function cancelMainCarRequest(tx:any,scope:CustomerBusinessScope,id:string,raw:unknown){
 const input=cancelInput.parse(raw),row=await lockRequest(tx,id,scope);
 return archiveCommand(tx,{id:scope.customerId,role:'CUSTOMER'},'maincar-request:'+id,'CANCEL',input,async()=>{
  checkRevision(row,input.revision);
  const updated=await tx.mainCarRequest.update({where:{id},data:{status:'CANCELLED',note:input.reason,revision:{increment:1}}});
  await audit(tx,scope.customerId,'CANCEL','maincar-requests',id,{reason:input.reason},'CUSTOMER');
  return requestDto(tx,updated);
 });
}
export async function confirmMainCarVehicle(tx:any,actor:StaffActor,id:string,raw:unknown,clock?:Date):Promise<MainCarRequestDto>{
 const input=confirmInput.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',true);
 const row=await lockRequest(tx,id);
 return archiveCommand(tx,actor,'maincar-request:'+id,'CONFIRM_VEHICLE',input,async()=>{
  checkRevision(row,input.revision);
  ensure(row.status==='IN_REVIEW',409,'STATE_CONFLICT','请先审核主驾申请');
  const snapshot=assertMainCarSnapshot(row.offerSnapshot);
  const offer=await tx.mainCarOfferVersion.findFirst({where:{id:row.offerVersionId,status:'PUBLISHED'}});
  ensure(offer&&(snapshot.baseOfferSnapshotHash??snapshot.snapshotHash)===(await checkOfferSources(tx,offer)).snapshotHash,409,'MAINCAR_SOURCE_CHANGED','申请与来源商品冻结版本不一致');
  await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${row.customerId} FOR UPDATE`;
  await noActiveApplication(tx,row.customerId);
  await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${input.vehicleId} FOR UPDATE`;
  const now=clock??new Date();
  ensure(row.requestedStartDate>=shanghaiDay(now),409,'INVALID_START_DATE','申请起租日已过，请重新核对起租安排');
  ensure((snapshot.stockMode==='MODEL')===('stockHash' in input),409,'MAINCAR_SELECTION_REQUIRED','请按签约商品的车源范围重新选择');
  if('stockHash' in input)await bindMatchedPlan(tx,actor,row,snapshot,input,now);
  const chosen='subscriptionPlanId' in input?input:undefined;
  const {plan,vehicle,sourceHash}=await eligibleMainCarStock(tx,snapshot,input.vehicleId,row.requestedStartDate,chosen,snapshot.billingPolicy?1:row.requestedMonths??undefined,now);
  await requireRequestConsents(tx,row.customerId,row.consents);
  const profile=applicationProfile(await captureCustomerProfileSnapshot(tx,row.customerId,'APPLICATION_SUBMISSION'),null);
  const application=await tx.application.create({data:{businessKind:'LUXURY_MAINCAR',originAppId:row.originAppId,customerId:row.customerId,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile,consents:row.consents,status:'IN_REVIEW',mainCarSnapshot:snapshot,...(isSegmentedMainCar(snapshot)?{mainCarRequestedMonths:row.requestedMonths}:{}),idempotencyKey:'maincar:'+id,requestHash:hash({requestId:id,snapshotHash:snapshot.snapshotHash,vehicleId:vehicle.id,sourceHash,...(isSegmentedMainCar(snapshot)?{requestedMonths:row.requestedMonths}:{})})}});
  const hold=await claimMainCarHold(tx,application);
  const updated=await tx.mainCarRequest.update({where:{id},data:{status:'FIRST_VEHICLE_CONFIRMED',revision:{increment:1},applicationId:application.id,assignedVehicleId:vehicle.id,assignedBy:actor.id,assignedAt:new Date()}});
  await audit(tx,actor.id,'CONFIRM_VEHICLE','maincar-requests',id,{applicationId:application.id,vehicleId:vehicle.id,holdId:hold.id,sourceHash,snapshotHash:snapshot.snapshotHash});
  return requestDto(tx,updated,true);
 });
}
export async function readMainCarRequest(tx:any,id:string,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const row=await tx.mainCarRequest.findFirst({where:{id,...(scope?{customerId:scope.customerId,originAppId:scope.appId}:{})}});
 ensure(row,404,'NOT_FOUND','主驾申请不存在');return requestDto(tx,row,!scope);
}
export async function listMainCarRequests(tx:any,raw:unknown,scope?:CustomerBusinessScope){
 if(scope)requireBusinessKind(scope,'LUXURY_MAINCAR');
 const {page,pageSize,status}=requestQuery.parse(raw);
 const where={OR:[{applicationId:null},{application:{is:{directCheckout:null}}}],...(scope?{customerId:scope.customerId,originAppId:scope.appId}:{}),...(status?{status}:{})};
 const rows=await tx.mainCarRequest.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize});
 return {items:await Promise.all(rows.map((row:any)=>requestDto(tx,row,!scope))),total:await tx.mainCarRequest.count({where}),page,pageSize};
}
