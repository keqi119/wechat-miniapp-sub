import {requiresMainCarDisclosure} from './r4-disclosure.ts';
import {can} from '../core.ts';
import {mainCarRights} from './models.ts';
import {readR4Disclosure} from './r4-disclosure.ts';

export const scenarios='/admin/luxury/scenarios', cases='/admin/luxury/fulfillment-cases', settlements='/admin/luxury/settlements',schedule='/admin/luxury/schedule';
export const caseRoute='luxury-fulfillment-exceptions',sceneRoute='luxury-scene-bookings',financeRoute='luxury-compensation-settlements';
export const href=(view:string,id:string)=>'#'+view+'?record='+encodeURIComponent(id);
export function settlementRight(user:{role?:string;permissions:string[]}|undefined,write:boolean){
 return !!user&&(write?['FINANCE','ADMIN']:['OPERATIONS','FINANCE','ADMIN']).includes(user.role||'')&&can(user.permissions,'luxury-settlements.'+(write?'write':'read'));
}
export type OrderServicePanel='segments'|'monthly'|'schedule'|'bookings'|'exceptions'|'quarterly'|'renewal'|'swap'|'usage'|'entitlements';
export type ScopedSceneProps={
 orderId?:string;
 selectedRecordId?:string;
 onOpenRecord?:(view:string,id:string)=>void;
 disabled?:boolean;
};
export const orderQueueQuery=(orderId?:string)=>orderId?'&'+new URLSearchParams({orderId}):'';
export const orderQueueKey=(permission:string,path:string,orderId?:string)=>permission+':'+path+(orderId?'?'+new URLSearchParams({orderId}):'');
export function verifyOrderRecord<T>(row:T,orderId?:string,recordId?:string,idField='id'):T{
 if(!orderId)return row;
 const value=row as Row;
 if(value?.orderId!==orderId||(recordId!==undefined&&value?.[idField]!==recordId))throw Error('返回的业务记录与当前订单不一致，请刷新核对');
 return row;
}
export function verifyOrderPage<T extends {items:unknown[]}>(page:T,orderId?:string,path?:string):T{
 if(!orderId)return page;
 if(!Array.isArray(page?.items))throw Error('当前订单的列表资料无效，请重新读取');
 for(const item of page.items)verifyOrderRecord(path===schedule?(item as ScheduleRow)?.scenario:item,orderId);
 return page;
}
export function verifySceneAmendments<T>(page:T,bookingId:string):T{
 const items=(page as Row)?.items;
 if(!Array.isArray(items)||items.some(item=>item?.bookingId!==bookingId))throw Error('补充约定与当前预约不一致，请刷新核对');
 return page;
}
export function orderServicePanels(kind:unknown,user:{role?:string;permissions:string[]}|undefined,managed:boolean,segmented=false):OrderServicePanel[]{
 const panels:OrderServicePanel[]=[];
 const permitted=(p:string)=>can(user?.permissions||[],p);
 if(kind==='LUXURY_MAINCAR'||kind==='LUXURY_LEGACY'){
  if(kind==='LUXURY_MAINCAR'&&mainCarRights(user).read){if(segmented)panels.push('segments');panels.push('schedule','bookings','exceptions');}
  if(permitted('usage-periods.read'))panels.push(segmented?'monthly':'quarterly');
  return panels;
 }
 if(kind!=='STANDARD_SUBSCRIPTION')return panels;
 if(permitted('order-changes.read')){
  if(managed&&['ADMIN','OPERATIONS','FINANCE'].includes(user?.role||''))panels.push('renewal');
  if(['ADMIN','OPERATIONS','FINANCE','SUPPORT'].includes(user?.role||''))panels.push('swap');
 }
 if(permitted('usage-periods.read'))panels.push('usage');
 if(permitted('entitlements.read'))panels.push('entitlements');
 return panels;
}
export type QuarterlyMileage={
 settlementScope:'QUARTER';status:'READINGS_REQUIRED'|'SETTLED';quarterMonths:number;quarterAllowanceKm:number;
 confirmedUsedKm:number;remainingAllowanceKm:number;unsettledPeriodIds:string[];
 settlement:null|{id:string;startDate:string;effectiveEndDate:string;excessKm:number;excessAmount:number;billId:string|null};
};
export function readQuarterlyMileage(account:Row,orderId:string,expected=false):QuarterlyMileage|undefined{
 verifyOrderRecord(account,orderId);
 const quarter=account.quarterlyUsage;
 if(!expected&&account.settlementScope!=='QUARTER'&&!quarter)return;
 const count=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>=0;
 const settled=quarter?.settlement;
 if(quarter?.settlementScope!=='QUARTER'||!count(quarter.quarterMonths)||!quarter.quarterMonths||
  ![quarter.quarterAllowanceKm,quarter.confirmedUsedKm,quarter.remainingAllowanceKm].every(count)||
  !Array.isArray(quarter.unsettledPeriodIds)||!Array.isArray(account.periods)||
  (quarter.status==='SETTLED'?(!settled||!count(settled.excessAmount)||!count(settled.excessKm)):quarter.status!=='READINGS_REQUIRED'||settled!==null))
  throw Error('季度里程来源待核对，请重新读取');
 for(const period of account.periods)verifyOrderRecord(period,orderId);
 return quarter;
}
export function holdLabel(h:{exclusive:boolean;awaitingRelease:boolean}){return h.exclusive?h.awaitingRelease?'已过报价截止，仍独占':'当前独占':'已释放记录';}
export type Fact={id:string;kind:string;sourceHash:string;source:Record<string,any>};
export function deferralOptions(facts:Fact[]){
 return facts.filter(f=>f.kind==='CUSTOMER_DEFERRED'&&facts.some(n=>n.kind==='READY_NOTICE'&&n.id===f.source.notice?.id&&n.sourceHash===f.source.notice?.hash));
}
export function iso(value:string){
 const zoned=/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(value)?value+'+08:00':value;
 if(!value||!Number.isFinite(Date.parse(zoned)))throw Error('请填写有效的完整日期和时间');
 return new Date(zoned).toISOString();
}
export const inputDate=(value:string)=>new Date(Date.parse(value)+8*60*60*1000).toISOString().slice(0,-1);
export function buildSceneQuote(v:Record<string,string>,revision:number,serviceEndAt:string,reason:string,now=Date.now(),documentRelease?:string){
 const startAt=iso(v.startAt),endAt=iso(v.endAt),expiresAt=iso(v.expiresAt);
 if(Date.parse(startAt)<now||endAt<=startAt||Date.parse(endAt)>Date.parse(serviceEndAt)||Date.parse(expiresAt)<=now)throw Error('请核对出程、返程、当前服务截止及报价截止时间');
 if(reason==='CUSTOMER_SCENE'){
  const days=(Date.parse(endAt)-Date.parse(startAt))/86_400_000;
  if(!Number.isInteger(days)||days<3||days>14)throw Error('客户预约须为3至14个完整24小时');
 }else if(reason!=='PROVIDER_REPLACEMENT')throw Error('预约来源待核对');
 const restore=Date.parse(endAt)<Date.parse(serviceEndAt);
 if(!v.sceneVehicleId||(restore&&(!v.returnVehicleId||v.sceneVehicleId===v.returnVehicleId)))throw Error('请分别选择所需实车');
 if(!v.distanceEvidenceId||!/^\d+$/.test(v.distanceMeters)||!Number.isSafeInteger(Number(v.distanceMeters))||!['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING'].includes(v.region))throw Error('请核定区域、整数米数及运距原件');
 return {revision,startAt,endAt,expiresAt,sceneVehicleId:v.sceneVehicleId,...(restore?{returnVehicleId:v.returnVehicleId}:{}),distanceMeters:Number(v.distanceMeters),distanceEvidenceId:v.distanceEvidenceId,region:v.region,
  ...(reason==='CUSTOMER_SCENE'&&requiresMainCarDisclosure(documentRelease)?{r4Disclosure:readR4Disclosure(v)}:{})};
}
export type Row=Record<string,any>;
export type Hold={id:string;vehicleId:string;role:string;exclusive:boolean;awaitingRelease:boolean;expiresAt?:string;status:string};
export type ScheduleRow={scenario:Row;holds:Hold[]};
export const ref=(f:Fact)=>({id:f.id,hash:f.sourceHash});
export const nameOf=(value:string)=>names[value]||value;
const names:Record<string,string>={TERMINATED:'已实际解除',TERMINATION_EXIT:'已生效解除',ACCEPTED:'同意',DISPUTED:'提出异议',ELECTRONIC_IDENTITY_REQUIRED:'待核验客户电子身份',PAYOUT_ACCOUNT_REQUIRED:'待客户绑定收款账号',PAYOUT_ORIGINAL_RESULT_REQUIRED:'待追踪原笔银行结果',INDEPENDENT_FINANCE_REQUIRED:'须由独立财务人员核验',SETTLEMENT_CONFIRMATION_REQUIRED:'须先完成复核及客户确认',CUSTOMER_SCENE:'客户预约',PROVIDER_REPLACEMENT:'故障／保养替换',RESTORE_MAINCAR:'恢复主驾',END_SEGMENT:'结束本次用车，年度资格保留',END_SUBSCRIPTION:'到期归还',OUTBOUND:'出程',RETURN:'返程',DRAFT:'待报价',PUBLISHED:'已发布',AWAITING_CONFIRMATION:'待客户确认',AWAITING_SIGNATURE:'待签署',AWAITING_FINANCE:'待财务办理',APPLIED:'已生效',CANCELLED:'已撤回',CONFIRMED:'已确认',PROPOSED:'待复核',REVIEWED:'待客户回应',EXECUTED:'已执行',CUSTOMER_CONFIRMED:'客户已确认',INVALIDATED:'来源变化，原确认已失效',CUSTOMER_LATE:'客户迟还',PLATFORM_CANNOT_RECEIVE:'平台无法接收',CUSTOMER_DEFERRED_HANDOVER:'客户要求延后交接',PLATFORM_RESTORE_DELAY:'平台延迟恢复',READY_NOTICE:'车辆备妥通知',CUSTOMER_DEFERRED:'客户延期回应',RESPONSIBILITY:'责任区间',TEMPORARY_ACCEPTED:'客户接受临代',TEMPORARY_DECLINED:'客户拒绝临代',TEMPORARY_OFFER:'临代方案',TEMPORARY_DELIVERY:'实际临代交付',EXIT_REQUESTED:'客户申请解除',NATURAL_EXPIRY:'自然到期',RETURN_EXTENSION:'延长返程期限',PERMANENT_MAINCAR_CHANGE:'永久变更主驾标准',RESERVED:'待办理',UNKNOWN:'待追踪原结果',FAILED:'失败',RECORDED:'待独立核验'};
