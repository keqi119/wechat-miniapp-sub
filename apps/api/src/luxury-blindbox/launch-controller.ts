import {Controller,Get,Inject,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {packageOverview} from './pool-workspace';

@Controller('admin/luxury/blind-box')
export class LuxuryBlindBoxLaunchController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get('launch-review')
 review(@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return {items:await packageOverview(tx)};
  });
 }
}
