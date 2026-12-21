import {verifyDeliveryInsurance} from './handover-insurance';
import {HttpException} from '@nestjs/common';
import {readContractReady} from '../offline-documents/readiness';
import {onlineHandoverReadiness} from '../operations/online-handover';
import {readDeliveryBusinessReady} from '../orders/business-gates';
import {readDeliveryFunding} from '../orders/readiness';
import {currentDeliveryMatches,currentDeliverySegment,deliveryTaskMatches,realDeliveryTime} from './delivery';

function review(staff:boolean,issue:string,started=false){
 return {phase:'EXCEPTION',label:started?'起租条件待核对':'交接待核对',
  issue:staff?issue:'平台正在核对本次交接，请勿重复确认',
  next:staff?'请核对本单交接任务和交付条件':'核对后可在本单查看进度'};
}
function deliveryRecord(h:any){
 return {handoverId:h.id,revision:h.revision,status:h.status,actualAt:h.actualAt,
  readingKm:h.readingKm,customerConfirmedAt:h.confirmedAt??undefined,canStart:false};
}

// Check the detail without taking the write locks in deliveryReady. Completing
// the handover always rechecks the source files and current facts in the transaction.
async function deliveryIssues(tx:any,order:any,h:any,now:Date){
 const issues:string[]=[];
 try{
  const id=order.id;
  const vehicle=await tx.vehicle.findUnique({where:{id:order.vehicleId},select:{reservedOrderId:true,status:true,mileageKm:true}});
  if(vehicle?.reservedOrderId!==id||vehicle.status!=='RESERVED')issues.push('待交车辆已不归属当前订单');
  else if(h&&h.readingKm<Math.max(order.confirmedMileageKm,vehicle.mileageKm))issues.push('交接里程低于车辆已确认里程');
  if(await tx.orderChange.count({where:{orderId:id,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}))issues.push('订单变更尚未完成');
  if(!(await readContractReady(tx,id,'DELIVERY')).ready)issues.push('签约归档或合同履约授权待核对');
  if(!(await readDeliveryFunding(tx,order)).ready)issues.push(order.serviceAnchor?'本次用车的预付余额和履约保证金待核对':'首月订阅费或履约保证金到账状态待核对');
  const gate=await readDeliveryBusinessReady(tx,id,h?.actualAt,now);
  if(gate.ready&&h)await verifyDeliveryInsurance(tx,h);
  if(!gate.ready)issues.push(gate.blockers.map(b=>b.label).join('。')||'交付条件未核实');
 }catch(error){
  if(!(error instanceof HttpException)||error.getStatus()>=500)throw error;
  issues.push((error.getResponse() as any)?.error?.message||'交付条件未核实');
 }
 return [...new Set(issues)].join('。');
}

export async function deliveryProgress(tx:any,row:any,staff:boolean,compact:boolean,resumed:boolean){
 const now=new Date();
 const order=await tx.order.findUniqueOrThrow({where:{id:row.id}});
 const tasks=await tx.fieldHandoverTask.findMany({where:{orderId:row.id,type:'DELIVERY',status:{notIn:['COMPLETED','CANCELLED']}},
  take:2,include:staff?{assignee:{select:{name:true}}}:undefined});
 const task=tasks[0];
 if(order.businessKind!=='LUXURY_MAINCAR'||order.customerId!==row.customerId||!!order.serviceAnchor!==resumed||
  (!resumed&&row.vehicleId!==order.vehicleId))return review(staff,'交付资料与当前订单不一致');
 if(resumed&&!tasks.length)return {phase:'PENDING_ASSIGNMENT',label:'恢复交车待安排',next:'预约已确认，等待本次交车安排'};
 if(tasks.length!==1||!deliveryTaskMatches(order,task))return review(staff,'待交车辆或现场任务与当前订单不一致');
 const segment=await currentDeliverySegment(tx,order,task);
 if(!segment)return review(staff,'现场任务未对应本单唯一已确认用车段');
 const current=await tx.handover.findMany({where:{orderId:row.id,type:'DELIVERY',luxurySegmentId:segment.id,status:{not:'SUPERSEDED'}},take:2});
 const h=current[0];
 if(current.length>1||(h?!currentDeliveryMatches(order,task,h):!!task.currentHandoverId))
  return review(staff,'当前交接单与现场任务不一致，请核对本版交接单');
 const assignment=staff?{taskId:task.id,taskVersion:task.version,assignee:task.assignee?.name}:{};
 if(!h){
  const pending=task.status==='AWAITING_ASSIGNMENT'&&!task.assigneeId;
  if(!pending&&(task.status!=='ASSIGNED'||!task.assigneeId))return review(staff,'现场任务指派信息待核对');
  const issue=!compact&&await deliveryIssues(tx,order,null,now);
  if(issue)return review(staff,issue);
  return {phase:pending?'PENDING_ASSIGNMENT':'HANDOVER',...(resumed?{label:pending?'恢复交车待安排':'恢复用车待交车'}:{}),delivery:{...assignment,...(resumed?{resumed:true}:{}),canStart:false}};
 }
 const state=onlineHandoverReadiness(h,row.customerId);
 const delivery={...assignment,...deliveryRecord(h),...(resumed?{resumed:true}:{})};
 if(state.stage==='OBJECTION_SUBMITTED')return {phase:'HANDOVER',label:'交接异议处理中',delivery,
  next:staff?'请由现场人员核对异议并提交修订版':'请等待现场人员核对，修订后重新确认交接单'};
 if(state.stage==='FACTS_PENDING')return {phase:'CONFIRM_HANDOVER',delivery,
  ...(h.revision>1?{next:staff?'已修订，等待客户重新确认本版交接单':'交接单已修订，请重新核对本版资料并确认'}:{})};
 if(h.status==='CUSTOMER_CONFIRMED'&&(!h.confirmedAt||h.confirmedAt<h.actualAt||h.confirmedAt>now))
  return review(staff,'客户确认时间与实际交付时间不一致，请核对本版确认记录',true);
 if(state.stage!=='WAITING_COMPLETION')return review(staff,'当前交接单或客户确认凭据与本版不一致');
 if(!realDeliveryTime(segment,task,h.actualAt,now)||!(h.confirmedAt>=h.actualAt&&h.confirmedAt<=now))
  return review(staff,'客户确认时间或实际交付时间与本次交接不一致',true);
 const issue=!compact&&await deliveryIssues(tx,order,h,now);
 if(issue)return {...review(staff,issue,true),delivery};
 return {phase:'CONFIRM_START',...(resumed?{label:'待确认恢复用车'}:{}),delivery:{...delivery,canStart:staff&&!compact}};
}

// Locate the original receipt even after the customer has returned or changed cars.
export async function firstDeliveryRecord(tx:any,row:any){
 const h=await tx.handover.findFirst({where:{orderId:row.id,customerId:row.customerId,vehicleId:row.vehicleId,
  type:'DELIVERY',status:'COMPLETED',actualAt:row.handoverAt,completedAt:row.activatedAt}});
 return h&&onlineHandoverReadiness(h,row.customerId).stage==='RECORDED'?{delivery:deliveryRecord(h)}:{};
}
