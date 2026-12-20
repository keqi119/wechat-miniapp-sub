import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {monthlyFunding,monthlyRentBills} from '../luxury-subscription/monthly-rent';
import {isMonthlySubscription} from '../luxury-subscription/monthly-source';
import {assertSegmentSource,subscriptionSource} from '../luxury-subscription/read';
import {dayValue} from '../luxury-subscription/rules';

export function usageStep(segment:any,paused:boolean,status?:string){
 if(segment?.status==='CANCEL_REQUESTED')
  return {phase:'PAUSED',label:'恢复预约取消待核对',next:'等待平台核对取消申请，期间不交车'};
 if(status==='RETURN_REVIEW')
  return {phase:'PAUSED',label:'还车与暂停待核对',next:'请核对收车记录与暂停审批，暂不重复预约'};
 if(status==='EXHAUSTED'||status==='EXPIRED')
  return paused?{phase:'SETTLING',label:'待结算',next:'请核对本单用车费用和保证金'}
   :{phase:'ACTIVE',label:'待还车',next:'请安排实际还车并核对本单费用'};
 if(segment?.status==='REQUESTED'&&paused)
  return {phase:'PAUSED',label:'恢复预约待确认',next:'等待平台确认交付安排，交车后接续已付时长'};
 if(!paused&&segment?.status==='ACTIVE'&&segment.returnRequestedAt){
  if(segment.pauseApprovedAt)return {phase:'ACTIVE',label:'暂停已同意，待收车',next:'平台实际收车前继续计时，请按约定交还车辆'};
  return {phase:'ACTIVE',label:'暂停待审核',next:'平台同意并实际收车前继续计时'};
 }
 return null;
}

// Lists only need the current request. An order detail reads the same frozen
// subscription, periods and net payments as the customer entitlement page.
export async function usageProgress(tx:any,row:any,paused:boolean,compact:boolean,staff:boolean){
 const where={orderId:row.id,customerId:row.customerId};
 if(compact){
  const segment=await tx.luxuryServiceSegment.findFirst({where:{...where,status:{in:['REQUESTED','CANCEL_REQUESTED','ACTIVE']}},
   orderBy:{sequence:'desc'},select:{status:true,returnRequestedAt:true,pauseApprovedAt:true}});
  return {step:usageStep(segment,paused),data:{}};
 }
 try{
  const {subscription:s,order}=await subscriptionSource(tx,row.id);
  ensure(isMonthlySubscription(s)&&s.customerId===row.customerId&&s.availableMonths===row.subscriptionMonths&&
    s.monthlyFeeAmount===row.monthlyFen&&s.depositRequiredAmount===row.depositFen,409,'MAINCAR_USE_SOURCE','请核对签约方案与原订单');
  if(s.closedAt)return {step:{phase:'SETTLING',next:'请核对本单结算与退款记录'},data:{}};
  const segments=await tx.luxuryServiceSegment.findMany({where:{...where,subscriptionId:s.id},orderBy:{sequence:'asc'},include:{responsibilitySettlement:true}});
  for(const entry of segments)assertSegmentSource(entry,s);
  const now=new Date();
  const {balance,payment}=monthlyFunding(s,segments,await monthlyRentBills(tx,s),now);
  ensure(balance.startedAt&&+row.handoverAt===+balance.startedAt,409,'MAINCAR_USE_START','请核对首次实际交车记录');
  const current=segments.find((v:any)=>['ACTIVE','REQUESTED','CONFIRMED','CANCEL_REQUESTED'].includes(v.status));
  let deliveryCar, reservedPlate;
  if(current?.status==='CONFIRMED'){
   ensure(current.vehicleId===order.vehicleId&&current.snapshot.vehicleId===order.vehicleId,
    409,'MAINCAR_USE_VEHICLE','请核对恢复预约车辆');
   const car=await tx.vehicle.findUniqueOrThrow({where:{id:current.vehicleId},
    select:{brand:true,model:true,year:true,plateNumber:staff,modelDefinition:{select:{brand:true,name:true}}}});
   deliveryCar={brand:car.modelDefinition?.brand??car.brand,model:car.modelDefinition?.name??car.model,year:car.year};
   if(staff)reservedPlate=car.plateNumber||undefined;
  }
  const usage={deliveryCar,status:balance.status,asOf:now,validUntil:balance.validUntil,remainingMs:balance.remainingMs,
   prepaidRemainingMs:payment.prepaidRemainingMs,nextDueAt:payment.nextDueAt,
   requestedReturnDate:current?.status==='ACTIVE'&&current.requestedReturnDate?dayValue(current.requestedReturnDate):undefined,
   requestedStartDate:current&&current.status!=='ACTIVE'?dayValue(current.requestedStartDate):undefined};
  return {step:usageStep(current,paused,balance.status),data:{usage,...(reservedPlate?{reservedPlate}:{})}};
 }catch(error){
  if(!(error instanceof HttpException)||error.getStatus()>=500)throw error;
  return {step:{phase:'EXCEPTION',label:'用车权益待核对',next:'请核对本单用车与账单记录',
   issue:staff?'请核对原单方案、交还凭据与实收月费':'暂时无法确认剩余时长，请稍后重试'},data:{}};
 }
}
