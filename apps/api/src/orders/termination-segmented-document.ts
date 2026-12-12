import {ensure} from '../common/errors';
import {subscriptionSource,assertSegmentSource} from '../luxury-subscription/read';
import {readSceneServiceSource} from '../luxury-scenarios/service-source';
import {readCompletedSegmentCustody} from '../luxury-subscription/scene-return';
import {dayValue} from '../luxury-subscription/rules';

/** The confirmed observation cutoff is stable when an actual later return occurs. */
export async function readSegmentedTerminationDocument(tx:any,source:any,asOf:Date){
 if(source.pin.policyVersion!=='LUXURY_MAINCAR_SEGMENTED_V1')return null;
 const {order,subscription}=await subscriptionSource(tx,source.order.id),pin=source.pin;
 ensure(subscription.id===pin.subscriptionId&&subscription.snapshotHash===pin.subscriptionSnapshotHash&&Number.isFinite(+asOf)&&asOf<=new Date(),409,'TERMINATION_SOURCE_CHANGED');
 const rows=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:subscription.id,createdAt:{lte:asOf}},orderBy:{sequence:'asc'}}),segments=[];
 for(const row of rows){
  assertSegmentSource(row,subscription);
  const delivered=row.actualDeliveryAt&&row.actualDeliveryAt<=asOf,returned=delivered&&row.actualReturnAt&&row.actualReturnAt<=asOf;
  if(delivered)await readSceneServiceSource(tx,order,row.id);
  const receipt=returned?await readCompletedSegmentCustody(tx,order,row):null;
  segments.push({id:row.id,sequence:row.sequence,snapshotHash:row.snapshotHash,months:row.months,startDate:dayValue(row.startDate),endDate:dayValue(row.endDate),actualDeliveryAt:delivered?row.actualDeliveryAt.toISOString():null,deliveryHandoverId:delivered?row.deliveryHandoverId:null,actualReturnAt:returned?row.actualReturnAt.toISOString():null,returnHandoverId:returned?row.returnHandoverId:null,receipt});
 }
 return {schema:'LUXURY_SEGMENTED_TERMINATION_V1',subscriptionId:subscription.id,subscriptionSnapshotHash:subscription.snapshotHash,asOf:asOf.toISOString(),contractEffectiveAt:subscription.contractEffectiveAt.toISOString(),validUntil:subscription.validUntil.toISOString(),minimumPaidMonths:subscription.minimumPaidMonths,monthlyFeeAmount:subscription.monthlyFeeAmount,originalVehicleIdentification:order.finalPlanSnapshot.commercialTerms.vehicleIdentification,segments};
}
const time=(value:string)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）';
export function segmentedTerminationFactsText(s:any,p:any){
 ensure(s?.schema==='LUXURY_SEGMENTED_TERMINATION_V1'&&s.minimumPaidMonths===3&&Number.isSafeInteger(s.monthlyFeeAmount)&&s.monthlyFeeAmount>0&&Array.isArray(s.segments),409,'TERMINATION_SOURCE_CHANGED');
 const actual=s.segments.filter((r:any)=>r.actualDeliveryAt),parts=s.segments.map((r:any)=>`第${r.sequence}段（${r.id}），预约${r.months}个月，${r.startDate}至${r.endDate}（止日不含）；${r.actualDeliveryAt?'实际交车'+time(r.actualDeliveryAt):'尚未实际交车'}；${r.actualReturnAt?'实际归还'+time(r.actualReturnAt):r.actualDeliveryAt?'尚无实际归还':'未发生实际用车'}`);
 return `原合同车辆约定：${s.originalVehicleIdentification}。年度资格自合同生效${time(s.contractEffectiveAt)}起至${time(s.validUntil)}止；最低付费承诺3个月，锁定含税月费${(s.monthlyFeeAmount/100).toFixed(2)}元。客户确认本终止方案时（${time(s.asOf)}）${actual.length?'已有'+actual.length+'段实际交车':'尚无实际交车'}；${parts.join('；')||'无已建立的用车段'}。原因${p.reason}（${p.reasonKind}）；终止范围为本单剩余年度用车资格及尚未履行部分。计划办理时间${time(p.plannedReturnAt)}，地点${p.returnPlace}；实际交还车、里程及财务结清按真实发生的凭据另行关联，年度生效时刻不作为实际交车时刻。`;
}
export function segmentedTerminationFinancialText(s:any,p:any){
 const fee=(s.monthlyFeeAmount/100).toFixed(2)+'元';
 return `${p.reasonKind==='PERSONAL'?`非出租方或平台违约的整体自愿提前解约，经同意收车并结清已发生费用后，提前解约补偿为一个锁定主驾月费${fee}，最高不超过剩余未履行租金；正常分段暂停不适用该补偿`:'本次不适用客户个人原因提前解约补偿，依法或依约核定责任及费用'}。未履行租金基于最低三个月付费承诺及可核验的各段实际履行核定；不足完整服务月的解除核算使用该服务月真实时长，此前保留资格并已按整月规则结算的月份不重新拆算，已确认责任减免不重复计收。本次依法或依约提前解除结清的同一未履行部分，不再按届满路径重复补收。押金按整个订阅统一结算，无争议应退余额及应付客户的补偿退款在结算确认后7个工作日内支付，争议仅合理保留有凭据的对应金额。`;
}
