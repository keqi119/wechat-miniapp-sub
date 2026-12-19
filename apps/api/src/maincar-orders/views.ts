import {initialStatus} from './initial-status';
import {gallery} from './vehicles';
import {reviewChecks} from './checks';
import {expireOne,lockCheckout,pending} from './reservations';
import {z} from 'zod';

export const stages:Record<string,readonly [string,string]>={
 PENDING_REVIEW:['待审核','运营核对资料、车辆及保险'],NEEDS_INFO:['待补充资料','补充资料后重新提交本单'],
 PENDING_SIGNATURE:['待签约','在本单查阅并签署合同'],PENDING_PAYMENT:['待支付','核对并支付首期费用'],
 PENDING_ASSIGNMENT:['待安排交付','等待运营指派交接人员'],HANDOVER:['待交车','交接人员现场验车并上传凭证'],
 CONFIRM_HANDOVER:['待客户确认','核对车辆及实交时间，确认电子交接单'],CONFIRM_START:['待起租确认','等待运营核对实际交付事实'],
 ACTIVE:['订阅中','查看用车与剩余权益'],PAUSED:['暂停中','查看余量或预约恢复'],
 SETTLING:['待结算','核对费用与保证金'],COMPLETED:['已完成','查看结清记录'],
 REJECTED:['已拒绝','预留已释放'],CANCELLED:['已取消','预留已释放'],EXPIRED:['已失效','预留已到期'],EXCEPTION:['待处理','请核对订单异常']
};
export function orderIdentity(row:any,phase=row.phase){
 const [label,next]=stages[phase]??stages.EXCEPTION;
 return {id:row.id,number:row.id,revision:row.revision,phase,label,next,reason:row.reason,expiresAt:row.expiresAt};
}
export async function orderView(tx:any,row:any,staff=false,compact=false){
 const {monthlyFen,depositFen,vehicleSnapshot:v}=row;
 const vehicle={...v,photos:compact?v.photos.slice(0,1):await gallery(tx,v.photos.map((url:string)=>url.split('/').pop()))};
 const progress=await committedStatus(tx,row,staff,compact);
 const view={...orderIdentity(row,progress.phase),...progress,...(row.phase==='APPROVED'&&progress.phase!=='PENDING_SIGNATURE'?{reason:''}:{}),
  activeSince:row.handoverAt??undefined,confirmedAt:row.activatedAt??undefined,
  createdAt:row.createdAt,requestedStartDate:row.requestedStartDate,subscriptionMonths:row.subscriptionMonths,
  fees:{monthlyFen,depositFen,totalFen:monthlyFen+depositFen},vehicle,supplement:row.supplement,
  credit:{documentId:row.credit.documentId,version:row.credit.version},creditDecision:row.credit.decision,offerVersionId:row.offerVersionId,orderId:row.orderId,applicationId:row.applicationId};
 if(!staff)return view;
 const customer=await tx.customer.findUniqueOrThrow({where:{id:row.customerId},select:{id:true,name:true,mobile:true}});
 return {...view,customer,...(!compact&&['PENDING_REVIEW','NEEDS_INFO'].includes(progress.phase)?{checks:await reviewChecks(tx,row)}:{})};
}
async function committedStatus(tx:any,row:any,staff:boolean,compact:boolean){
 if(row.releaseReview)return {phase:'EXCEPTION',label:'预留待核对',reason:'',
  next:staff?'请核对本单预留和实车占用':'请等待平台核对原订单',
  issue:staff?'审核预留已到期，'+row.releaseReview:'车辆预留已到期，平台正在核对，请勿重复下单'};
 if(row.phase!=='APPROVED')return {phase:row.phase};
 const order=await tx.order.findFirstOrThrow({where:{id:row.id,customerId:row.customerId,applicationId:row.applicationId},select:{status:true}});
 const phases:Record<string,string>={AWAITING_SIGNATURE:'PENDING_SIGNATURE',AWAITING_PAYMENT:'PENDING_PAYMENT',AWAITING_HANDOVER:'PENDING_ASSIGNMENT',
  CANCELLED:'CANCELLED',ACTIVE:'ACTIVE',SETTLING:'SETTLING',COMPLETED:'COMPLETED'};
 const phase=phases[order.status]??'EXCEPTION';
 if(phase==='PENDING_ASSIGNMENT'){
  const task=await tx.fieldHandoverTask.findFirst({where:{orderId:row.id,type:'DELIVERY',status:{notIn:['COMPLETED','CANCELLED']}},
    orderBy:{createdAt:'desc'},include:{assignee:{select:{name:true}}}});
  if(!task)return {phase,issue:'交接任务待核对'};
  const handover=task.currentHandoverId?await tx.handover.findFirst({where:{id:task.currentHandoverId,orderId:row.id,customerId:row.customerId,
    fieldTaskId:task.id,vehicleId:task.vehicleId,type:'DELIVERY'}}):null;
  const delivery={...(staff?{taskId:task.id,taskVersion:task.version,assignee:task.assignee?.name}:{}),
   handoverId:handover?.id,revision:handover?.revision,actualAt:handover?.actualAt,readingKm:handover?.readingKm,status:handover?.status};
  if(task.status==='AWAITING_ASSIGNMENT')return {phase,delivery};
  if(handover?.status==='CUSTOMER_CONFIRMED')return {phase:'CONFIRM_START',delivery};
  if(handover?.status==='PUBLISHED')return {phase:'CONFIRM_HANDOVER',delivery};
  return {phase:'HANDOVER',delivery,...(handover?.status==='OBJECTION_SUBMITTED'?{issue:'交接异议待现场核对'}:{})};
 }
 if(phase==='ACTIVE'){
  const sub=await tx.luxurySubscription.findUnique({where:{orderId:row.id}});
  if(sub?.status==='PAUSED')return {phase:'PAUSED'};
  if(sub?.status==='CLOSED')return {phase:'SETTLING'};
  const current=await tx.vehicleAssignment.findFirst({where:{orderId:row.id,status:'ACTIVE'},select:{startReadingKm:true}});
  return {phase,readingKm:current?.startReadingKm};
 }
 if(phase==='PENDING_PAYMENT')return initialStatus(tx,row,staff,compact);
 if(phase==='PENDING_SIGNATURE'){
  if(row.reason&&row.expiresAt<=new Date())return {phase:'EXCEPTION',reason:'',issue:row.reason};
  const job=await tx.mainCarOrderJob.findUnique({where:{checkoutId_action:{checkoutId:row.id,action:'START_SIGNATURE'}}});
  return {phase,signingReady:job?.phase==='DONE',...(job?.lastError?{issue:staff?job.lastError:'合同准备中，系统将自动重试'}:{})};
 }
 return {phase};
}
export async function readOrder(tx:any,id:string,scope?:{customerId:string;appId:string}){
 const row=await lockCheckout(tx,id,scope?.customerId,scope?.appId);
 return orderView(tx,await expireOne(tx,row,new Date(),'DISPLAY'),!scope);
}
const query=z.object({q:z.string().trim().max(80).optional(),page:z.coerce.number().int().positive().max(50000).default(1),
 pageSize:z.coerce.number().int().positive().max(100).default(20)}).strict();
export async function listOrders(tx:any,raw:unknown,scope?:{customerId:string;appId:string}){
 const {page,pageSize,q}=query.parse(raw);
 const owner=scope?{customerId:scope.customerId,originAppId:scope.appId}:{};
 const now=new Date();
 const where={...owner,...(q?{id:{contains:q}}:{})};
 const rows=await tx.mainCarCheckout.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize});
 // Only touch the requested page. Keep the same lock order as checkout expiry.
 const due=rows.filter((r:any)=>pending.includes(r.phase)&&r.expiresAt<=now)
  .sort((a:any,b:any)=>+a.expiresAt-+b.expiresAt||a.id.localeCompare(b.id));
 const refreshed=new Map();
 for(const item of due){
  const current=await lockCheckout(tx,item.id,scope?.customerId,scope?.appId);
  refreshed.set(item.id,await expireOne(tx,current,now,'DISPLAY'));
 }
 const items=await Promise.all(rows.map((row:any)=>orderView(tx,refreshed.get(row.id)??row,!scope,true)));
 return {page,pageSize,items,total:await tx.mainCarCheckout.count({where})};
}
