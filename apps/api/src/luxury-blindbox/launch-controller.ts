import {Controller,Get,Inject,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {blindBoxLaunchBrands,buildBlindBoxLaunchReview} from './launch';

@Controller('admin/luxury/blind-box')
export class LuxuryBlindBoxLaunchController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get('launch-review')
 review(@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   const models=await tx.modelDefinition.findMany({
    where:{brand:{in:blindBoxLaunchBrands,mode:'insensitive'}},
    select:{id:true,brand:true,name:true,modelYear:true},
   });
   return {items:buildBlindBoxLaunchReview(models)};
  });
 }
}
