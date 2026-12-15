import {readVehicleSchedule} from '../vehicles/schedule';
import type {StaffActor} from '../auth/staff.types';
import {Controller,Get,Inject,Param,Query,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {readAnnualInventory} from './annual-inventory-source';

@Controller()
export class LuxuryAnnualInventoryController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Get('admin/vehicles/:id/schedule')
 schedule(@Param('id') id:string,@Req() req:{admin:StaffActor},@Query() query:unknown){
  return this.db.serial(tx=>readVehicleSchedule(tx,req.admin,id,query));
 }
 @Get('admin/luxury/inventory')
 inventory(@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readAnnualInventory(tx,query);
  });
 }
}
