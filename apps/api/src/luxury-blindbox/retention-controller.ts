import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {z} from 'zod';
import {audit} from '../common/data';
import {runBillingCommand} from './billing-conflict';
import {lockOrder} from '../offline-documents/readiness';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {projectRetentionSettlement} from './retention-projection';
import {retentionRoles} from './retention-supply';
import {confirmRetentionOffer,createRetentionOffer} from './retention';
import {customerRotationReviews,previewRotationReview,readRotationReview,settleRotationReview} from './rotation-settlement';
import {settleRetention} from './retention-billing';
import {requireBlindBoxInitialEnabled} from './initial-input';

async function list(tx:any,orderId:string,customerId?:string){
 const rows=await tx.luxuryBlindBoxRetention.findMany({where:{orderId,...(customerId?{customerId}:{})},orderBy:{createdAt:'desc'}});
 const statements=await tx.luxuryBlindBoxRetentionSettlement.findMany({
  where:{orderId,...(customerId?{customerId}:{}),custodyId:{in:rows.filter((r:any)=>r.status==='EFFECTIVE').map((r:any)=>r.custodyId)}},
  select:{orderId:true,customerId:true,custodyId:true,sourceHash:true,source:true,billId:true}
 });
 const byCustody=new Map<string,typeof statements[number]>(statements.map((s:any)=>[s.custodyId,s]));
 return {items:await Promise.all(rows.map(async(r:any)=>{
  const s=r.source;
  const task=r.contractId?await tx.electronicSigningTask.findUnique({where:{contractId:r.contractId},select:{id:true,status:true}}):null;
  return {id:r.id,orderId,revision:r.revision,status:r.status,sourceHash:r.sourceHash,vehicleId:r.vehicleId,vin:s.vin,plate:s.plate,model:s.model,year:s.year,...projectRetentionSettlement(r,byCustody.get(r.custodyId)??null),
   custodyId:r.custodyId,ownerName:s.ownerName,signingKind:retentionRoles(s.crossSupply),
   ...(s.crossSupply?{subscriptionOwnerName:s.crossSupply.originalOwnerName}:{}),startsAt:r.startsAt,endsAt:r.endsAt,estimatedFen:s.estimatedFen,dailyFen:99900,
   returnPlan:s.returnPlan,handoverLocation:s.handoverLocation,monthlyFen:s.monthlyFen,collection:s.collection,
   signedAt:r.signedAt,taskId:task?.id??null,taskStatus:task?.status??null,contractId:r.contractId};
 }))};
}
async function owned(tx:any,req:unknown,orderId:string){
 const actor=await customerScope(tx,req);
 ensure(await tx.order.findFirst({where:{id:orderId,customerId:actor.customerId,originAppId:actor.appId,businessKind:'LUXURY_BLIND_BOX'}}),404,'NOT_FOUND','未找到本订单');
 return actor;
}
@Controller()
export class BlindBoxRetentionController{
 constructor(@Inject(Db) private db:Db){}
 @Get('admin/luxury/blind-box/orders/:orderId/custodies/:custodyId/rotation-settlement')
 review(@Param('orderId') id:string,@Param('custodyId') cid:string,@Req() req:any){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,false);await requireCurrentStaff(tx,req.admin,'bills',false);
   return readRotationReview(tx,id,cid,actor.id,new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/custodies/:custodyId/rotation-settlement/preview')
 preview(@Param('orderId') id:string,@Param('custodyId') cid:string,@Body() body:unknown,@Req() req:any){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);await requireCurrentStaff(tx,req.admin,'bills',true);
   return previewRotationReview(tx,id,cid,actor.id,new Date(),body);
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/custodies/:custodyId/rotation-settlement/settle')
 reviewAndSettle(@Param('orderId') id:string,@Param('custodyId') cid:string,@Body() body:unknown,@Req() req:any){
  return runBillingCommand(this.db,'rotation',async(tx,race)=>{
   requireBlindBoxInitialEnabled();
   const actor=await staffActor(tx,req,true);await requireCurrentStaff(tx,req.admin,'bills',true);
   return settleRotationReview(tx,id,cid,actor.id,new Date(),body,race);
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/rotation-settlements')
 customerSettlements(@Param('orderId') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>customerRotationReviews(tx,id,(await owned(tx,req,id)).customerId));
 }
 @Get('admin/luxury/blind-box/orders/:orderId/retentions')
 adminRead(@Param('orderId') id:string,@Req() req:unknown){return this.db.serial(async tx=>{
  await staffActor(tx,req,false);return list(tx,id);
 });}
 @Post('admin/luxury/blind-box/orders/:orderId/retentions')
 offer(@Param('orderId') id:string,@Body() body:unknown,@Req() req:unknown){
  requireBlindBoxInitialEnabled();return this.db.serial(async tx=>createRetentionOffer(tx,id,body,await staffActor(tx,req,true),new Date()));
 }
 @Post('admin/luxury/blind-box/orders/:orderId/retentions/:id/cancel')
 cancel(@Param('orderId') orderId:string,@Param('id') id:string,@Body() body:unknown,@Req() req:unknown){
  const {revision}=z.object({revision:z.number().int().nonnegative()}).strict().parse(body);
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);await lockOrder(tx,orderId);
   const r=await tx.luxuryBlindBoxRetention.findFirst({where:{id,orderId}});
   ensure(r,404,'NOT_FOUND','本单无此报价');
   if(r.status==='CANCELLED')return {id,status:r.status};
   const task=r.contractId?await tx.electronicSigningTask.findUnique({where:{contractId:r.contractId}}):null;
   ensure(r.revision===revision&&['OFFERED','AWAITING_SIGNATURE'].includes(r.status)&&!task,409,'BLIND_BOX_RETENTION_SIGNING','已生成签署任务或留用已生效，请先核对签署文件和当前进度');
   await tx.luxuryBlindBoxRetention.update({where:{id,revision},data:{status:'CANCELLED',revision:{increment:1}}});
   await audit(tx,actor.id,'BLIND_BOX_RETENTION_CANCELLED','orders',orderId,{id,revision});return {id,status:'CANCELLED'};
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/retentions/:id/settle')
 settle(@Param('orderId') orderId:string,@Param('id') id:string,@Req() req:any){
  return runBillingCommand(this.db,'retention',async(tx,race)=>{
   requireBlindBoxInitialEnabled();
   const staff=await staffActor(tx,req,true);await requireCurrentStaff(tx,req.admin,'bills',true);
   const result=await settleRetention(tx,orderId,id,staff.id,new Date(),race);
   return {billId:result.billId,actualMinutes:result.source.actualMinutes,amountFen:result.source.amount};
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/retentions')
 customerRead(@Param('orderId') id:string,@Req() req:unknown){return this.db.serial(async tx=>list(tx,id,(await owned(tx,req,id)).customerId));}
 @Post('customer/luxury/blind-box/orders/:orderId/retentions/:id/confirm')
 confirm(@Param('orderId') orderId:string,@Param('id') id:string,@Body() body:unknown,@Req() req:unknown){
  requireBlindBoxInitialEnabled();return this.db.serial(async tx=>confirmRetentionOffer(tx,orderId,id,(await owned(tx,req,orderId)).customerId,body,new Date()));
 }
}
