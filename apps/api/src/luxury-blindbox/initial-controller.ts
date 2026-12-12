import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {luxuryAppId} from '../business-scope/policy';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {initialId} from './initial-input';
import {
 cancelInitialBlindBoxRequest,initialRequest,initialRequestView,listInitialBlindBoxRequests,
 reserveInitialBlindBoxRequest,reviewInitialBlindBoxRequest,submitInitialBlindBoxRequest,type InitialTx,
} from './initial-service';
import {confirmInitialBlindBoxQuote,prepareInitialBlindBoxCandidate,publishInitialBlindBoxQuote} from './initial-quote-service';

async function blindBoxScope(tx:InitialTx,request:unknown){
 const req=request as {miniappAppId?:string};
 ensure(req?.miniappAppId===luxuryAppId,404,'NOT_FOUND','盲盒申请不存在');
 const scope=await customerScope(tx,request);
 ensure(scope.appId===luxuryAppId,404,'NOT_FOUND','盲盒申请不存在');
 return scope;
}

@Controller()
export class LuxuryBlindBoxInitialController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get('customer/luxury/blind-box/requests')
 customerList(@Query() query:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>listInitialBlindBoxRequests(tx,query,await blindBoxScope(tx,request)));
 }

 @Post('customer/luxury/blind-box/requests')
 submit(@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>submitInitialBlindBoxRequest(tx,await blindBoxScope(tx,request),body));
 }

 @Get('customer/luxury/blind-box/requests/:id')
 customerDetails(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>initialRequestView(tx,await initialRequest(tx,initialId.parse(id),await blindBoxScope(tx,request)),false));
 }

 @Post('customer/luxury/blind-box/requests/:id/cancel')
 cancel(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>cancelInitialBlindBoxRequest(tx,await blindBoxScope(tx,request),initialId.parse(id),body));
 }

 @Post('customer/luxury/blind-box/requests/:id/confirm')
 confirm(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>confirmInitialBlindBoxQuote(tx,await blindBoxScope(tx,request),initialId.parse(id),body));
 }

 @Get('admin/luxury/blind-box/requests')
 staffList(@Query() query:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>{await staffActor(tx,request,false);return listInitialBlindBoxRequests(tx,query);});
 }

 @Get('admin/luxury/blind-box/requests/:id')
 staffDetails(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>{await staffActor(tx,request,false);return initialRequestView(tx,await initialRequest(tx,initialId.parse(id)),true);});
 }

 @Post('admin/luxury/blind-box/requests/:id/review')
 review(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>reviewInitialBlindBoxRequest(tx,await staffActor(tx,request,true),initialId.parse(id),body));
 }

 @Post('admin/luxury/blind-box/requests/:id/reservation')
 reservation(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>reserveInitialBlindBoxRequest(tx,await staffActor(tx,request,true),initialId.parse(id),body));
 }

 @Post('admin/luxury/blind-box/requests/:id/candidate')
 candidate(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>prepareInitialBlindBoxCandidate(tx,await staffActor(tx,request,true),initialId.parse(id),body));
 }

 @Post('admin/luxury/blind-box/requests/:id/quote')
 quote(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>publishInitialBlindBoxQuote(tx,await staffActor(tx,request,true),initialId.parse(id),body));
 }
}
