import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {fixedRentPreview} from './fixed-rent-preview';
import {previewAdditionalRent} from './rent-additional-preview';
import {previewSceneRent} from './rent-scene-preview';
import {previewServiceRent} from './rent-service-preview';
import {reviewRentPerformance} from './rent-performance';
import {Db} from '../common/db';
import {requireSimplePartnerOperator} from './simple-access';
import {requirePartnerReadAccess} from './portal-session';
import {readSimpleRevenue} from './simple-revenue';

@Controller()
export class SimplePartnerRevenueController {
 constructor(@Inject(Db)private db:Db){}
 @Get('admin/partners/:ownerId/scene-rent')
 sceneRent(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){
  return this.db.serial(async tx=>{
   await requireSimplePartnerOperator(tx,request.admin);
   return previewSceneRent(tx,ownerId,query);
  });
 }
 @Get('admin/partners/:ownerId/additional-rent')
 additionalRent(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){
  return this.db.serial(async tx=>{
   await requireSimplePartnerOperator(tx,request.admin);
   return previewAdditionalRent(tx,ownerId,query);
  });
 }
 @Get('admin/partners/:ownerId/service-rent')
 serviceRent(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){
  return this.db.serial(async tx=>{
   await requireSimplePartnerOperator(tx,request.admin);
   return previewServiceRent(tx,ownerId,query);
  });
 }
 @Get('admin/partners/:ownerId/rent-performance')
 performance(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){
  return this.db.serial(async tx=>{
   await requireSimplePartnerOperator(tx,request.admin);
   return reviewRentPerformance(tx,ownerId,query);
  });
 }
 @Post('admin/partners/:ownerId/fixed-rent/preview')
 previewFixed(@Req()request:any,@Param('ownerId')ownerId:string,@Body()body:unknown){
  return this.db.serial(async tx=>{
   await requireSimplePartnerOperator(tx,request.admin);
   return fixedRentPreview(tx,ownerId,body);
  });
 }
 @Get('admin/partners/:ownerId/revenue')
 admin(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){return this.db.serial(async tx=>{await requireSimplePartnerOperator(tx,request.admin);return readSimpleRevenue(tx,ownerId,query);});}
 @Get('owner-h5/owners/:ownerId/revenue')
 portal(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:unknown){return this.db.serial(async tx=>{await requirePartnerReadAccess(tx,request.partnerPortalSession,ownerId);return readSimpleRevenue(tx,ownerId,query);});}
}
