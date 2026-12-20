import {CustomerESignOnboardingService} from '../esign/customer-esign-onboarding.service';
import {withCurrentEvidence} from './identity';
import {BillingService} from '../billing/billing';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import {z} from 'zod';
import {openDeliveryPolicy} from './handover-insurance';
import {Body,Controller,Get,Header,Inject,Param,Post,Query,Req,Res} from '@nestjs/common';
import {approveOrder} from './approval';
import {Db} from '../common/db';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {listCreditAuthorizations,updateCredit,orderOperator,customerAction,placeOrder,reviewPending} from './commands';
import {readOrderSettings,writeOrderSettings} from './settings';
import {checkOrderEntry,vehicleChoices,vehicleQuery} from './vehicles';
import {listOrders,readOrder} from './views';

const root='customer/luxury/maincar-orders',ops='admin/luxury/maincar-orders';
@Controller()
export class MainCarOrdersController{
 constructor(@Inject(Db) private db:Db,@Inject(BillingService) private billing:BillingService,
  @Inject(CustomerESignOnboardingService) private accounts:CustomerESignOnboardingService){}
 private operator(req:any,write:boolean,fn:(tx:any,actor:any)=>Promise<any>){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,write);
   await orderOperator(tx,actor,write);
   return fn(tx,actor);
  });
 }
 @Get(root+'/vehicles') vehicles(@Query() q:any,@Req() r:any){
  return this.db.serial(async tx=>{
   const scope=await customerScope(tx,r);
   return (await vehicleChoices(tx,vehicleQuery.parse(q),scope.customerId)).view;
  });
 }
 @Get(root) mine(@Query() q:any,@Req() r:any){
  return this.db.serial(async tx=>listOrders(tx,q,await customerScope(tx,r)));
 }
 @Get(root+'/credit-authorizations')
 @Header('Cache-Control','no-store')
 authorizations(@Query() q:any,@Req() r:any){
  return this.db.serial(async tx=>listCreditAuthorizations(tx,await customerScope(tx,r),q));
 }
 @Get(root+'/:id') details(@Param('id') id:string,@Req() r:any){
  return this.db.serial(async tx=>readOrder(tx,id,await customerScope(tx,r)));
 }
 @Post(root) submit(@Body() input:any,@Req() r:any){
  return this.db.serial(async tx=>placeOrder(tx,await customerScope(tx,r),input));
 }
 @Get(root+'/:id/handovers/:handoverId/insurance/:key')
 async policy(@Param('id') id:string,@Param('handoverId') handoverId:string,@Param('key') key:string,
  @Query('manifestHash') manifest:string,@Req() req:any,@Res() response:any){
  const token=z.string().regex(/^[0-9a-f]{64}$/);
  const file=await this.db.serial(async tx=>openDeliveryPolicy(tx,await customerScope(tx,req),id,handoverId,token.parse(key),token.parse(manifest)));
  response.setHeader('Cache-Control','private, no-store');
  response.setHeader('X-Content-Type-Options','nosniff');
  response.setHeader('Content-Type',file.mimeType);
  return response.send(file.bytes);
 }
 @Post(root+'/:id/initial-payment') async pay(@Param('id') id:string,@Body() raw:any,@Req() r:any){
  const data=z.object({idempotencyKey:key,totalFen:z.number().int().positive()}).strict().parse(raw);
  const bill=await this.db.serial(async tx=>{
   const scope=await customerScope(tx,r);
   const row=await tx.mainCarCheckout.findFirst({where:{id,originAppId:scope.appId,customerId:scope.customerId,orderId:id,phase:'APPROVED'}});
   ensure(row,404,'NOT_FOUND','订单不存在');
   const rent=await tx.bill.findFirst({where:{orderId:id,customerId:scope.customerId,type:'SUBSCRIPTION',sequence:1}});
   ensure(rent,409,'MAINCAR_INITIAL_SOURCE','三方签约归档后才可付款');
   return rent.id;
  });
  return this.billing.pay(r.customer,bill,data.idempotencyKey,{id,totalFen:data.totalFen});
 }
 @Post(root+'/:id/cancel') cancel(@Param('id') id:string,@Body() input:any,@Req() r:any){
  return this.db.serial(async tx=>customerAction(tx,await customerScope(tx,r),id,input,'CANCEL'));
 }
 @Post(root+'/:id/credit') credit(@Param('id') id:string,@Body() input:any,@Req() r:any){
  return this.db.serial(async tx=>updateCredit(tx,await customerScope(tx,r),id,input));
 }
 @Post(root+'/:id/resubmit') supplement(@Param('id') id:string,@Body() input:any,@Req() r:any){
  return this.db.serial(async tx=>customerAction(tx,await customerScope(tx,r),id,input,'RESUBMIT'));
 }
 @Get(ops+'/vehicle-check')
 @Header('Cache-Control','no-store')
 vehicleCheck(@Query() q:any,@Req() r:any){
  return this.operator(r,false,tx=>checkOrderEntry(tx,vehicleQuery.parse(q)));
 }
 @Get(ops+'/settings') settings(@Req() r:any){
  return this.operator(r,false,readOrderSettings);
 }
 @Post(ops+'/settings') configure(@Body() raw:any,@Req() r:any){
  return this.operator(r,true,(tx,a)=>writeOrderSettings(tx,a,raw));
 }
 @Get(ops) queue(@Query() q:any,@Req() r:any){
  return this.operator(r,false,tx=>listOrders(tx,q));
 }
 @Get(ops+'/:id') review(@Param('id') id:string,@Req() r:any){
  return this.operator(r,false,(tx,actor)=>readOrder(tx,id,undefined,actor.id));
 }
 @Post(ops+'/:id/review') decide(@Param('id') id:string,@Body() raw:any,@Req() r:any){
  if(raw?.decision!=='APPROVED')return this.operator(r,true,(tx,a)=>reviewPending(tx,a,id,raw));
  return withCurrentEvidence(this.accounts,retried=>this.operator(r,true,(tx,a)=>approveOrder(tx,a,id,raw,retried)));
 }
}
