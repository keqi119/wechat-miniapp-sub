import {Body,Controller,Get,Inject,Param,Post,Query,Req,Res} from '@nestjs/common';
import {confirmationStaff,readConfirmationForms} from './confirmation-read';
import {renderConfirmationForm} from './confirmation-print';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {staffActor,customerScope} from '../luxury-maincar/controller';
import {requireOrderScope} from '../business-scope/repository';
import {readSubscriptionView} from './read';
import {isSegmentedOrder} from './rules';
import {requestSegment,confirmSegment,cancelSegment,requestSegmentReturn,approveMonthlyPause} from './lifecycle';

async function owned(tx:any,req:any,orderId:string){
 const scope=await customerScope(tx,req),order=await requireOrderScope(tx,scope,orderId);
 ensure(isSegmentedOrder(order)&&order.originAppId===scope.appId,404,'NOT_FOUND','订阅不存在');return{id:scope.customerId,role:'CUSTOMER'};
}
@Controller()
export class LuxurySubscriptionController{
 constructor(@Inject(Db)private db:Db){}
 @Get('admin/luxury/subscriptions/:orderId/confirmation-forms')
 confirmationForms(@Param('orderId')id:string,@Req()req:any){return this.db.serial(async tx=>{const actor=await confirmationStaff(tx,req);return readConfirmationForms(tx,id,actor.role);});}
 @Get('admin/luxury/subscriptions/:orderId/confirmation-forms/:formId/pdf')
 async confirmationPdf(@Param('orderId')id:string,@Param('formId')formId:string,@Query('expectedSourceHash')expected:string,@Req()req:any,@Res()res:any){
  const view=await this.db.serial(async tx=>{const actor=await confirmationStaff(tx,req);return readConfirmationForms(tx,id,actor.role);});
  const pdf=await renderConfirmationForm(view,formId,expected);
  res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="luxury-confirmation.pdf"');res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');res.send(pdf);
 }
 @Get('customer/luxury/subscriptions')
 list(@Req()req:any){return this.db.serial(async tx=>{const scope=await customerScope(tx,req),orders=await tx.order.findMany({where:{customerId:scope.customerId,originAppId:scope.appId,businessKind:'LUXURY_MAINCAR',luxurySubscription:{isNot:null}},orderBy:{createdAt:'desc'},take:100});return{items:await Promise.all(orders.filter(isSegmentedOrder).map(async order=>{await requireOrderScope(tx,scope,order.id);return readSubscriptionView(tx,order.id);}))};});}
 @Get('customer/luxury/subscriptions/:orderId')
 read(@Param('orderId')id:string,@Req()req:any){return this.db.serial(async tx=>{await owned(tx,req,id);return readSubscriptionView(tx,id);});}
 @Get('admin/luxury/subscriptions/:orderId')
 adminRead(@Param('orderId')id:string,@Req()req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readSubscriptionView(tx,id,true);});}
 @Post('customer/luxury/subscriptions/:orderId/segments')
 request(@Param('orderId')id:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>requestSegment(tx,await owned(tx,req,id),id,body));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/confirm')
 confirm(@Param('orderId')id:string,@Param('segmentId')segmentId:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>confirmSegment(tx,await staffActor(tx,req,true),id,segmentId,body));}
 @Post('customer/luxury/subscriptions/:orderId/segments/:segmentId/request-return')
 requestReturn(@Param('orderId')id:string,@Param('segmentId')segmentId:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>requestSegmentReturn(tx,await owned(tx,req,id),id,segmentId,body));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/approve-pause')
 approvePause(@Param('orderId')id:string,@Param('segmentId')segmentId:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>approveMonthlyPause(tx,await staffActor(tx,req,true),id,segmentId,body));}
 @Post('customer/luxury/subscriptions/:orderId/segments/:segmentId/cancel')
 cancel(@Param('orderId')id:string,@Param('segmentId')segmentId:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>cancelSegment(tx,await owned(tx,req,id),id,segmentId,body));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/cancel')
 adminCancel(@Param('orderId')id:string,@Param('segmentId')segmentId:string,@Body()body:any,@Req()req:any){return this.db.serial(async tx=>cancelSegment(tx,await staffActor(tx,req,true),id,segmentId,body,true));}
}
