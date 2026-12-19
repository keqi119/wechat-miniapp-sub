import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {z} from 'zod';
import {runBillingCommand} from './billing-conflict';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {prepareBlindBoxRotation} from './rotation-service';
import {recoveryProof} from './designation-recovery';
import {rotationAction,rotationProof} from './rotation-policy';
import {initialId} from './initial-input';
import {expiryInbox} from './expiry-service';
import {customerRotationInbox,rotationQueue} from './rotation-queue';
import {publishRotationNotice,receiveRotationNotice} from './rotation-notices';
import {blindBoxKind} from './reservations';
import {readStay,changeStay} from './flex-stay-service';
import {readResume,changeResume} from './flex-resume-service';
import {resumeProof} from './flex-resume-policy';
import {readFlexPause,changeFlexPause} from './flex-pause-service';
import {readPause,changePause} from './pause-service';
import {advanceView,requestAdvance} from './flex-advance';
import {readSegmentLedger} from './segment-source';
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

 @Get('admin/luxury/blind-box/rotation-tasks')
 tasks(@Query('orderId') orderId:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return rotationQueue(tx,new Date(),initialId.optional().parse(orderId));
  });
 }

 @Get('customer/luxury/blind-box/rotation-notices')
 inbox(@Req() request:unknown){
  return this.db.serial(async tx=>{
   const owner=await customerScope(tx,request);
   if(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED!=='true')return {items:[]};
   const at=new Date();
   const rotations=await customerRotationInbox(tx,owner,at);
   return {...rotations,expiryItems:await expiryInbox(tx,owner,at)};
  });
 }

 @Post('admin/luxury/blind-box/orders/:id/rotations')
 prepare(@Param('id') orderId:string,@Body() body:unknown,@Req() request:unknown){
  requireDrawOpen();
  const command=rotationAction.parse(body);
  return this.db.serial(async tx=>{
   const current=await staffActor(tx,request,true);
   const prepared=await prepareBlindBoxRotation(tx,orderId,command,current.id,new Date());
   if(prepared.status==='READY')await publishRotationNotice(tx,orderId,prepared.id,new Date());
   return prepared;
  });
 }

 @Get('admin/luxury/blind-box/orders/:id/flex-stay')
 inspectStay(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readStay(tx,initialId.parse(id));
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/flex-stay')
 myStay(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>readStay(tx,initialId.parse(id),await customerScope(tx,req)));
 }

 @Post('admin/luxury/blind-box/orders/:id/flex-stay')
 decideStay(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeStay(tx,initialId.parse(id),{staff:await staffActor(tx,req,true)},value));
 }

 @Post('customer/luxury/blind-box/orders/:id/flex-stay')
 askStay(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeStay(tx,initialId.parse(id),{customer:await customerScope(tx,req)},value));
 }

 @Get('admin/luxury/blind-box/orders/:id/flex-resume')
 inspectResume(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readResume(tx,initialId.parse(id));
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/flex-resume')
 myResume(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>readResume(tx,initialId.parse(id),await customerScope(tx,req)));
 }

 @Post('admin/luxury/blind-box/orders/:id/flex-resume')
 decideResume(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeResume(tx,initialId.parse(id),{staffId:(await staffActor(tx,req,true)).id},value));
 }

 @Post('customer/luxury/blind-box/orders/:id/flex-resume')
 askResume(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeResume(tx,initialId.parse(id),{customer:await customerScope(tx,req)},value));
 }

 @Get('admin/luxury/blind-box/orders/:id/flex-pause')
 inspectPause(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readFlexPause(tx,initialId.parse(id));
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/flex-pause')
 myFlexPause(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>readFlexPause(tx,initialId.parse(id),await customerScope(tx,req)));
 }

 @Post('admin/luxury/blind-box/orders/:id/flex-pause')
 decidePause(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeFlexPause(tx,initialId.parse(id),{staffId:(await staffActor(tx,req,true)).id},value));
 }

 @Post('customer/luxury/blind-box/orders/:id/flex-pause')
 askPause(@Param('id') id:string,@Body() value:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>changeFlexPause(tx,initialId.parse(id),{customer:await customerScope(tx,req)},value));
 }

 @Get('admin/luxury/blind-box/orders/:id/pause')
 pauseStatus(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return readPause(tx,initialId.parse(id));
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/pause')
 myPause(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>readPause(tx,initialId.parse(id),await customerScope(tx,request)));
 }

 @Post('admin/luxury/blind-box/orders/:id/pause')
 pauseReview(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  requireDrawOpen();
  return this.db.serial(async tx=>{
   const staff=await staffActor(tx,request,true);
   return changePause(tx,initialId.parse(id),{staffId:staff.id},body);
  });
 }

 @Post('customer/luxury/blind-box/orders/:id/pause')
 pauseChoice(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  requireDrawOpen();
  return this.db.serial(async tx=>changePause(tx,initialId.parse(id),{customer:await customerScope(tx,request)},body));
 }

 @Get('customer/luxury/blind-box/orders/:id/advance')
 nextMonth(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>advanceView(tx,initialId.parse(id),await customerScope(tx,request)));
 }

 @Get('admin/luxury/blind-box/orders/:id/advance')
 inspectMonth(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return advanceView(tx,initialId.parse(id));
  });
 }

 @Post('customer/luxury/blind-box/orders/:id/advance')
 continueMonth(@Param('id') id:string,@Body() raw:unknown,@Req() request:unknown){
  return runBillingCommand(this.db,'advance',async(tx,race)=>{
   requireDrawOpen();
   ensure(process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED==='true',503,'BLIND_BOX_CHECKOUT_DISABLED','续月付款暂未开放');
   return requestAdvance(tx,initialId.parse(id),await customerScope(tx,request),raw,race);
  });
 }

 @Get('admin/luxury/blind-box/orders/:id/segments')
 staffSegments(@Param('id') orderId:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return readSegmentLedger(tx,initialId.parse(orderId));
  });
 }

 @Get('customer/luxury/blind-box/orders/:id/segments')
 customerSegments(@Param('id') orderId:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   const owner=await customerScope(tx,request);
   return readSegmentLedger(tx,initialId.parse(orderId),owner);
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
    custodies:{where:{orderId,customerId:owner.customerId},select:{assignmentId:true,contractId:true,returnedAt:true,deliveryHandoverId:true}},
    handovers:{where:{customerId:owner.customerId,status:{in:['PUBLISHED','CUSTOMER_CONFIRMED','COMPLETED','OBJECTION_SUBMITTED']}},
     select:{id:true,status:true,blindBoxLeg:true},orderBy:{createdAt:'desc'}}}});
   const items=[];
   const now=new Date();
   for(const row of rows){
    const parsed=rotationProof.safeParse(row.readinessSnapshot);
    const rotation=row.sourceKey.startsWith('rotation:');
    const resumed=row.sourceKey.startsWith('resume:')?resumeProof.safeParse(row.readinessSnapshot):null;
    if(resumed&&(!resumed.success||row.sourceKey!=='resume:'+resumed.data.approvalHash))continue;
    const returning=row.sourceKey.startsWith('recovery:');
    const proof=returning?recoveryProof.safeParse(row.readinessSnapshot):null;
    if(returning&&(!proof?.success||row.sourceKey!=='recovery:'+proof.data.custodyId))continue;
    if(rotation&&(!parsed.success||row.sourceKey!=='rotation:'+parsed.data.custodyId))continue;
    const current=parsed.success?await tx.luxuryBlindBoxCustody.findFirst({where:{
     id:parsed.data.custodyId,contractId:row.contractId,orderId,customerId:owner.customerId,
    }}):null;
    if(rotation&&!current)continue;
    if(row.status!=='CONFIRMED'&&(row.endsAt<=now||(resumed?order.status!=='ACTIVE'||!!order.currentAssignmentId:returning?order.status!=='ACTIVE':rotation?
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
    const c=row.custodies.length===1?row.custodies[0]:null;
    const vehicleUse=c?.contractId===row.contractId&&c&&row.handovers.some(h=>h.id===c.deliveryHandoverId&&h.status==='COMPLETED'&&h.blindBoxLeg==='DELIVERY')?
     c.returnedAt?'RETURNED':order.status==='ACTIVE'&&order.currentAssignmentId===c.assignmentId?'ACTIVE':'PENDING':'PENDING';
    items.push({
     id:row.id,orderId,vehicleUse,ruleVersionId:row.ruleVersionId,kind:resumed?'RESUME':returning?'RETURN':rotation?'ROTATION':'INITIAL',status:row.status,revision:row.revision,redrawCount:row.redrawCount,handovers:row.handovers,documents:docs,
     ...(resumed?.success?{location:resumed.data.handoverLocation}:{}),
     ...(proof?.success?{location:proof.data.handoverLocation,designationId:proof.data.designationId}:{}),
     startsAt:row.startsAt,endsAt:row.endsAt,...(current&&parsed.success?{
      location:parsed.data.handoverLocation,deadlineAt:deadline,noticeDueAt:deadline&&new Date(+deadline-72*3600000),
      receivedAt:parsed.data.notice?.receivedAt??null,timely:parsed.data.notice?.timely??null,
      receivedFingerprint:parsed.data.notice?.candidateFingerprint??null,
     }:{}),
     ...(winner&&scope.success?{selected:{modelLabel:scope.data.find(item=>item.key===draw.modelKey)?.label??draw.modelKey,
      modelYear:draw.modelYear,lessorName:winner.lessorName}}:{}),
    });
   }
   return {items,serviceCalendarVersion:1};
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
   if(previous&&input.revision===previous.revision&&input.candidateFingerprint===previous.candidateFingerprint){
    return {receivedAt:previous.receivedAt,noticeDueAt:previous.noticeDueAt,timely:previous.timely};
   }
   const fresh=await publicCandidates(store,owner,allocationId,'FIRST',now);
   ensure(fresh.items.length&&fresh.revision===input.revision&&fresh.fingerprint===input.candidateFingerprint,
    409,'BLIND_BOX_CANDIDATES_CHANGED','可用车、年款或档期已变化，请重新核对轮换安排');
   return receiveRotationNotice(tx,row,fresh,now);
  });
 }
}
