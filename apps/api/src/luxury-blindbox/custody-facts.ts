import {requireRecoveryBridge,type ExchangeHead} from './designation-recovery-policy';
import {ensure} from '../common/errors';
import type {ResumeBridge} from './flex-resume-policy';
import {rotationSchedule} from './rotation-pricing';

export function custodyClock(deliveredAt:Date,segmentEndAt:Date){
 const schedule=rotationSchedule(+deliveredAt,+segmentEndAt);
 return {rotationDueAt:new Date(schedule.rotationDueAt),noticeDueAt:schedule.notifyBy===null?null:new Date(schedule.notifyBy)};
}

type Handover={id:string;orderId:string;customerId:string;vehicleId:string|null;assignmentId:string|null;actualAt:Date|null;
 status:string;completedAt:Date|null;type:string;executionMode:string;confirmationMode:string;readingKm:number};
type Assignment={id:string;orderId:string;customerId:string;vehicleId:string;deliveryHandoverId:string|null;startAt:Date;startReadingKm:number};
export function assertActualDelivery(event:Handover,assignment:Assignment,segment:{startsAt:Date;endsAt:Date},now:Date){
 ensure(event.status==='COMPLETED'&&event.completedAt&&event.actualAt&&event.actualAt<=event.completedAt&&event.completedAt<=now&&
  ['DELIVERY','SWAP_DELIVERY'].includes(event.type)&&event.executionMode==='ELECTRONIC'&&event.confirmationMode==='ONLINE_RECORD'&&
  event.orderId===assignment.orderId&&event.customerId===assignment.customerId&&event.vehicleId===assignment.vehicleId&&
  event.assignmentId===assignment.id&&assignment.deliveryHandoverId===event.id&&+assignment.startAt===+event.actualAt&&
  assignment.startReadingKm===event.readingKm&&segment.startsAt<=event.actualAt&&event.actualAt<segment.endsAt,
  409,'BLIND_BOX_PHYSICAL_DELIVERY_REQUIRED','须核对已完成的本段实车交付、交接凭证与对应车辆分配');
}

type Prior={id:string;vehicleId:string;segmentReservationId:string;returnedAt:Date|null;returnKind:string|null};
export function assertPriorCustody(prior:Prior|null,vehicleId:string,segmentId:string,sourceKey:string,at:Date,exchange?:ExchangeHead|null,resume?:ResumeBridge|null){
 ensure(!prior||prior.returnedAt&&prior.returnedAt<=at,409,'BLIND_BOX_PREVIOUS_RETURN_REQUIRED','原车实际归还后方可起算新车周期');
 if(resume){
  const {designated:d}=resume;
  const received=d?prior?.returnKind==='EXCHANGE_RETURN'&&prior.returnedAt&&exchange?.count===1&&
   exchange.assignmentId===null&&exchange.returnedAt&&prior.returnedAt<=exchange.returnedAt&&exchange.returnedAt<=at&&
   exchange.vehicleId===d.vehicleId&&prior.vehicleId!==d.vehicleId&&+exchange.returnedAt===d.receivedAt:
   !exchange&&prior?.returnKind==='SEGMENT_RETURN';
  ensure(received&&prior&&prior.segmentReservationId===segmentId&&
   resume.reservationId===segmentId&&resume.custodyId===prior.id&&sourceKey===resume.sourceKey&&
   /^resume:[a-f0-9]{64}$/.test(sourceKey)&&+at>=resume.from&&+at<resume.until,
   409,'DRAW_RESUME_CHANGED','请先核对已生效暂停以及本次预约时段');
  return;
 }
 if(prior?.returnKind==='EXCHANGE_RETURN'&&prior.segmentReservationId===segmentId)
  return requireRecoveryBridge(prior,exchange,{vehicleId,segmentId,sourceKey,at});
 ensure(!exchange,409,'BLIND_BOX_RECOVERY_SOURCE','指定换车交接须关联对应的返程配车单');
 if(prior?.segmentReservationId===segmentId){
  ensure(prior.returnKind==='ROTATION'&&prior.vehicleId!==vehicleId&&sourceKey==='rotation:'+prior.id,
   409,'BLIND_BOX_ROTATION_SOURCE','本次须交付与原车不同的实车，并关联原车的轮换配车单');
 }else{
  ensure((!prior||prior.returnKind==='SEGMENT_RETURN')&&sourceKey==='reservation:'+segmentId,
   409,'BLIND_BOX_SEGMENT_SOURCE','重新启用须关联独立的有效用车段及上一段的真实归还');
 }
}
