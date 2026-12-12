import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {z} from 'zod';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {prepareBlindBoxRotation} from './rotation-service';
import {rotationAction,rotationNoticeReceipt,rotationProof} from './rotation-policy';
import {blindBoxKind} from './reservations';
import {blindBoxDrawStore} from './store';
import {publicCandidates} from './draw';
import {readEffectiveRotationDeadline} from './retention-policy';

const acknowledgeInput=z.object({
 revision:z.number().int().nonnegative(),candidateFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const requireDrawOpen=()=>ensure(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true',503,
 'BLIND_BOX_TRANSACTIONS_DISABLED','随机配车暂未开放');

@Controller()
export class LuxuryBlindBoxRotationController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Post('admin/luxury/blind-box/orders/:id/rotations')
 prepare(@Param('id') orderId:string,@Body() body:unknown,@Req() request:unknown){
  requireDrawOpen();
  const command=rotationAction.parse(body);
  return this.db.serial(async tx=>{
   const current=await staffActor(tx,request,true);
   return prepareBlindBoxRotation(tx,orderId,command,current.id,new Date());
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/allocations')
 async list(@Param('id') orderId:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   const owner=await customerScope(tx,request);
   const order=await tx.order.findFirst({where:{
    id:orderId,customerId:owner.customerId,originAppId:owner.appId,businessKind:blindBoxKind,
   },select:{id:true,status:true,currentAssignmentId:true}});
   ensure(order,404,'NOT_FOUND','未找到本订单');
   const rows=await tx.luxuryBlindBoxAllocation.findMany({where:{
    orderId,customerId:owner.customerId,appId:owner.appId,status:{in:['READY','DRAWN','CONFIRMED']},contract:{status:'SIGNED'},
   },orderBy:[{createdAt:'desc'},{id:'desc'}],include:{draws:{orderBy:{revision:'desc'},take:1},
    handovers:{where:{customerId:owner.customerId,status:{in:['PUBLISHED','CUSTOMER_CONFIRMED','COMPLETED','OBJECTION_SUBMITTED']}},
     select:{id:true,status:true,blindBoxLeg:true},orderBy:{createdAt:'desc'}}}});
   const items=[];
   const now=new Date();
   for(const row of rows){
    const parsed=rotationProof.safeParse(row.readinessSnapshot);
    const rotation=row.sourceKey.startsWith('rotation:');
    if(rotation&&(!parsed.success||row.sourceKey!=='rotation:'+parsed.data.custodyId))continue;
    const current=parsed.success?await tx.luxuryBlindBoxCustody.findFirst({where:{
     id:parsed.data.custodyId,contractId:row.contractId,orderId,customerId:owner.customerId,
    }}):null;
    if(rotation&&!current)continue;
    if(row.status!=='CONFIRMED'&&(row.endsAt<=now||(rotation?
     order.status!=='ACTIVE'||(current?.returnedAt?current.returnKind!=='ROTATION'||order.currentAssignmentId!==null:order.currentAssignmentId!==current?.assignmentId):
     order.status!=='AWAITING_HANDOVER')))continue;
    const draw=row.draws[0];
    const scope=z.array(z.object({key:z.string(),label:z.string()})).safeParse(row.poolSnapshot);
    const snapshot=draw&&z.object({items:z.array(z.object({
     key:z.string(),vehicles:z.array(z.object({vehicleId:z.string(),lessorName:z.string()})),
    }))}).safeParse(draw.candidateSnapshot);
    const winner=snapshot?.success?snapshot.data.items.find(model=>model.key===draw.modelKey)?.vehicles.find(car=>car.vehicleId===draw.vehicleId):undefined;
    const deadline=current?await readEffectiveRotationDeadline(tx,current):null;
    const docs=row.status==='CONFIRMED'?await tx.electronicSigningTask.findMany({where:{
     orderId,customerId:owner.customerId,archiveVersion:{archive:{subjectType:'BLIND_BOX_ALLOCATION',subjectId:row.id}},
    },select:{id:true,kind:true,status:true}}):[];
    items.push({
     id:row.id,orderId,ruleVersionId:row.ruleVersionId,kind:rotation?'ROTATION':'INITIAL',status:row.status,revision:row.revision,redrawCount:row.redrawCount,handovers:row.handovers,documents:docs,
     startsAt:row.startsAt,endsAt:row.endsAt,...(current&&parsed.success?{
      location:parsed.data.handoverLocation,deadlineAt:deadline,noticeDueAt:deadline&&new Date(+deadline-72*3600000),
      receivedAt:parsed.data.notice?.receivedAt??null,timely:parsed.data.notice?.timely??null,
     }:{}),
     ...(winner&&scope.success?{selected:{modelLabel:scope.data.find(item=>item.key===draw.modelKey)?.label??draw.modelKey,
      modelYear:draw.modelYear,lessorName:winner.lessorName}}:{}),
    });
   }
   return {items};
  });
 }

 @Post('customer/luxury/blind-box/allocations/:id/acknowledge-rotation')
 acknowledge(@Param('id') allocationId:string,@Body() body:unknown,@Req() request:unknown){
  requireDrawOpen();
  const input=acknowledgeInput.parse(body);
  return this.db.serial(async tx=>{
   const owner=await customerScope(tx,request),now=new Date();
   const store=blindBoxDrawStore(tx);
   const allocation=await store.lockAllocation(owner,allocationId);
   ensure(allocation?.rotation,404,'NOT_FOUND','未找到本次轮换');
   const row=await tx.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:allocationId}});
   const proof=rotationProof.parse(row.readinessSnapshot);
   const previous=proof.notice;
   if(previous){
    ensure(input.revision===previous.revision&&input.candidateFingerprint===previous.candidateFingerprint,
     409,'BLIND_BOX_NOTICE_ALREADY_RECEIVED','通知已记录，请刷新查看');
    return {receivedAt:previous.receivedAt,noticeDueAt:previous.noticeDueAt,timely:previous.timely};
   }
   const fresh=await publicCandidates(store,owner,allocationId,'FIRST',now);
   ensure(fresh.items.length&&fresh.revision===input.revision&&fresh.fingerprint===input.candidateFingerprint,
    409,'BLIND_BOX_CANDIDATES_CHANGED','可用车、年款或档期已变化，请重新核对轮换安排');
   const custody=await tx.luxuryBlindBoxCustody.findUniqueOrThrow({where:{id:proof.custodyId}});
   ensure(custody.noticeDueAt,409,'BLIND_BOX_ROTATION_SOURCE','本次交付没有正常轮换节点');
   const deadline=await readEffectiveRotationDeadline(tx,custody);
   ensure(!proof.deadlineAt||proof.deadlineAt===deadline.toISOString(),409,'BLIND_BOX_ROTATION_NOTICE_STALE','留用到期时间已变化，请重新安排轮换');
   const receipt=rotationNoticeReceipt(now,new Date(+deadline-72*3600000),allocation.startsAt,deadline);
   await tx.luxuryBlindBoxAllocation.update({where:{id:allocationId,revision:input.revision},
    data:{readinessSnapshot:{...proof,notice:{...receipt,...input,items:fresh.items}}}});
   return receipt;
  });
 }
}
