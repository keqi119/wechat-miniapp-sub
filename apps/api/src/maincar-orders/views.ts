import {usageProgress} from './usage-progress';
import {deliveryProgress,firstDeliveryRecord} from './delivery-progress';
import {signingProgress} from './signing-progress';
import {initialStatus} from './initial-status';
import {orderRefundProgress,settlementStep} from './refund-progress';
import {isMonthlySubscription} from '../luxury-subscription/monthly-source';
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
export async function orderView(tx:any,row:any,staff=false,compact=false,reviewerId?:string){
 const {monthlyFen,depositFen,vehicleSnapshot:v}=row;
 const vehicle={...v,photos:compact?v.photos.slice(0,1):await gallery(tx,v.photos.map((url:string)=>url.split('/').pop()))};
 const progress=await committedStatus(tx,row,staff,compact);
 const view={...orderIdentity(row,progress.phase),...progress,...(row.phase==='APPROVED'&&progress.phase!=='PENDING_SIGNATURE'?{reason:''}:{}),
  ...(!compact&&row.handoverAt&&row.activatedAt&&['ACTIVE','PAUSED','SETTLING','COMPLETED'].includes(progress.phase)?await firstDeliveryRecord(tx,row):{}),
  activeSince:row.handoverAt??undefined,confirmedAt:row.activatedAt??undefined,
  createdAt:row.createdAt,requestedStartDate:row.requestedStartDate,subscriptionMonths:row.subscriptionMonths,
  fees:{monthlyFen,depositFen,totalFen:monthlyFen+depositFen},vehicle,supplement:row.supplement,
  credit:{documentId:row.credit.documentId,version:row.credit.version},creditDecision:row.credit.decision,offerVersionId:row.offerVersionId,orderId:row.orderId,applicationId:row.applicationId};
 if(!staff)return view;
 const customer=await tx.customer.findUniqueOrThrow({where:{id:row.customerId},select:{id:true,name:true,mobile:true}});
 return {...view,customer,...(!compact&&['PENDING_REVIEW','NEEDS_INFO'].includes(progress.phase)?{checks:await reviewChecks(tx,row,new Date(),reviewerId)}:{})};
}
async function committedStatus(tx:any,row:any,staff:boolean,compact:boolean){
 if(row.releaseReview)return {phase:'EXCEPTION',label:'预留待核对',reason:'',
  next:staff?'请核对本单预留和实车占用':'请等待平台核对原订单',
  issue:staff?'审核预留已到期，'+row.releaseReview:'车辆预留已到期，平台正在核对，请勿重复下单'};
 if(row.phase!=='APPROVED')return {phase:row.phase};
 const order=await tx.order.findFirstOrThrow({where:{id:row.id,customerId:row.customerId,applicationId:row.applicationId},select:{status:true,serviceAnchor:true}});
 const phases:Record<string,string>={AWAITING_SIGNATURE:'PENDING_SIGNATURE',AWAITING_PAYMENT:'PENDING_PAYMENT',AWAITING_HANDOVER:'PENDING_ASSIGNMENT',
  CANCELLED:'CANCELLED',ACTIVE:'ACTIVE',SETTLING:'SETTLING',COMPLETED:'COMPLETED'};
 const phase=phases[order.status]??'EXCEPTION';
 // A confirmed resumption goes through the order's payment and handover
 // states again. Neither the first pair of bills nor the first receipt applies.
 if(phase==='PENDING_ASSIGNMENT'||phase==='PENDING_PAYMENT'){
  const resumed=!!(order.serviceAnchor&&row.handoverAt&&row.activatedAt);
  if(!resumed&&(order.serviceAnchor||row.handoverAt||row.activatedAt))
   return {phase:'EXCEPTION',label:'交付记录待核对',next:'请核对首次交付记录'};
  if(resumed){
   const {step,data}=await usageProgress(tx,row,true,compact,staff);
   if(step)return {...step,...data};
   if(phase==='PENDING_ASSIGNMENT')return {...await deliveryProgress(tx,row,staff,compact,true),...data};
   return {phase:'PAUSED',label:'恢复用车待核对',next:'请通过账单与履约记录核对本次用车费用和交付安排',...data};
  }
  if(phase==='PENDING_ASSIGNMENT')return deliveryProgress(tx,row,staff,compact,false);
  return initialStatus(tx,row,staff,compact);
 }
 if(phase==='ACTIVE'){
  const sub=await tx.luxurySubscription.findUnique({where:{orderId:row.id}});
  if(sub?.status==='CLOSED')return {phase:'SETTLING'};
  const paused=sub?.status==='PAUSED';
  const {step,data}=await usageProgress(tx,row,paused,compact,staff);
  if(paused&&(!step||step.phase==='SETTLING')&&!sub.closedAt&&isMonthlySubscription(sub)&&
    sub.orderId===row.id&&sub.customerId===row.customerId){
   const settlement=await settlementStep(tx,sub);
   if(settlement)return {phase:'SETTLING',...settlement,...data};
  }
  if(step)return {...step,...data};
  if(paused)return {phase:'PAUSED',...data};
  const current=await tx.vehicleAssignment.findFirst({where:{orderId:row.id,status:'ACTIVE'},select:{startReadingKm:true}});
  return {phase,readingKm:current?.startReadingKm,...data};
 }
 // The post-activation settlement ledger does not apply to a checkout
 // closed before the first delivery or to orders without a start record.
 if(!compact&&row.handoverAt&&row.activatedAt&&(phase==='SETTLING'||phase==='COMPLETED'))
  return orderRefundProgress(tx,row,phase);
 if(phase==='PENDING_SIGNATURE')return signingProgress(tx,row,staff,compact);
 return {phase};
}
export async function readOrder(tx:any,id:string,scope?:{customerId:string;appId:string},reviewerId?:string){
 const row=await lockCheckout(tx,id,scope?.customerId,scope?.appId);
 return orderView(tx,await expireOne(tx,row,new Date(),'DISPLAY'),!scope,false,reviewerId);
}
const query=z.object({q:z.string().trim().max(80).optional(),page:z.coerce.number().int().positive().max(50000).default(1),
 pageSize:z.coerce.number().int().positive().max(100).default(20)}).strict();
export async function listOrders(tx:any,raw:unknown,scope?:{customerId:string;appId:string}){
 const {page,pageSize,q,queue}=scope?{...query.parse(raw),queue:undefined}:
  query.extend({queue:z.enum(['open','closed']).optional()}).parse(raw);
 const owner=scope?{customerId:scope.customerId,originAppId:scope.appId}:{};
 const now=new Date();
 const grouped=queue?{orderId:null,phase:queue==='open'?{in:pending}:{notIn:pending}}:{};
 const where={...owner,...grouped,...(q?{id:{contains:q,mode:'insensitive'}}:{})};
 const rows=await tx.mainCarCheckout.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize});
 // Only touch the requested page. Keep the same lock order as checkout expiry.
 const due=rows.filter((r:any)=>pending.includes(r.phase)&&r.expiresAt<=now)
  .sort((a:any,b:any)=>+a.expiresAt-+b.expiresAt||a.id.localeCompare(b.id));
 const refreshed=new Map();
 for(const item of due){
  const current=await lockCheckout(tx,item.id,scope?.customerId,scope?.appId);
  refreshed.set(item.id,await expireOne(tx,current,now,'DISPLAY'));
 }
 // A row can move to closed when its hold expires during this read. Refill
 // the page after that transition so items, totals and the next page agree.
 const pageRows=queue&&due.length?await tx.mainCarCheckout.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize}):rows;
 const items=await Promise.all(pageRows.map((row:any)=>orderView(tx,refreshed.get(row.id)??row,!scope,true)));
 return {page,pageSize,items,total:await tx.mainCarCheckout.count({where})};
}
